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
    public const string ParametersMember = "parameters";

    internal sealed record Node(string Type, string Name, string Category, IReadOnlyList<GraphNodePort> Ports,
        IReadOnlyList<Parameter> Parameters);
    internal sealed record Parameter(string Id, string Name, CompileValueType Type, GraphAuthoringFieldValueKind Kind,
        JToken Default, IReadOnlyDictionary<string, string>? Choices);

    sealed record CatalogFile([property: JsonProperty(Required = Required.Always)] NodeDeclaration[] Nodes,
        ValueTypeDeclaration[]? ValueTypes);

    sealed record ValueTypeDeclaration(
        [property: JsonProperty(Required = Required.Always)] string Id,
        [property: JsonProperty(Required = Required.Always)] string StorageType);

    sealed record NodeDeclaration(
        [property: JsonProperty(Required = Required.Always)] string Type,
        [property: JsonProperty(Required = Required.Always)] string Name,
        [property: JsonProperty(Required = Required.Always)] string Category,
        [property: JsonProperty(Required = Required.Always)] PortDeclaration[] Inputs,
        [property: JsonProperty(Required = Required.Always)] PortDeclaration[] Outputs,
        ParameterDeclaration[]? Parameters);

    sealed record PortDeclaration(
        [property: JsonProperty(Required = Required.Always)] string Id,
        [property: JsonProperty(Required = Required.Always)] string Name,
        [property: JsonProperty(Required = Required.Always)] string Type,
        JToken? Default);

    sealed record ParameterDeclaration(
        [property: JsonProperty(Required = Required.Always)] string Id,
        [property: JsonProperty(Required = Required.Always)] string Name,
        [property: JsonProperty(Required = Required.Always)] string Type,
        [property: JsonProperty(Required = Required.AllowNull)] JToken Default,
        ChoiceDeclaration[]? Choices);

    sealed record ChoiceDeclaration(
        [property: JsonProperty(Required = Required.Always)] string Value,
        [property: JsonProperty(Required = Required.Always)] string Name);

    readonly Dictionary<string, Node> m_Nodes = new(StringComparer.Ordinal);
    readonly Dictionary<string, CompileValueType> m_ValueTypes = new(StringComparer.Ordinal);

    public StandaloneNodeCatalog(string? file, Func<string, bool> builtIn)
    {
        if (file is null) return;
        string path = Path.GetFullPath(file);
        CatalogFile catalog = AuthoringJsonText.Parse(File.ReadAllText(path, Encoding.UTF8)).ToObject<CatalogFile>()!;
        foreach (ValueTypeDeclaration declaration in catalog.ValueTypes ?? [])
        {
            string id = Require(declaration.Id, "项目值类型身份");
            if (!id.Contains('.') || CompileValueTypes.TryFromId(id, out _))
                throw new InvalidDataException($"项目值类型「{id}」需要带项目前缀，例如 support.ticket。");
            if (!m_ValueTypes.TryAdd(id, CompileValueTypes.FromId(declaration.StorageType)))
                throw new InvalidDataException($"节点目录「{path}」重复声明了项目值类型「{id}」。");
        }
        foreach (NodeDeclaration declaration in catalog.Nodes)
        {
            string type = Require(declaration.Type, "节点类型");
            if (builtIn(type) || m_Nodes.ContainsKey(type))
                throw new InvalidDataException($"节点目录「{path}」中的类型「{type}」已被使用。");
            var ports = declaration.Inputs.Select((port, index) => ReadPort(port, GraphAuthoringPortDirection.Input, index, type))
                .Concat(declaration.Outputs.Select((port, index) => ReadPort(port, GraphAuthoringPortDirection.Output, index, type))).ToArray();
            if (ports.Select(port => port.Id).Distinct(StringComparer.Ordinal).Count() != ports.Length)
                throw new InvalidDataException($"节点「{type}」的端口身份必须唯一。");
            Parameter[] parameters = (declaration.Parameters ?? []).Select(parameter => ReadParameter(parameter, type)).ToArray();
            if (parameters.Select(parameter => parameter.Id).Distinct(StringComparer.Ordinal).Count() != parameters.Length)
                throw new InvalidDataException($"节点「{type}」的参数身份必须唯一。");
            m_Nodes.Add(type, new(type, Require(declaration.Name, $"{type} 的名称"),
                Require(declaration.Category, $"{type} 的类别"), ports, parameters));
        }
    }

    public IEnumerable<Node> Nodes => m_Nodes.Values;
    public IEnumerable<string> ValueTypeIds => CompileValueTypes.All.Select(CompileValueTypes.Id).Concat(m_ValueTypes.Keys);

    public Node? Find(string type) => m_Nodes.GetValueOrDefault(type);

    public bool IsProjectType(string type) => m_ValueTypes.ContainsKey(type);

    public CompileValueType StorageType(string type) => m_ValueTypes.GetValueOrDefault(type) ?? CompileValueTypes.FromId(type);

    public string? ProjectStorageName(string type) => m_ValueTypes.TryGetValue(type, out var storage)
        ? CompileValueTypes.ClrType(storage).Name : null;

    GraphNodePort ReadPort(PortDeclaration port, GraphAuthoringPortDirection direction, int order, string nodeType)
    {
        string id = Require(port.Id, $"{nodeType} 的端口身份");
        bool flow = port.Type == GraphNodePort.Flow;
        if (port.Default is not null && (flow || direction == GraphAuthoringPortDirection.Output))
            throw new InvalidDataException($"节点「{nodeType}」端口「{id}」只有值输入能设置默认值。");
        if (!flow)
        {
            CompileValueType valueType = StorageType(port.Type);
            if (port.Default is not null)
                BtsmtlGraphVariableDeclarationsJson.RequireDefault(valueType, port.Default);
        }
        return new(direction, flow, id, Require(port.Name, $"{nodeType}/{id} 的名称"), port.Type, order,
            hasDefault: port.Default is not null, defaultValue: port.Default);
    }

    Parameter ReadParameter(ParameterDeclaration declaration, string nodeType)
    {
        string id = Require(declaration.Id, $"{nodeType} 的参数身份");
        string name = Require(declaration.Name, $"{nodeType}/{id} 的名称");
        CompileValueType type = StorageType(declaration.Type);
        GraphAuthoringFieldValueKind kind = CompileValueTypes.Id(type) switch
        {
            "string" => GraphAuthoringFieldValueKind.String,
            "bool" => GraphAuthoringFieldValueKind.Boolean,
            "int" or "uint" or "ulong" => GraphAuthoringFieldValueKind.Integer,
            "float" or "double" => GraphAuthoringFieldValueKind.Float,
            "vector2" => GraphAuthoringFieldValueKind.Vector2,
            "vector3" => GraphAuthoringFieldValueKind.Vector3,
            "quaternion" => GraphAuthoringFieldValueKind.Quaternion,
            _ => throw new InvalidDataException($"节点「{nodeType}」参数「{name}」不能编辑类型「{declaration.Type}」。")
        };
        Dictionary<string, string>? choices = null;
        if (declaration.Choices is { } options)
        {
            if (kind != GraphAuthoringFieldValueKind.String || options.Length == 0)
                throw new InvalidDataException($"节点「{nodeType}」参数「{name}」的候选项仅支持非空的字符串身份列表。");
            choices = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (ChoiceDeclaration option in options)
            {
                string value = Require(option.Value, $"{nodeType}/{id} 的候选身份");
                if (!choices.TryAdd(value, Require(option.Name, $"{nodeType}/{id} 的候选名称")))
                    throw new InvalidDataException($"节点「{nodeType}」参数「{name}」有重复候选「{value}」。");
            }
        }
        var parameter = new Parameter(id, name, type, kind, declaration.Default ?? JValue.CreateNull(), choices);
        RequireParameter(parameter, parameter.Default, $"节点目录「{nodeType}」");
        return parameter;
    }

    public static void InitializeParameters(Node node, JObject configuration)
    {
        if (node.Parameters.Count == 0) return;
        var values = (JObject?)configuration[ParametersMember] ?? new JObject();
        foreach (Parameter parameter in node.Parameters)
            if (!values.ContainsKey(parameter.Id)) values[parameter.Id] = parameter.Default.DeepClone();
        configuration[ParametersMember] = values;
    }

    public static IEnumerable<JObject> DescribeParameters(Node node, JObject source)
    {
        if (node.Parameters.Count == 0) yield break;
        yield return new JObject
        {
            ["member"] = ParametersMember,
            ["value"] = source[ParametersMember],
            ["shape"] = null,
            ["fields"] = new JArray(node.Parameters.Select(parameter => DescribeParameter(node.Type, parameter)))
        };
    }

    static JObject DescribeParameter(string nodeType, Parameter parameter)
    {
        var contract = new GraphAuthoringFieldAttribute(parameter.Id, parameter.Kind) { DisplayName = parameter.Name };
        JObject field = AuthoringFieldDescription.Metadata(contract, [ParametersMember, parameter.Id], CompileValueTypes.ClrType(parameter.Type));
        if (parameter.Choices is { } choices)
        {
            field["choicesTarget"] = "value";
            field["choiceKind"] = $"{nodeType}/{parameter.Id}";
            field["choicesAvailability"] = new JObject { ["available"] = true, ["reason"] = null };
            field["choices"] = new JArray(choices.Select(option => new JObject
            {
                ["value"] = option.Key, ["name"] = option.Value, ["detail"] = option.Key, ["source"] = nodeType,
                ["conflict"] = null, ["targets"] = new JArray(), ["associated"] = new JArray()
            }));
        }
        return field;
    }

    public void ValidateGraph(JObject graph, string location, AuthoringMacroInterfaces interfaces)
    {
        if (m_Nodes.Count == 0 && m_ValueTypes.Count == 0) return;
        var nodes = (JArray)graph["allNodes"]!;
        foreach (JObject source in nodes)
        {
            Node? node = Find((string)source["type"]!);
            if (node is null || node.Parameters.Count == 0) continue;
            string nodeLocation = $"{location} 节点「{node.Name}」({source["UID"]})";
            var values = source[ParametersMember] as JObject;
            foreach (Parameter parameter in node.Parameters)
                RequireParameter(parameter, values?[parameter.Id], nodeLocation);
        }

        if (m_ValueTypes.Count != 0)
            ValidateProjectConnections(BtsmtlGraphDocumentJson.Read(graph), location, interfaces);
    }

    void ValidateProjectConnections(BtsmtlGraphDocument graph, string location, AuthoringMacroInterfaces interfaces)
    {
        var ports = new Dictionary<(string Node, string Port, bool Input), GraphNodePort>();
        var boundCalls = new HashSet<string>(StringComparer.Ordinal);
        IReadOnlyList<BtsmtlGraphDocumentNode> nodes = graph.Nodes;
        foreach (BtsmtlGraphDocumentNode node in nodes)
        {
            CompileNodeRole role = BtsmtlGraphDocumentViews.MacroNodeRole(node.TypeName);
            if (role == CompileNodeRole.MacroCall && !string.IsNullOrEmpty(node.CalleeId))
                boundCalls.Add(node.Id);
            IReadOnlyList<GraphNodePort> declared = role is CompileNodeRole.MacroInput or CompileNodeRole.MacroOutput
                ? BtsmtlGraphDocumentViews.MacroPorts(role, graph) : Find(node.TypeName)?.Ports ?? [];
            foreach (GraphNodePort port in declared)
                if (IsProjectType(port.ValueTypeId)) ports.Add((node.Id, port.Id, port.IsInput), port);
        }
        if (ports.Count == 0) return;
        foreach (BtsmtlGraphDocumentNode node in nodes)
        {
            if (boundCalls.Contains(node.Id)) continue;
            foreach (JObject edge in node.OutConnections)
            {
                string target = (string)edge["targetNode"]!;
                if (boundCalls.Contains(target)) continue;
                string outputId = (string)edge["sourcePortID"]!;
                string inputId = (string)edge["targetPortID"]!;
                GraphNodePort? output = ports.GetValueOrDefault((node.Id, outputId, false));
                GraphNodePort? input = ports.GetValueOrDefault((target, inputId, true));
                if (output is null && input is null || output is not null && input is not null && interfaces.CanConnect(output, input))
                    continue;
                throw new InvalidDataException($"{location}的连线「{node.Id}/{outputId} → {target}/{inputId}」需要两端使用同一种项目值类型。");
            }
        }
    }

    static void RequireParameter(Parameter parameter, JToken? value, string location)
    {
        if (value is null)
            throw new InvalidDataException($"{location}缺少参数「{parameter.Name}」。请在检查器填写后保存。");
        if (parameter.Choices is { } choices && (value.Type != JTokenType.String || !choices.ContainsKey((string)value!)))
            throw new InvalidDataException($"{location}的参数「{parameter.Name}」必须从项目候选中选择，当前值为「{value}」。");
        try { BtsmtlGraphVariableDeclarationsJson.RequireDefault(parameter.Type, value); }
        catch (Exception error) when (error is InvalidDataException or ArgumentException or OverflowException or FormatException)
        {
            throw new InvalidDataException($"{location}的参数「{parameter.Name}」需要「{CompileValueTypes.Id(parameter.Type)}」值。", error);
        }
    }

    static string Require(string value, string member) => string.IsNullOrWhiteSpace(value)
        ? throw new InvalidDataException($"节点目录缺少{member}。") : value.Trim();
}
