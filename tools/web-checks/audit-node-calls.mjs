// Usage: URL=<Vite dev server> CHROME=<browser> node tools/web-checks/audit-node-calls.mjs GODOT_REFERENCE [previous sts2.ts] > calls.json
// Inventory rule references, bindings and the resources used by exported VFX scenes.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { chromium } from 'playwright';
import { auditReceivers, readDescriptors } from './node-receivers.mjs';

const namespace = 'MegaCrit.Sts2.Core.Nodes.';
const parse = file => ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, false);
const stubs = parse('packages/core/src/gen/stubs.ts');
const methods = new Map();
for (const cls of stubs.statements.filter(ts.isClassDeclaration)) {
  const type = cls.members.find(m => m.name?.text === '$fullName')?.initializer?.text;
  if (!type?.startsWith(namespace)) continue;
  for (const method of cls.members.filter(ts.isMethodDeclaration)) {
    if (method.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword))
      methods.set(type + '.' + method.name.text, method.body.getText(stubs));
  }
}

function callSites(file) {
  const src = parse(file), aliases = new Map(), calls = new Map(), sceneNodes = [];
  for (const stmt of src.statements.filter(ts.isVariableStatement)) {
    for (const d of stmt.declarationList.declarations) {
      const init = d.initializer;
      if (init && ts.isCallExpression(init) && init.expression.getText(src) === '$.ext') {
        const type = init.arguments[0]?.text;
        if (type?.startsWith(namespace)) aliases.set(d.name.text, type);
      }
    }
  }
  function visit(node, owner, member) {
    if (ts.isClassDeclaration(node)) owner = node.name?.text;
    if (ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node) || ts.isPropertyDeclaration(node))
      member = node.name.getText(src);
    const site = () => ({ rule: owner, member, line: src.getLineAndCharacterOfPosition(node.getStart(src)).line + 1 });
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'GetSpecialNode') {
      const [type, path] = node.arguments;
      sceneNodes.push({ ...site(), type: type?.getText(src), path: path?.text ?? path?.getText(src) });
    }
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const type = aliases.get(node.expression.text), name = node.name.text, key = type + '.' + name;
      if (type && methods.has(key)) {
        if (!calls.has(key)) calls.set(key, { type, name, sites: [] });
        calls.get(key).sites.push(site());
      }
    }
    ts.forEachChild(node, child => visit(child, owner, member));
  }
  visit(src);
  return { calls, sceneNodes };
}

const previous = process.argv[3] && callSites(process.argv[3]).calls;
const current = callSites('packages/core/src/gen/sts2.ts');
const calls = [...current.calls.values()];

function filesUnder(directory, extension) {
  const result = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...filesUnder(file, extension));
    else if (file.endsWith(extension)) result.push(file);
  }
  return result;
}

const vfxRoot = 'assets/scenes/scenes/vfx';
const vfxFiles = filesUnder(vfxRoot, '.json');
const sources = new Set();
for (const file of vfxFiles) {
  for (const item of JSON.parse(fs.readFileSync(file, 'utf8')).items) {
    if (item.src && !item.noise) sources.add(item.src);
    for (const param of Object.values(item.shader?.params ?? {})) {
      if (param?.tex) sources.add(param.tex);
    }
  }
}
const reference = path.join(process.argv[2], 'scenes/vfx');
const sceneFiles = filesUnder(reference, '.tscn');
const missingScenes = sceneFiles?.map(file => path.relative(reference, file))
  .filter(file => !fs.existsSync(path.join(vfxRoot, file.replace(/\.tscn$/, '.json'))));
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage();
  // Load the generated methods before main.tsx or any web implementation has run.
  await page.route('**/__audit_nodes__*', route => route.fulfill({ contentType: 'text/html',
    body: '<!doctype html><meta charset="utf-8"><div id="app"></div>' }));
  await page.goto(new URL('/__audit_nodes__?seed=MERCHANT&tutorials=off', process.env.URL ?? 'http://127.0.0.1:47173').href);
  const originals = await page.evaluateHandle(async ({ calls, core }) => {
    await import(core + '/gen/stubs.ts');
    const $ = await import(core + '/rt/index.ts');
    return calls.map(({ type, name }) => $.stubOf(type)?.[name]);
  }, { calls, core: '/@fs' + path.resolve('packages/core/src') });
  const rules = process.env.NODE_CONTRACTS && JSON.parse(fs.readFileSync(process.env.NODE_CONTRACTS));
  const descriptors = rules && await page.evaluate(readDescriptors, { contracts: rules.nodeContracts, core: '/@fs' + path.resolve('packages/core/src') });
  await page.evaluate(() => import('/src/main.tsx').then(() => true));
  await page.waitForFunction(() => window.ui?.screen === 'menu', null, { timeout: 90000 });
  const bindings = await page.evaluate(({ calls, originals }) => calls.map(({ type, name }, i) => {
    const fn = window.G.$.ext(type)[name];
    if (typeof fn !== 'function' || typeof originals[i] !== 'function') throw Error('Unresolved method: ' + type + '.' + name);
    // Vite can serve a second module instance after HMR. Its untouched methods have fresh identities.
    const implementation = Function.prototype.toString.call(fn);
    return fn === originals[i] || implementation === Function.prototype.toString.call(originals[i]) ? null : implementation;
  }), { calls, originals });
  calls.forEach((call, i) => {
    const key = call.type + '.' + call.name;
    call.type = call.type.slice(namespace.length);
    if (previous) call.newReference = !previous.has(key);
    call.stub = methods.get(key);
    call.web = bindings[i];
  });
  const missingTextures = await page.evaluate(async sources => {
    const { imageUrl, atlasFrame } = await import('/src/assets.ts');
    const missing = [];
    for (const source of sources) {
      const url = imageUrl(source) ?? atlasFrame(source, false)?.page;
      if (!url) { missing.push({ source, reason: 'unresolved' }); continue; }
      const response = await fetch(url, { method: 'HEAD' });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/'))
        missing.push({ source, url, status: response.status, contentType: response.headers.get('content-type') });
    }
    return missing;
  }, [...sources]);
  const resources = { referenceScenes: sceneFiles?.length ?? null, exportedScenes: vfxFiles.length,
    missingScenes: missingScenes ?? null, distinctTextures: sources.size, missingTextures };
  const samples = rules && await auditReceivers(browser, page, rules, descriptors, process.env.URL);
  console.log(JSON.stringify({ methods: calls, sceneNodes: current.sceneNodes, resources, samples }, null, 2));
} finally { await browser.close(); }
