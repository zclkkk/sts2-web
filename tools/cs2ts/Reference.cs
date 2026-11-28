using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

// On-demand reading copy. Line numbers refer to the unpatched decompiled file.
static class Reference
{
    public static void Print(string path)
    {
        var tree = CSharpSyntaxTree.ParseText(File.ReadAllText(path), path: path);
        var root = tree.GetRoot();
        var lines = tree.GetText().Lines;
        var folded = new HashSet<int>();
        var index = new List<string>();
        foreach (var node in root.DescendantNodes())
        {
            var name = (node as MethodDeclarationSyntax)?.Identifier.ValueText;
            var glue = node is ClassDeclarationSyntax c && c.Identifier.ValueText is "MethodName" or "SignalName" or "PropertyName"
                && c.BaseList?.Types.Any(t => t.Type.ToString().EndsWith("." + c.Identifier.ValueText)) == true;
            if (node is MethodDeclarationSyntax m && m.Modifiers.Any(SyntaxKind.OverrideKeyword))
                glue |= name is "InvokeGodotClassMethod" or "HasGodotClassMethod" or "HasGodotClassSignal"
                    or "SaveGodotObjectData" or "RestoreGodotObjectData" or "GetGodotClassPropertyValue" or "SetGodotClassPropertyValue";
            if (node is MethodDeclarationSyntax binding && binding.AttributeLists.ToString().Contains("EditorBrowsable"))
                glue |= name is "GetGodotMethodList" or "GetGodotSignalList" or "GetGodotPropertyList" or "InvokeGodotClassStaticMethod";
            if (glue)
            {
                var start = tree.GetLineSpan(node.Span).StartLinePosition.Line;
                while (start > 0 && lines[start - 1].ToString().TrimStart().StartsWith("///")) start--;
                for (int i = start; i <= tree.GetLineSpan(node.Span).EndLinePosition.Line; i++) folded.Add(i);
            }
        }
        Console.WriteLine(path);
        foreach (var line in lines)
            if (!folded.Contains(line.LineNumber) && !string.IsNullOrWhiteSpace(line.ToString()))
                Console.WriteLine($"{line.LineNumber + 1,5}  {line}");
        var seen = new HashSet<int>();
        foreach (var node in root.DescendantNodes())
        {
            var line = tree.GetLineSpan(node.Span).StartLinePosition.Line;
            if (folded.Contains(line) || seen.Contains(line)) continue;
            bool relevant = node is AwaitExpressionSyntax or ReturnStatementSyntax or ThrowStatementSyntax or FinallyClauseSyntax
                || node.IsKind(SyntaxKind.AddAssignmentExpression) || node.IsKind(SyntaxKind.SubtractAssignmentExpression)
                || node is InvocationExpressionSyntax call && call.Expression is MemberAccessExpressionSyntax a
                    && a.Name.Identifier.ValueText is "Connect" or "Disconnect" or "Cancel" or "TrySetResult" or "SetResult" or "TrySetCanceled" or "TweenCallback" or "RunSafely";
            if (!relevant) continue;
            seen.Add(line);
            var method = node.Ancestors().OfType<BaseMethodDeclarationSyntax>().FirstOrDefault();
            var owner = (method as MethodDeclarationSyntax)?.Identifier.ValueText ?? (method as ConstructorDeclarationSyntax)?.Identifier.ValueText;
            var guard = node.Parent is BlockSyntax block ? block.Parent as IfStatementSyntax : node.Parent as IfStatementSyntax;
            var condition = node is ReturnStatementSyntax && guard != null && tree.GetLineSpan(guard.Span).StartLinePosition.Line != line ? $"if ({guard.Condition})  " : "";
            index.Add($"{line + 1,5}  {owner}  {condition}{lines[line].ToString().Trim()}");
        }
        Console.WriteLine("\nSubscriptions, waits and exits (follow helpers and base calls in the source):");
        foreach (var entry in index) Console.WriteLine(entry);
    }
}
