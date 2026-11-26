using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

static class StandaloneGraphReferences
{
    public static IEnumerable<JObject> Referrers(IReadOnlyList<AuthoringDocumentSnapshot> workspace, string identity)
    {
        foreach (var (owner, file, graph) in Graphs(workspace))
            foreach (JObject call in StandaloneMacroAuthoring.CallNodes(graph))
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
        var deleted = writes.Where(write => write.IsDeletion &&
                (write.Kind == AuthoringDocumentKind.Graph || write.Kind == AuthoringDocumentKind.Variables))
            .Select(write => write.DirectoryPath).ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (deleted.Count == 0)
            return;
        var shared = new HashSet<string>(StringComparer.Ordinal);
        var variables = new HashSet<string>(StringComparer.Ordinal);
        foreach (AuthoringDocumentSnapshot document in before)
        {
            if (!deleted.Contains(document.DirectoryPath))
                continue;
            if (StandaloneSharedGraphs.IsShared(document))
                shared.Add(document.Identity);
            else if (document.Kind == AuthoringDocumentKind.Variables)
                variables.Add(document.Identity);
        }
        foreach (AuthoringDocumentSnapshot document in after)
        {
            if (StandaloneSharedGraphs.IsShared(document))
                shared.Remove(document.Identity);
            else if (document.Kind == AuthoringDocumentKind.Variables)
                variables.Remove(document.Identity);
        }
        if (shared.Count == 0 && variables.Count == 0)
            return;

        foreach (var (owner, file, graph) in Graphs(after))
        {
            string variableOwner = (string)graph["VariableOwnerId"]!;
            if (variables.Contains(variableOwner))
                throw new ArgumentException($"变量声明「{variableOwner}」仍由「{owner.DocumentPath}/{file}」使用。");
            if (shared.Count == 0)
                continue;
            foreach (JObject call in StandaloneMacroAuthoring.CallNodes(graph))
            {
                string? target = (string?)call[BtsmtlGraphDocumentNode.CalleeMember];
                if (target is not null && shared.Contains(target))
                    throw new ArgumentException($"共享子图「{target}」仍由「{owner.DocumentPath}/{file}」的节点「{call["UID"]}」调用。");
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
