using System.Text;
using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using BTSMTL.Compilation;
using BTSMTL.Graphs;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

sealed class StandaloneNodeCatalog
{
    internal sealed record Node(string Type, string Name, string Category, IReadOnlyList<GraphNodePort> Ports);

    sealed record CatalogFile([property: JsonProperty(Required = Required.Always)] NodeDeclaration[] Nodes);

    sealed record NodeDeclaration(
        [property: JsonProperty(Required = Required.Always)] string Type,
        [property: JsonProperty(Required = Required.Always)] string Name,
        [property: JsonProperty(Required = Required.Always)] string Category,
        [property: JsonProperty(Required = Required.Always)] PortDeclaration[] Inputs,
        [property: JsonProperty(Required = Required.Always)] PortDeclaration[] Outputs);

    sealed record PortDeclaration(
        [property: JsonProperty(Required = Required.Always)] string Id,
        [property: JsonProperty(Required = Required.Always)] string Name,
        [property: JsonProperty(Required = Required.Always)] string Type,
        JToken? Default);

    readonly Dictionary<string, Node> m_Nodes = new(StringComparer.Ordinal);

    public StandaloneNodeCatalog(string? file, Func<string, bool> builtIn)
    {
        if (file is null) return;
        string path = Path.GetFullPath(file);
        CatalogFile catalog = AuthoringJsonText.Parse(File.ReadAllText(path, Encoding.UTF8)).ToObject<CatalogFile>()!;
        foreach (NodeDeclaration declaration in catalog.Nodes)
        {
            string type = Require(declaration.Type, "节点类型");
            if (builtIn(type) || m_Nodes.ContainsKey(type))
                throw new InvalidDataException($"节点目录「{path}」中的类型「{type}」已被使用。");
            var ports = declaration.Inputs.Select((port, index) => ReadPort(port, GraphAuthoringPortDirection.Input, index, type))
                .Concat(declaration.Outputs.Select((port, index) => ReadPort(port, GraphAuthoringPortDirection.Output, index, type))).ToArray();
            if (ports.Select(port => port.Id).Distinct(StringComparer.Ordinal).Count() != ports.Length)
                throw new InvalidDataException($"节点「{type}」的端口身份必须唯一。");
            m_Nodes.Add(type, new(type, Require(declaration.Name, $"{type} 的名称"),
                Require(declaration.Category, $"{type} 的类别"), ports));
        }
    }

    public IEnumerable<Node> Nodes => m_Nodes.Values;

    public Node? Find(string type) => m_Nodes.GetValueOrDefault(type);

    static GraphNodePort ReadPort(PortDeclaration port, GraphAuthoringPortDirection direction, int order, string nodeType)
    {
        string id = Require(port.Id, $"{nodeType} 的端口身份");
        bool flow = port.Type == GraphNodePort.Flow;
        if (port.Default is not null && (flow || direction == GraphAuthoringPortDirection.Output))
            throw new InvalidDataException($"节点「{nodeType}」端口「{id}」只有值输入能设置默认值。");
        if (!flow)
        {
            CompileValueType valueType = CompileValueTypes.FromId(port.Type);
            if (port.Default is not null)
                BtsmtlGraphVariableDeclarationsJson.RequireDefault(valueType, port.Default);
        }
        return new(direction, flow, id, Require(port.Name, $"{nodeType}/{id} 的名称"), port.Type, order,
            hasDefault: port.Default is not null, defaultValue: port.Default);
    }

    static string Require(string value, string member) => string.IsNullOrWhiteSpace(value)
        ? throw new InvalidDataException($"节点目录缺少{member}。") : value.Trim();
}
