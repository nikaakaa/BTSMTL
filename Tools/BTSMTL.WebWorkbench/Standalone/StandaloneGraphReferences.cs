using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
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

    public static void ValidateSave(IReadOnlyList<AuthoringDocumentSnapshot> before,
        IReadOnlyList<AuthoringDocumentSnapshot> after, IReadOnlyList<AuthoringDocumentWrite> writes)
    {
        var timelines = writes.Where(write => write.Kind == AuthoringDocumentKind.Timeline && !write.IsDeletion)
            .Select(write => write.DirectoryPath).ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (timelines.Count != 0)
            foreach (AuthoringDocumentSnapshot timeline in after.Where(document => timelines.Contains(document.DirectoryPath)))
                foreach (var reference in StandaloneTimeline.References(StandaloneTimeline.Read(timeline)))
                    StandaloneTimeline.Resolve(timeline, reference);

        var variables = new AuthoringVariableRemovals(before, after, writes);
        var shared = RemovedSharedGraphs(before, after, writes);
        if (variables.IsEmpty && shared.Count == 0)
            return;

        foreach (var (owner, file, graph) in Graphs(after))
        {
            string? variableOwner = (string?)graph["VariableOwnerId"];
            bool checkVariables = variables.CheckGraphOwner(variableOwner, owner.DocumentPath, file);
            if (!checkVariables && shared.Count == 0)
                continue;

            foreach (JObject node in (JArray)graph["allNodes"]!)
            {
                string type = (string)node["type"]!;
                if (shared.Count != 0 && StandaloneSharedGraphs.IsCallNodeType(type) &&
                    (string?)node[BtsmtlGraphDocumentNode.CalleeMember] is { } target && shared.Contains(target))
                    throw new ArgumentException($"共享子图「{target}」仍由「{owner.DocumentPath}/{file}」的节点「{node["UID"]}」调用。");

                if (checkVariables && StandaloneVariableNodeType.All.TryGetValue(type, out var variable))
                {
                    var binding = variable.Binding(node);
                    if (binding.OwnerId == variableOwner)
                        variables.CheckNode(binding, owner.DocumentPath, file, (string)node["UID"]!);
                }
            }
        }
    }

    static HashSet<string> RemovedSharedGraphs(IReadOnlyList<AuthoringDocumentSnapshot> before,
        IReadOnlyList<AuthoringDocumentSnapshot> after, IReadOnlyList<AuthoringDocumentWrite> writes)
    {
        var deleted = writes.Where(write => write.Kind == AuthoringDocumentKind.Graph && write.IsDeletion)
            .Select(write => write.DirectoryPath).ToHashSet(StringComparer.OrdinalIgnoreCase);
        return deleted.Count == 0 ? [] : before.Where(document => deleted.Contains(document.DirectoryPath) &&
                StandaloneSharedGraphs.IsShared(document)).Select(document => document.Identity)
            .Except(after.Where(StandaloneSharedGraphs.IsShared).Select(document => document.Identity), StringComparer.Ordinal)
            .ToHashSet(StringComparer.Ordinal);
    }

    static IEnumerable<(AuthoringDocumentSnapshot Owner, string File, JObject Value)> Graphs(
        IReadOnlyList<AuthoringDocumentSnapshot> workspace)
    {
        foreach (AuthoringDocumentSnapshot owner in workspace)
            foreach (string file in StandaloneAuthoring.GraphFiles(owner.Kind, owner.Files.Keys))
                yield return (owner, file, owner.Read(file));
    }
}
