using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;

static class AssemblyIndex
{
    public static string[] Types(string dll)
    {
        using var stream = File.OpenRead(dll);
        using var pe = new PEReader(stream);
        var md = pe.GetMetadataReader();
        string Name(TypeDefinition t)
        {
            string n = md.GetString(t.Name);
            if (!t.GetDeclaringType().IsNil) return Name(md.GetTypeDefinition(t.GetDeclaringType())) + "+" + n;
            var ns = md.GetString(t.Namespace);
            return ns.Length > 0 ? ns + "." + n : n;
        }
        return md.TypeDefinitions.Select(h => Name(md.GetTypeDefinition(h))).Order(StringComparer.Ordinal).ToArray();
    }
}
