using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp.Syntax;

// Read reference declarations without loading Godot or running a game static constructor.
static class NodeContracts
{
    static ExpressionSyntax Value(ISymbol s) => s?.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() switch {
        VariableDeclaratorSyntax v => v.Initializer?.Value,
        PropertyDeclarationSyntax p => p.ExpressionBody?.Expression ?? p.Initializer?.Value,
        _ => null
    };

    // Resolve only expressions for which every element is known. A computed list stays in the ledger.
    static string[] Paths(Compilation comp, ExpressionSyntax expr, int depth = 0)
    {
        if (expr == null || depth > 32) return null;
        var model = comp.GetSemanticModel(expr.SyntaxTree);
        if (model.GetConstantValue(expr) is { HasValue: true, Value: string literal }) return new[] { literal };
        string[] Read(ExpressionSyntax e) => Paths(comp, e, depth + 1);
        string[] Join(IEnumerable<ExpressionSyntax> values)
        {
            var parts = values.Select(Read).ToArray();
            return parts.Any(p => p == null) ? null : parts.SelectMany(p => p).ToArray();
        }
        if (expr is IdentifierNameSyntax or MemberAccessExpressionSyntax)
            return Read(Value(model.GetSymbolInfo(expr).Symbol));
        if (expr is ArrayCreationExpressionSyntax { Initializer: {} items }) return Join(items.Expressions);
        if (expr is ObjectCreationExpressionSyntax obj && obj.Type.ToString().Contains("_003C_003Ez__ReadOnly")
            && obj.ArgumentList?.Arguments.Count == 1) return Read(obj.ArgumentList.Arguments[0].Expression);
        if (expr is InvocationExpressionSyntax { Expression: MemberAccessExpressionSyntax access } call
            && call.ArgumentList.Arguments.Count == 1 && model.GetSymbolInfo(call).Symbol is IMethodSymbol method)
        {
            var arg = call.ArgumentList.Arguments[0].Expression;
            var owner = method.ContainingType.ToDisplayString();
            if (owner == "System.Linq.Enumerable" && method.Name is "Concat" or "Append")
                return Join(new[] { access.Expression, arg });
            var paths = Read(arg);
            if (paths?.Length != 1) return null;
            string p = paths[0];
            string path = (owner, method.Name) switch {
                ("MegaCrit.Sts2.Core.Helpers.SceneHelper", "GetScenePath") => "res://scenes/" + (p.StartsWith('/') ? p[1..] : p) + ".tscn",
                ("MegaCrit.Sts2.Core.Helpers.ImageHelper", "GetImagePath") => "res://images/" + (p.StartsWith('/') ? p[1..] : p),
                ("MegaCrit.Sts2.Core.Audio.Debug.TmpSfx", "GetPath") => "res://debug_audio/" + p,
                ("MegaCrit.Sts2.Core.Nodes.CommonUi.NSubmenuPortrait", "GetIconPath") => "res://images/ui/main_menu/submenu_" + p.ToLowerInvariant() + ".png",
                _ => null
            };
            return path == null ? null : new[] { path };
        }
        return null;
    }

    static bool ContainsModel(ITypeSymbol type)
    {
        if (type is not INamedTypeSymbol t) return false;
        for (var parent = t; parent != null; parent = parent.BaseType)
            if (parent.ToDisplayString() == "MegaCrit.Sts2.Core.Models.AbstractModel") return true;
        return t.TypeArguments.Any(ContainsModel);
    }

    public static object Describe(Compilation comp, string root, ISymbol s)
    {
        var syntax = s.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax();
        var span = syntax?.GetLocation().GetLineSpan();
        var type = s switch { IMethodSymbol m => m.ReturnType, IPropertySymbol p => p.Type, IFieldSymbol f => f.Type, _ => null };
        var owner = s.ContainingType;
        return new {
            owner = Ctx.TypeKey(owner), name = s.Name, kind = s.Kind.ToString(), isStatic = s.IsStatic,
            result = type?.ToDisplayString(), model = ContainsModel(type),
            file = span == null ? null : Path.GetRelativePath(root, span.Value.Path),
            start = span?.StartLinePosition.Line + 1, end = span?.EndLinePosition.Line + 1,
            enumValue = owner.TypeKind == TypeKind.Enum && s is IFieldSymbol f2 ? f2.ConstantValue : null,
            paths = s.IsStatic && s.Name is "AssetPaths" or "scenePath" ? Paths(comp, Value(s)) : null
        };
    }
}
