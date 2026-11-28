// Inspect the hand-written sources in a checkout (also works on an archived revision).
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = process.argv[2] ?? '.';
const paths = [], dynamic = [], bindings = new Set(), objects = [];
const imports = new Map(), classes = [], factories = [];
const extension = /\.(?:tscn|png|jpe?g|webp|svg|skel|atlas|gdshader(?:inc)?|tres)$/i;
const assetRoot = /^(?:res:\/\/|\/?assets\/)?(?:images|scenes|animations|shaders|materials|addons)\//;
function scan(file) {
  const abs = path.join(root, file);
  if (fs.statSync(abs).isDirectory()) {
    if (!['gen', 'node_modules', 'dist'].includes(path.basename(file))) {
      for (const name of fs.readdirSync(abs).sort()) scan(path.join(file, name));
    }
    return;
  }
  if (!/\.(?:tsx?|css)$/.test(file)) return;
  const code = fs.readFileSync(abs, 'utf8');
  function asset(value, line, computed = false, loader = false) {
    value = value.replace(/^(?:\.\.\/)+assets\//, 'assets/').replace(/^\.\//, '');
    if (computed) {
      if (assetRoot.test(value) || extension.test(value)) dynamic.push({ file, line, path: value });
      return;
    }
    if (value.includes('*') || (!loader && !value.includes('/')) || /\s/.test(value)) return;
    if (assetRoot.test(value) && !path.extname(value) && value.startsWith('animations/') && !value.endsWith('/')) {
      for (const ext of ['.skel', '.atlas']) paths.push({ file, line, path: value + ext });
    } else if (extension.test(value) && !value.startsWith('http') && !value.startsWith('.')) {
      paths.push({ file, line, path: value });
    }
  }
  if (file.endsWith('.css')) {
    const uncommented = code.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
    for (const m of uncommented.matchAll(/url\(\s*['"]?([^\s)'"]+)['"]?\s*\)/gi)) {
      asset(m[1], uncommented.slice(0, m.index).split('\n').length);
    }
    return;
  }
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const dependencies = [];
  imports.set(file, dependencies);
  for (const statement of source.statements) {
    const mod = statement.moduleSpecifier?.text;
    if (!mod || statement.isTypeOnly || statement.importClause?.isTypeOnly) continue;
    const named = statement.importClause?.namedBindings;
    if (!statement.importClause?.name && named && ts.isNamedImports(named) &&
        named.elements.length && named.elements.every(e => e.isTypeOnly)) continue;
    if (mod.startsWith('.')) dependencies.push(path.join(path.dirname(file), mod));
    if (mod === '@sts2/core') dependencies.push('packages/core/src/index');
  }
  const aliases = new Map(), selectors = new Map(), mixins = new Map();
  for (const st of source.statements.filter(ts.isVariableStatement)) for (const decl of st.declarationList.declarations) {
    const fn = decl.initializer;
    if (!fn || !ts.isArrowFunction(fn)) continue;
    if (ts.isClassExpression(fn.body)) mixins.set(decl.name.text, fn.body.members.map(m => m.name?.text).filter(Boolean));
    if (ts.isCallExpression(fn.body) && fn.body.expression.getText(source) === 'N') {
      const arg = fn.body.arguments[0];
      if (arg && ts.isBinaryExpression(arg) && arg.operatorToken.kind === ts.SyntaxKind.PlusToken
          && ts.isStringLiteral(arg.left) && arg.right.getText(source) === fn.parameters[0]?.name.getText(source))
        selectors.set(decl.name.text, arg.left.text);
    }
  }
  function nodeName(expr) {
    if (ts.isIdentifier(expr)) return aliases.get(expr.text);
    if (ts.isCallExpression(expr) && expr.arguments[0] && ts.isStringLiteral(expr.arguments[0])) {
      const helper = expr.expression.getText(source);
      if (helper === 'N') return expr.arguments[0].text;
      if (selectors.has(helper)) return selectors.get(helper) + expr.arguments[0].text;
    }
  }
  const callable = n => n && (ts.isMethodDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n));
  const addition = n => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken;
  function joined(n) {
    if (ts.isStringLiteralLike(n)) return n.text;
    if (ts.isTemplateExpression(n)) return n.getText(source).slice(1, -1);
    if (ts.isIdentifier(n) && n.text === 'A') return 'assets/';
    if (addition(n)) return joined(n.left) + joined(n.right);
    return '${' + n.getText(source) + '}';
  }
  // Local asset helpers often take a literal leaf and supply the folder and extension themselves.
  const wrappers = new Map();
  for (const statement of source.statements.filter(ts.isVariableStatement)) {
    for (const decl of statement.declarationList.declarations) {
      const fn = decl.initializer;
      if (!fn || !ts.isArrowFunction(fn) || fn.parameters.length !== 1) continue;
      const body = ts.isBinaryExpression(fn.body) && fn.body.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
        ? fn.body.left : fn.body;
      if (!ts.isCallExpression(body) || body.expression.getText(source) !== 'imageUrl' || !body.arguments.length) continue;
      const pattern = joined(body.arguments[0]);
      const slot = '${' + fn.parameters[0].name.getText(source) + '}';
      if (assetRoot.test(pattern) && pattern.includes(slot)) wrappers.set(decl.name.getText(source), { pattern, slot });
    }
  }
  function visit(n) {
    const line = () => source.getLineAndCharacterOfPosition(n.getStart()).line + 1;
    if (addition(n) && !addition(n.parent)) {
      const value = joined(n);
      if (assetRoot.test(value)) asset(value, line(), value.includes('${'));
    } else if (ts.isStringLiteralLike(n)) {
      const parent = n.parent;
      const wrapper = ts.isCallExpression(parent) && wrappers.get(parent.expression.getText(source));
      if (wrapper && parent.arguments[0] === n) {
        asset(wrapper.pattern.replaceAll(wrapper.slot, n.text), line());
        return;
      }
      const loader = ts.isCallExpression(parent) &&
        ['loadScene','loadShader','skelSrc','imageUrl','sceneTexture','atlasFrame'].includes(parent.expression.getText(source));
      if (!addition(parent) || !assetRoot.test(joined(parent))) asset(n.text, line(), false, loader);
    } else if (ts.isTemplateExpression(n)) {
      const value = n.getText(source).slice(1, -1).replace(/^\$\{A\}/, '');
      asset(value, line(), value.includes('${'));
    }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      const key = nodeName(n.initializer);
      if (key) aliases.set(n.name.text, key);
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && callable(n.right)) {
      const type = nodeName(n.left.expression);
      if (type) bindings.add(file + '#' + type + '.' + n.left.name.text);
      if (type && ['Create','ShowScreen'].includes(n.left.name.text)) {
        const fn = n.right, locals = new Map();
        for (const st of fn.body?.statements ?? []) if (ts.isVariableStatement(st)) {
          for (const decl of st.declarationList.declarations) locals.set(decl.name.getText(source), decl.initializer);
        }
        function result(expr) {
          if (!expr) return;
          if (ts.isIdentifier(expr)) expr = locals.get(expr.text);
          if (!expr) return;
          if (ts.isConditionalExpression(expr)) { result(expr.whenTrue); result(expr.whenFalse); }
          if (ts.isNewExpression(expr)) factories.push({ name: expr.expression.getText(source), original: type, factory: file + ':' + line() });
        }
        if (ts.isBlock(fn.body)) fn.body.statements.filter(ts.isReturnStatement).forEach(st => result(st.expression));
        else result(fn.body);
      }
    }
    if (ts.isClassDeclaration(n) && n.name) {
      const base = n.heritageClauses?.find(h => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression;
      const original = base && nodeName(base);
      // Include node wrappers and shared mixins, keeping the original base separate from the Web class.
      const wrapped = base && ts.isCallExpression(base) && base.arguments.length === 1 ? nodeName(base.arguments[0]) : null;
      classes.push({ file, line: line(), name: n.name.text, base: base?.getText(source),
        parent: base && ts.isIdentifier(base) ? base.text : null, original: original ?? wrapped ?? null,
        own: [...n.members.map(m => m.name?.getText(source)), ...(base && ts.isCallExpression(base) ? mixins.get(base.expression.getText(source)) ?? [] : [])].filter(Boolean) });
      for (const m of n.members) {
        const key = file + '#' + n.name.text + '.' + m.name?.getText(source);
        if (callable(m)) bindings.add(key);
        if (ts.isGetAccessorDeclaration(m) && m.body) {
          for (const r of m.body.statements.filter(ts.isReturnStatement)) {
            if (!r.expression || !ts.isObjectLiteralExpression(r.expression)) continue;
            if (original && m.body.statements.length === 1 &&
                r.expression.properties.every(p => p.name && ts.isIdentifier(p.name))) {
              objects.push({ original, getter: m.name.getText(source), file,
                methods: r.expression.properties.filter(p => callable(p) || callable(p.initializer)).map(p => p.name.text),
                fields: r.expression.properties.map(p => p.name.text) });
            }
            for (const p of r.expression.properties)
              if (callable(p) || callable(p.initializer)) bindings.add(key + '.' + p.name.getText(source));
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(source);
}
for (const dir of ['packages/app/src', 'packages/core/src']) scan(dir);
const reachable = new Set();
function load(file) {
  if (reachable.has(file)) return;
  reachable.add(file);
  for (const base of imports.get(file) ?? []) {
    const target = [base, base + '.ts', base + '.tsx', base + '/index.ts'].find(f => imports.has(f));
    if (target) load(target);
  }
}
load('packages/app/src/main.tsx');
const variants = classes.filter(c => reachable.has(c.file));
function origin(c, seen = new Set()) {
  if (c.original || seen.has(c)) return c.original;
  seen.add(c);
  const parents = variants.filter(p => p.name === c.parent);
  if (parents.length === 1) return origin(parents[0], seen);
  return null;
}
function sourceMembers(c, seen = new Set()) {
  if (!c || seen.has(c)) return [];
  seen.add(c);
  const parents = variants.filter(p => p.name === c.parent);
  return [...new Set([...c.own, ...(parents.length === 1 ? sourceMembers(parents[0], seen) : [])])];
}
const mappings = [];
for (const c of variants) {
  const names = new Map();
  if (origin(c)) names.set(origin(c), null);
  for (const f of factories) if (f.name === c.name && variants.filter(v => v.name === c.name).length === 1
      && reachable.has(f.factory.split(':')[0])) names.set(f.original, f.factory);
  for (const [original, factory] of names) mappings.push({ ...c, original, factory, own: sourceMembers(c) });
}
console.log(JSON.stringify({ paths, dynamic, variants: mappings, bindings: [...bindings].filter(b => reachable.has(b.split('#')[0])).sort(),
  objects: objects.filter(o => reachable.has(o.file)) }));
