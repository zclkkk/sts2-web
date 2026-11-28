using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

static class Inventory
{
    record NodeUse(string receiverType, string receiver, string method, string owner, string caller, string file, int line);
    record Site(string caller, string file, int line, string expression, string context);
    static string Digest(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant();
    static string Tokens(SyntaxNode node) => string.Join(" ", node.DescendantTokens().Select(token => token.Text));
    static string Id(ISymbol s) => s.GetDocumentationCommentId() ?? Ctx.Full(s);
    static IEnumerable<ISymbol> References(SemanticModel model, ExpressionSyntax expr)
    {
        if (expr is SimpleNameSyntax or BaseObjectCreationExpressionSyntax or ElementAccessExpressionSyntax
            or BinaryExpressionSyntax or PrefixUnaryExpressionSyntax or PostfixUnaryExpressionSyntax or CastExpressionSyntax)
        {
            var info = model.GetSymbolInfo(expr);
            if (info.Symbol is {} member) yield return member;
            else foreach (var candidate in info.CandidateSymbols) yield return candidate;
        }
        if (model.GetConversion(expr) is { IsUserDefined: true, MethodSymbol: {} conversion })
            yield return conversion;
    }
    static string Key(ISymbol symbol)
    {
        var s = symbol.OriginalDefinition;
        var result = s switch {
            IMethodSymbol m => m.ReturnType, IPropertySymbol p => p.Type,
            IFieldSymbol f => f.Type, IEventSymbol e => e.Type, _ => null
        };
        return (s.IsStatic ? "static " : "") + Id(s) + " -> " + result?.ToDisplayString();
    }

    public static void Write(Ctx ctx, string root, string dll, string output)
    {
        var included = ctx.Included.Select(Ctx.TypeKey).ToHashSet();
        var types = new SortedDictionary<string, string>(StringComparer.Ordinal);
        foreach (var name in AssemblyIndex.Types(dll))
        {
            types[name] = included.Contains(name) ? "translated" : name.Contains('<') ? "compiler" : "external";
        }
        // Stable source tokens survive line/format changes and identify changes to pure translated rules.
        var parts = new Dictionary<string, List<string>>();
        var nodeBases = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
        foreach (var tree in ctx.Comp.SyntaxTrees)
        {
            var model = ctx.Comp.GetSemanticModel(tree);
            foreach (var decl in tree.GetRoot().DescendantNodes().OfType<MemberDeclarationSyntax>()
                         .Where(n => n is BaseTypeDeclarationSyntax or DelegateDeclarationSyntax))
            {
                if (model.GetDeclaredSymbol(decl) is not INamedTypeSymbol t) continue;
                string name = Ctx.TypeKey(t);
                if (!types.ContainsKey(name)) continue;
                if (name.StartsWith("MegaCrit.Sts2.Core.Nodes.", StringComparison.OrdinalIgnoreCase))
                {
                    var bases = new List<string>();
                    for (var b = t.BaseType; b != null; b = b.BaseType) bases.Add(Ctx.TypeKey(b));
                    nodeBases[name] = bases.Concat(t.AllInterfaces.Select(Ctx.TypeKey)).ToArray();
                }
                if (!parts.TryGetValue(name, out var hashes)) parts[name] = hashes = new();
                hashes.Add(Digest(Tokens(decl)));
            }
        }
        var typeSources = parts.OrderBy(row => row.Key, StringComparer.Ordinal).ToDictionary(row => row.Key, row => Digest(string.Join("\n", row.Value.Order(StringComparer.Ordinal))));
        // Union the source references with the emitter's own set (implicit calls also create stubs).
        var members = new SortedDictionary<string, List<Site>>(StringComparer.Ordinal);
        var implementations = new SortedDictionary<string, string>(StringComparer.Ordinal);
        var nodeUses = new HashSet<NodeUse>();
        var nodeContracts = new SortedDictionary<string, object>(StringComparer.Ordinal);
        List<Site> Member(ISymbol s)
        {
            var key = Key(s);
            if (members.TryGetValue(key, out var sites)) return sites;
            if (s.ContainingNamespace.ToDisplayString().StartsWith("MegaCrit.Sts2.Core.Nodes.", StringComparison.OrdinalIgnoreCase) || s.ContainingNamespace.ToDisplayString().Equals("MegaCrit.Sts2.Core.Nodes", StringComparison.OrdinalIgnoreCase))
                nodeContracts[key] = NodeContracts.Describe(ctx.Comp, root, s.OriginalDefinition);
            var refs = s.OriginalDefinition.DeclaringSyntaxReferences;
            if (refs.Length != 0)
                implementations[key] = Digest(string.Join("\n", refs.Select(r => Tokens(r.GetSyntax())).Order(StringComparer.Ordinal)));
            return members[key] = new();
        }
        foreach (var uses in ctx.ExtUses.Values)
            foreach (var member in uses) Member(member);
        var declarations = ctx.Included.SelectMany(t => t.DeclaringSyntaxReferences).GroupBy(r => r.SyntaxTree);
        foreach (var group in declarations)
        {
            var tree = group.Key;
            var model = ctx.Comp.GetSemanticModel(tree);
            var file = Path.GetRelativePath(root, tree.FilePath);
            var contexts = new Dictionary<SyntaxNode, string>();
            foreach (var decl in group)
            {
                var body = decl.GetSyntax();
                foreach (var node in body.DescendantNodes(n => n == body || n is not BaseTypeDeclarationSyntax).OfType<ExpressionSyntax>())
                foreach (var symbol in References(model, node))
                {
                    var s = symbol;
                    if (s is not (IMethodSymbol or IPropertySymbol or IFieldSymbol or IEventSymbol)) continue;
                    if (s is IMethodSymbol { MethodKind: MethodKind.BuiltinOperator }) continue;
                    // Keep the concrete receiver before reducing extension methods or discarding translated helpers.
                    if (node is SimpleNameSyntax && s is IMethodSymbol method && node.Parent is MemberAccessExpressionSyntax or MemberBindingExpressionSyntax)
                    {
                        var declared = method.ReducedFrom ?? method;
                        string ownerType = declared.ContainingType.ToDisplayString();
                        if ((!declared.IsStatic && ownerType.StartsWith("Godot.", StringComparison.Ordinal)) ||
                            ownerType == "MegaCrit.Sts2.Core.Helpers.GodotTreeExtensions")
                        {
                            var receiver = node.Parent is MemberAccessExpressionSyntax ma && ma.Name == node ? ma.Expression
                                : node.Parent is MemberBindingExpressionSyntax ? node.Ancestors().OfType<ConditionalAccessExpressionSyntax>().FirstOrDefault()?.Expression : null;
                            if (method.IsStatic && method.ReducedFrom == null && node.Parent.Parent is InvocationExpressionSyntax call)
                                receiver = call.ArgumentList.Arguments.FirstOrDefault()?.Expression;
                            if (receiver != null && model.GetTypeInfo(receiver).Type is INamedTypeSymbol rt)
                                nodeUses.Add(new(Ctx.TypeKey(rt), Tokens(receiver), method.Name, ownerType, node.Ancestors().OfType<MethodDeclarationSyntax>().FirstOrDefault()?.Identifier.Text, file,
                                    tree.GetLineSpan(node.Span).StartLinePosition.Line + 1));
                        }
                    }
                    if (s is IMethodSymbol { ReducedFrom: {} reduced }) s = reduced;
                    if (s.ContainingType == null || ctx.IsIncluded(s.ContainingType) || Ctx.IsBcl(s.ContainingType)) continue;
                    var owner = node.Ancestors().OfType<MemberDeclarationSyntax>().First();
                    var caller = model.GetDeclaredSymbol(owner) ?? model.GetEnclosingSymbol(node.SpanStart);
                    while (caller != null && caller.GetDocumentationCommentId() == null) caller = caller.ContainingSymbol;
                    if (!contexts.TryGetValue(owner, out var context))
                        contexts[owner] = context = Digest(Tokens(owner));
                    SyntaxNode expr = node.Parent is MemberAccessExpressionSyntax or MemberBindingExpressionSyntax ? node.Parent : node;
                    if (expr.Parent is InvocationExpressionSyntax invocation && invocation.Expression == expr) expr = invocation;
                    if (expr.Parent is ConditionalAccessExpressionSyntax conditional) expr = conditional;
                    Member(s).Add(new(caller == null ? file : Id(caller), file,
                        tree.GetLineSpan(node.Span).StartLinePosition.Line + 1, Tokens(expr), context));
                }
            }
        }
        foreach (var sites in members.Values)
            sites.Sort((a, b) => {
                var byFile = string.CompareOrdinal(a.file, b.file);
                if (byFile != 0) return byFile;
                var byLine = a.line.CompareTo(b.line);
                return byLine != 0 ? byLine : string.CompareOrdinal(a.expression, b.expression);
            });
        using var stream = File.OpenRead(dll);
        var report = new { dllSha256 = Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant(), types, typeSources, implementations, members, nodeContracts, nodeBases, nodeUses = nodeUses.OrderBy(u => u.file, StringComparer.Ordinal).ThenBy(u => u.line).ThenBy(u => u.receiver, StringComparer.Ordinal).ThenBy(u => u.method, StringComparer.Ordinal) };
        File.WriteAllText(output, JsonSerializer.Serialize(report));
        Console.WriteLine($"inventory: {types.Count} DLL types, {members.Count} external members → {output}");
    }
}
