using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using BTSMTL.Graphs;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

static class StandaloneMacroAuthoring
{
    const string InputValues = "_inputPortValues";
    static readonly GraphAuthoringFieldAttribute s_PortDefaults = new(InputValues,
        GraphAuthoringFieldValueKind.Object) { AuthoringVisible = false };
    static readonly GraphAuthoringMember s_Callee =
        GraphAuthoringMemberBindings.Contract(typeof(BtsmtlMacroCallNode))["graphId"];

    public static string CallType => nameof(BtsmtlMacroCallNode);
    public static string CallLabel => "调用共享子图";

    public static IEnumerable<JObject> Fields(BtsmtlGraphDocument graph, JObject node, StandaloneSharedGraphs workspace)
    {
        string? current = (string?)node[BtsmtlGraphDocumentNode.CalleeMember];
        JObject inputs = (JObject)node[InputValues]!;
        string nodeId = (string)node["UID"]!;
        var connectedIds = graph.Nodes.SelectMany(source => source.OutConnections.Select(edge =>
            (Source: source.Id, Edge: edge))).SelectMany(link =>
            link.Source == nodeId ? new[] { (string)link.Edge["sourcePortID"]! } :
            (string?)link.Edge["targetNode"] == nodeId ? [(string)link.Edge["targetPortID"]!] : Array.Empty<string>())
            .ToHashSet(StringComparer.Ordinal);
        var currentPorts = workspace.CallPorts(current)?.ToDictionary(port => port.Id, StringComparer.Ordinal) ?? [];
        var domains = graph.Domains.ToHashSet(StringComparer.Ordinal);
        var choices = new JArray(workspace.Documents.Where(document => document.Identity != graph.AuthoringId)
            .OrderBy(document => (string?)document.Root["name"], StringComparer.Ordinal).ThenBy(document => document.DocumentPath, StringComparer.Ordinal)
            .Select(document =>
            {
                var ports = workspace.CallPorts(document.Identity)!.ToDictionary(port => port.Id, StringComparer.Ordinal);
                string? conflict = document.Root["Domains"]!.Values<string>().Any(domain => !domains.Contains(domain))
                    ? "子图声明的领域超出调用方的领域。"
                    : connectedIds.Any(id => !ports.TryGetValue(id, out var after) ||
                        currentPorts.TryGetValue(id, out var before) && !SamePort(before, after))
                        ? "更换后已有连线的端口会失效，请先断开这些连线。"
                        : null;
                var values = new JObject(ports.Values.Where(port => port.IsInput && !port.IsFlow).Select(port => new JProperty(port.Id,
                    inputs[port.Id] is { } value && currentPorts.TryGetValue(port.Id, out var before) && SamePort(before, port)
                        ? value.DeepClone() : StandaloneAuthoring.PortDefault(port))));
                return new JObject
                {
                    ["value"] = document.Identity, ["name"] = (string?)document.Root["name"],
                    ["detail"] = document.DocumentPath, ["source"] = document.DocumentPath,
                    ["conflict"] = conflict, ["targets"] = new JArray(),
                    ["associated"] = new JArray(new JObject
                    {
                        ["fieldId"] = InputValues, ["serializedMemberPath"] = new JArray(InputValues),
                        ["value"] = values
                    })
                };
            }));
        JObject field = StandaloneFieldDescription.Metadata(s_Callee);
        field["displayName"] = "共享子图";
        field["choiceKind"] = s_Callee.Metadata.PickerKind;
        field["choicesAvailability"] = new JObject
        {
            ["available"] = choices.Count > 0,
            ["reason"] = choices.Count == 0 ? "在 Project 中先创建一份可供调用的共享子图。" : null
        };
        field["choices"] = choices;
        yield return StandaloneFieldDescription.Stored(node, s_Callee, field);
        yield return StandaloneFieldDescription.Stored(node, InputValues,
            StandaloneFieldDescription.Metadata(s_PortDefaults, [InputValues], typeof(JObject)));
    }

    static bool SamePort(GraphNodePort before, GraphNodePort after) =>
        before.IsInput == after.IsInput && before.ValueTypeId == after.ValueTypeId;

    public static object Relation(AuthoringGraphProjection caller, AuthoringGraphNode node,
        AuthoringDocumentSnapshot callee) => new
    {
        source = new
        {
            owner = caller.Owner, ownerName = caller.OwnerName, file = caller.File, graphId = caller.Id, nodeId = node.Id,
            fieldId = s_Callee.Metadata.FieldId, serializedMemberPath = s_Callee.SerializedMemberPath, roles = new JObject()
        },
        target = new
        {
            kind = "graph", id = callee.Identity, displayName = (string?)callee.Root["name"],
            role = "Subgraph", owner = callee.DocumentPath, ownerName = (string?)callee.Root["name"],
            file = callee.Kind.RootFile, ownership = "Shared"
        }
    };
}
