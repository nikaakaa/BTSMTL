using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using BTSMTL.Graphs;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

public readonly record struct AuthoringVariableBinding(GraphAuthoringMember Owner, GraphAuthoringMember Variable)
{
    public (string? OwnerId, string? VariableId) Read(JObject node) =>
        (ReadIdentity(node, Owner), ReadIdentity(node, Variable));

    static string? ReadIdentity(JObject node, GraphAuthoringMember field)
    {
        JToken? value = node;
        foreach (string member in field.SerializedMemberPath)
            value = (value as JObject)?[member];
        return (string?)value;
    }
}

public sealed class AuthoringVariableRemovals
{
    readonly Dictionary<string, Dictionary<string, string>?> m_Owners = new(StringComparer.Ordinal);

    public AuthoringVariableRemovals(IReadOnlyList<AuthoringDocumentSnapshot> before,
        IReadOnlyList<AuthoringDocumentSnapshot> after, IReadOnlyList<AuthoringDocumentWrite> writes)
    {
        var changed = writes.Where(write => write.Kind == AuthoringDocumentKind.Variables)
            .Select(write => write.DirectoryPath).ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (changed.Count == 0)
            return;

        var previous = before.Where(document => document.Kind == AuthoringDocumentKind.Variables &&
                changed.Contains(document.DirectoryPath))
            .ToDictionary(document => document.Identity, StringComparer.Ordinal);
        if (previous.Count == 0)
            return;

        foreach (AuthoringDocumentSnapshot document in after)
        {
            if (document.Kind != AuthoringDocumentKind.Variables || !previous.Remove(document.Identity, out var original))
                continue;
            var retained = BtsmtlGraphVariableDeclarationsJson.Read(document.Root).Variables
                .Select(variable => variable.VariableId).ToHashSet(StringComparer.Ordinal);
            var removed = BtsmtlGraphVariableDeclarationsJson.Read(original.Root).Variables
                .Where(variable => !retained.Contains(variable.VariableId))
                .ToDictionary(variable => variable.VariableId, variable => variable.Name, StringComparer.Ordinal);
            if (removed.Count != 0)
                m_Owners.Add(document.Identity, removed);
        }

        foreach (string owner in previous.Keys)
            m_Owners.Add(owner, null);
    }

    public bool IsEmpty => m_Owners.Count == 0;

    public bool CheckGraphOwner(string? owner, string document, string file)
    {
        if (owner is null || !m_Owners.TryGetValue(owner, out var removed))
            return false;
        if (removed is null)
            throw new ArgumentException($"变量声明「{owner}」仍由「{document}/{file}」使用。");
        return true;
    }

    public void CheckNode((string? OwnerId, string? VariableId) binding, string document, string file, string node)
    {
        if (binding is not (string owner, string variable) || !m_Owners.TryGetValue(owner, out var removed))
            return;
        if (removed is null)
            throw new ArgumentException($"变量声明「{owner}」仍由「{document}/{file}」的节点「{node}」使用。");
        if (removed.TryGetValue(variable, out var name))
            throw new ArgumentException($"变量「{name}」仍被「{document}/{file}」的节点「{node}」引用。");
    }
}
