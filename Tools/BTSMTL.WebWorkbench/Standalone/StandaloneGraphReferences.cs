using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using BTSMTL.Graphs;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

static class StandaloneGraphReferences
{
    public static IEnumerable<JObject> Referrers(IReadOnlyList<AuthoringDocumentSnapshot> workspace, string identity)
    {
        foreach (var (owner, file, graph) in Graphs(workspace))
            foreach (JObject call in StandaloneSharedGraphs.CallNodes(graph))
            {
                JToken? reference = call[BtsmtlGraphDocumentNode.CalleeMember];
                if ((string?)reference != identity)
                    continue;
                yield return new JObject
                {
                    ["identity"] = identity, ["owner"] = owner.DocumentPath, ["ownerName"] = StandaloneAuthoring.DocumentName(owner),
                    ["file"] = file, ["path"] = reference!.Path, ["graphId"] = graph["AuthoringId"], ["nodeId"] = call["UID"]
                };
            }
    }

    public static void ValidateRemovals(IReadOnlyList<AuthoringDocumentSnapshot> before,
        IReadOnlyList<AuthoringDocumentSnapshot> after, IReadOnlyList<AuthoringDocumentWrite> writes)
    {
        var changed = writes.Where(write => write.Kind == AuthoringDocumentKind.Variables ||
                (write.Kind == AuthoringDocumentKind.Graph && write.IsDeletion))
            .Select(write => write.DirectoryPath).ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (changed.Count == 0)
            return;

        var shared = new HashSet<string>(StringComparer.Ordinal);
        var previousOwners = new Dictionary<string, AuthoringDocumentSnapshot>(StringComparer.Ordinal);
        foreach (AuthoringDocumentSnapshot document in before)
        {
            if (!changed.Contains(document.DirectoryPath))
                continue;
            if (document.Kind == AuthoringDocumentKind.Variables)
                previousOwners.Add(document.Identity, document);
            else if (StandaloneSharedGraphs.IsShared(document))
                shared.Add(document.Identity);
        }
        if (shared.Count == 0 && previousOwners.Count == 0)
            return;

        var removedVariables = new Dictionary<string, Dictionary<string, string>>(StringComparer.Ordinal);
        foreach (AuthoringDocumentSnapshot document in after)
        {
            if (document.Kind == AuthoringDocumentKind.Variables &&
                previousOwners.Remove(document.Identity, out var previous))
            {
                var retained = BtsmtlGraphVariableDeclarationsJson.Read(document.Root).Variables
                    .Select(variable => variable.VariableId).ToHashSet(StringComparer.Ordinal);
                var removed = BtsmtlGraphVariableDeclarationsJson.Read(previous.Root).Variables
                    .Where(variable => !retained.Contains(variable.VariableId))
                    .ToDictionary(variable => variable.VariableId, variable => variable.Name, StringComparer.Ordinal);
                if (removed.Count != 0)
                    removedVariables.Add(document.Identity, removed);
            }
            else if (shared.Count != 0 && StandaloneSharedGraphs.IsShared(document))
                shared.Remove(document.Identity);
        }
        if (shared.Count == 0 && previousOwners.Count == 0 && removedVariables.Count == 0)
            return;

        foreach (var (owner, file, graph) in Graphs(after))
        {
            string? variableOwner = (string?)graph["VariableOwnerId"];
            Dictionary<string, string>? removedFromGraph = null;
            if (variableOwner is not null)
            {
                if (previousOwners.ContainsKey(variableOwner))
                    throw new ArgumentException($"变量声明「{variableOwner}」仍由「{owner.DocumentPath}/{file}」使用。");
                removedVariables.TryGetValue(variableOwner, out removedFromGraph);
            }
            if (shared.Count == 0 && removedFromGraph is null)
                continue;

            foreach (JObject node in (JArray)graph["allNodes"]!)
            {
                string type = (string)node["type"]!;
                if (shared.Count != 0 && StandaloneSharedGraphs.IsCallNodeType(type) &&
                    (string?)node[BtsmtlGraphDocumentNode.CalleeMember] is { } target && shared.Contains(target))
                    throw new ArgumentException($"共享子图「{target}」仍由「{owner.DocumentPath}/{file}」的节点「{node["UID"]}」调用。");
                if (removedFromGraph is not null && StandaloneVariableNodeType.All.TryGetValue(type, out var variable) &&
                    variable.Binding(node) is (string referencedOwner, string variableId) && referencedOwner == variableOwner &&
                    removedFromGraph.TryGetValue(variableId, out var name))
                    throw new ArgumentException($"变量「{name}」仍被「{owner.DocumentPath}/{file}」的节点「{node["UID"]}」引用。");
            }
        }
    }

    static IEnumerable<(AuthoringDocumentSnapshot Owner, string File, JObject Value)> Graphs(
        IReadOnlyList<AuthoringDocumentSnapshot> workspace)
    {
        foreach (AuthoringDocumentSnapshot owner in workspace)
            foreach (string file in StandaloneAuthoring.GraphFiles(owner.Kind, owner.Files.Keys))
                yield return (owner, file, owner.Read(file));
    }
}
