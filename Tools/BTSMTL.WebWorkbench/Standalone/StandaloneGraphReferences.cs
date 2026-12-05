using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

static class StandaloneGraphReferences
{
    public static IEnumerable<JObject> Referrers(IReadOnlyList<AuthoringDocumentSnapshot> workspace, string identity)
    {
        foreach (var (owner, file, graph) in Graphs(workspace))
            foreach (JObject call in AuthoringMacroInterfaces.CallNodes(graph))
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
        IReadOnlyList<AuthoringDocumentSnapshot> after, IReadOnlyList<AuthoringDocumentWrite> writes,
        AuthoringMacroInterfaces interfaces,
        Func<BtsmtlGraphDocument, AuthoringSharedGraphs, Func<BtsmtlGraphDocumentNode, IReadOnlyList<GraphNodePort>>> readPorts,
        Action<JObject, string> validateGraph)
    {
        interfaces.ValidateReferences(before, after, writes,
            (_, graph, shared) => readPorts(graph, shared), validateGraph);
        HashSet<string> removedShared = ValidateTimelineWritesAndFindRemovedGraphs(before, after, writes);
        var variables = new AuthoringVariableRemovals(before, after, writes);
        if (variables.IsEmpty && removedShared.Count == 0)
            return;

        foreach (var (owner, file, graph) in Graphs(after))
        {
            string? variableOwner = (string?)graph["VariableOwnerId"];
            bool checkVariables = variables.CheckGraphOwner(variableOwner, owner.DocumentPath, file);
            if (!checkVariables && removedShared.Count == 0)
                continue;

            foreach (JObject node in (JArray)graph["allNodes"]!)
            {
                string type = (string)node["type"]!;
                if (removedShared.Count != 0 && AuthoringMacroInterfaces.IsCallNodeType(type) &&
                    (string?)node[BtsmtlGraphDocumentNode.CalleeMember] is { } target && removedShared.Contains(target))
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

    static HashSet<string> ValidateTimelineWritesAndFindRemovedGraphs(IReadOnlyList<AuthoringDocumentSnapshot> before,
        IReadOnlyList<AuthoringDocumentSnapshot> after, IReadOnlyList<AuthoringDocumentWrite> writes)
    {
        var directories = writes.Where(write => write.Kind == AuthoringDocumentKind.Graph || write.Kind == AuthoringDocumentKind.Timeline)
            .Select(write => write.DirectoryPath).ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (directories.Count == 0)
            return [];

        var saved = before.Where(document => directories.Contains(document.DirectoryPath))
            .ToDictionary(document => document.DirectoryPath, StringComparer.OrdinalIgnoreCase);
        var removed = saved.Values.Where(AuthoringMacroInterfaces.IsShared).Select(document => document.Identity)
            .ToHashSet(StringComparer.Ordinal);
        foreach (AuthoringDocumentSnapshot owner in after.Where(document => directories.Contains(document.DirectoryPath)))
        {
            bool isShared = AuthoringMacroInterfaces.IsShared(owner);
            if (isShared)
                removed.Remove(owner.Identity);
            if (owner.Kind == AuthoringDocumentKind.Timeline)
                foreach (var reference in StandaloneTimeline.References(StandaloneTimeline.Read(owner)))
                    StandaloneTimeline.Resolve(owner, reference);
        }
        if (removed.Count != 0)
            removed.ExceptWith(after.Where(AuthoringMacroInterfaces.IsShared).Select(document => document.Identity));
        return removed;
    }

    static IEnumerable<(AuthoringDocumentSnapshot Owner, string File, JObject Value)> Graphs(
        IReadOnlyList<AuthoringDocumentSnapshot> workspace)
    {
        foreach (AuthoringDocumentSnapshot owner in workspace)
            foreach (string file in StandaloneAuthoring.GraphFiles(owner.Kind, owner.Files.Keys))
                yield return (owner, file, owner.Read(file));
    }
}
