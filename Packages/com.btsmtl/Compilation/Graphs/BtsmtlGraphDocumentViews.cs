using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using BTSMTL.Authoring.Graph;
using BTSMTL.Graphs;
using BTSMTL.Orchestration;
using Newtonsoft.Json.Linq;
using ThirdPersonSimulation;

namespace BTSMTL.Compilation
{
    public sealed class BtsmtlGraphDocumentViews
    {
        readonly Func<string, BtsmtlGraphDocument> m_Document;
        readonly Func<BtsmtlGraphDocument, BtsmtlGraphDocumentNode, object> m_Definition;
        readonly Func<BtsmtlGraphDocumentNode, object, GraphNodeFields> m_Fields;
        readonly Func<GraphNodeFields, GraphNodeCompileDescription> m_Describe;
        readonly IGraphNodeVariableResolver m_Variables;
        readonly Dictionary<(string Root, string Graph), CompileGraph> m_Graphs = new();
        readonly HashSet<string> m_Active = new(StringComparer.Ordinal);

        public BtsmtlGraphDocumentViews(Func<string, BtsmtlGraphDocument> document,
            Func<BtsmtlGraphDocument, BtsmtlGraphDocumentNode, object> definition,
            Func<BtsmtlGraphDocumentNode, object, GraphNodeFields> fields,
            Func<GraphNodeFields, GraphNodeCompileDescription> describe,
            IGraphNodeVariableResolver variables)
        {
            m_Document = document;
            m_Definition = definition;
            m_Fields = fields;
            m_Describe = describe;
            m_Variables = variables ?? throw new ArgumentNullException(nameof(variables));
        }

        public BtsmtlGraphDocument Document(string id) => m_Document(id);

        public CompileGraph Read(BtsmtlGraphDocument document) => Read(document, document.AuthoringId, document.Domains);

        CompileGraph Read(BtsmtlGraphDocument document, string rootId, IReadOnlyList<string> rootDomains)
        {
            if (m_Active.Contains(document.AuthoringId))
                throw new InvalidDataException($"子图 '{document.AuthoringId}' 递归调用自身。");
            if (m_Graphs.TryGetValue((rootId, document.AuthoringId), out CompileGraph existing))
                return existing;
            m_Active.Add(document.AuthoringId);
            try
            {
                if (document.IsMacro)
                    RequireInterface(document);
                var view = new CompileGraph(document.AuthoringId, SourceType(document),
                    document.Inputs.Select(Parameter).ToArray(), document.Outputs.Select(Parameter).ToArray());
                var connected = new HashSet<(string, string)>(document.Nodes.SelectMany(node => node.OutConnections)
                    .Select(edge => ((string)edge["targetNode"], (string)edge["targetPortID"])));
                var nodes = document.Nodes.Select(node => Node(document, node, connected, rootId, rootDomains)).ToArray();
                view.Complete(nodes, node => document.Node(node.Id).OutConnections.Select(edge =>
                    new CompileEdge((string)edge["UID"], "BTSMTL.Graphs.Connection", node,
                        (string)edge["sourcePortID"], (string)edge["targetNode"], (string)edge["targetPortID"],
                        node.ValueOutputs.Any(port => port.Id == (string)edge["sourcePortID"]))));
                foreach (CompileNode node in view.Nodes)
                    foreach (CompileEdge edge in node.OutEdges)
                    {
                        if (!edge.IsValue)
                        {
                            if (!node.FlowOutputs.Contains(edge.SourcePortId) || !edge.Target.FlowInputs.Contains(edge.TargetPortId))
                                throw new InvalidDataException($"连接 '{edge.Id}' 的执行端口不匹配。");
                            continue;
                        }
                        CompileValueType source = node.ValueOutputs.Single(port => port.Id == edge.SourcePortId).Type;
                        CompileValueType target = edge.Target.Input(edge.TargetPortId).Type;
                        if (!source.IsAssignableTo(target))
                            throw new InvalidDataException(
                                $"连接 '{edge.Id}' 从节点 '{node.Id}' 输出 '{edge.SourcePortId}'（{source.DisplayName}）" +
                                $"到节点 '{edge.TargetNodeId}' 输入 '{edge.TargetPortId}'（{target.DisplayName}）的值类型不兼容。");
                    }
                m_Graphs.Add((rootId, document.AuthoringId), view);
                return view;
            }
            finally
            {
                m_Active.Remove(document.AuthoringId);
            }
        }

        CompileNode Node(BtsmtlGraphDocument document, BtsmtlGraphDocumentNode source,
            HashSet<(string, string)> connected, string rootId, IReadOnlyList<string> rootDomains)
        {
            BtsmtlNativeValueNodeCatalog.TryGet(source.TypeName, out BtsmtlNativeValueNodeDefinition native);
            CompileNodeRole role = MacroNodeRole(source.TypeName);
            object definition = native == null && role == CompileNodeRole.Leaf ? m_Definition(document, source) : null;
            if (definition != null && GraphNodeDomains.TryGet(definition.GetType(), out string domain) &&
                !document.Domains.Contains(domain, StringComparer.Ordinal))
                throw new InvalidDataException($"节点 '{source.Id}' 的领域 '{domain}' 不属于当前图。");
            if (definition is IBtsmtlVariableFlowNode)
                role = CompileNodeRole.Variable;
            BtsmtlGraphDocument callee = role == CompileNodeRole.MacroCall
                ? m_Document(source.CalleeId ?? throw new InvalidDataException($"图 '{document.AuthoringId}' 节点 '{source.Id}' 未设置子图引用。"))
                : null;
            IReadOnlyList<GraphNodePort> ports = native != null ? native.Ports : role switch
            {
                CompileNodeRole.MacroCall or CompileNodeRole.MacroInput or CompileNodeRole.MacroOutput =>
                    MacroPorts(role, document, callee),
                _ => GraphNodePortShapes.Of(definition, null, m_Variables)
            };
            GraphNodeFields fields = definition == null ? null : m_Fields(source, definition);
            JObject values = source.InputValues();
            bool variable = definition is IBtsmtlVariableFlowNode;
            bool hostOutput = definition is IBtsmtlHostInputFlowNode &&
                GraphOrchestrationNodeDeclaration.Of(definition.GetType()).HostInputs == null;
            var node = new CompileNode(source.Id, definition?.GetType().FullName ?? source.TypeName,
                native?.Kind ?? source.TypeName, definition?.GetType(), role,
                ports.Where(port => port.IsInput && port.IsFlow).Select(port => port.Id).ToArray(),
                ports.Where(port => !port.IsInput && port.IsFlow).Select(port => port.Id).ToArray(),
                ports.Where(port => port.IsInput && !port.IsFlow).Select(port =>
                {
                    CompileValueType type = CompileValueTypes.FromId(port.ValueTypeId).WithObjectKind(port.ObjectKind);
                    JToken value = values.TryGetValue(port.Id, out JToken stored) ? stored :
                        throw new InvalidDataException($"节点 '{source.Id}' 缺少端口 '{port.Id}' 的正式作者默认值。");
                    return new CompileValuePort(port.Id, native != null ? native.Input(port.Id) : variable ? "m_Value" : port.Id,
                        type, connected.Contains((source.Id, port.Id)), port.Required,
                        PortDefault(document, source, port.Id, type, value));
                }).ToArray(),
                ports.Where(port => !port.IsInput && !port.IsFlow).Select(port => new CompileValuePort(port.Id,
                    native != null ? native.Output(port.Id) : variable || hostOutput ? "m_Output" : port.Id,
                    CompileValueTypes.FromId(port.ValueTypeId).WithObjectKind(port.ObjectKind))).ToArray(), () => fields,
                _ => Describe(source, definition, native, fields));
            if (callee != null)
            {
                if (!callee.IsMacro || callee.Domains.Except(rootDomains, StringComparer.Ordinal).Any())
                    throw new InvalidDataException($"调用 '{source.Id}' 的子图类型或领域不属于调用方。");
                node.WithCallee(Read(callee, rootId, rootDomains));
            }
            if (definition is IBtsmtlVariableFlowNode reference)
                node.WithVariable(reference.OwnerId, reference.VariableId, reference.Writes);
            return node;
        }

        SimulationNodeEmission Describe(BtsmtlGraphDocumentNode source, object definition,
            BtsmtlNativeValueNodeDefinition native, GraphNodeFields fields)
        {
            if (native != null)
                return new SimulationNodeEmission(native.Code, integer0: native.Variant);
            if (BtsmtlGraphDomainNodes.TryDescribe(GraphOrchestrationNodeDeclaration.Of(definition.GetType()),
                    () => m_Describe(fields), out SimulationNodeEmission domain))
                return domain;
            if (definition is IBtsmtlHostInputFlowNode input)
            {
                CompileValueType type = CompileValueTypes.FromId(GraphNodeValueTypes.Of(input.ValueType));
                return new SimulationNodeEmission(OrchestrationOperationCode.HostInput,
                    hostInputs: new[] { new SemanticHostInputPort("m_Output", input.InputId, type.Kind,
                        type.IsEnum ? "Enum:" + type.EnumIdentity : type.Kind == SemanticValueKind.Number
                            ? nameof(OrchestrationValueKind.Scalar) : type.Kind.ToString()) });
            }
            if (definition is IBtsmtlVariableFlowNode variable)
                return new SimulationNodeEmission(variable.Writes ? OrchestrationOperationCode.BlackboardSet
                    : OrchestrationOperationCode.BlackboardGet, text0: variable.VariableId);
            var operation = (BtsmtlGraphOperationAttribute)Attribute.GetCustomAttribute(definition.GetType(),
                typeof(BtsmtlGraphOperationAttribute), false);
            if (operation == null)
                throw new InvalidDataException($"节点 '{source.Id}' 的类型 '{source.TypeName}' 没有编排操作声明。");
            return new SimulationNodeEmission(operation.Code,
                integer0: ((IBtsmtlGraphOperationSource)definition).OperationVariant);
        }

        static object PortDefault(BtsmtlGraphDocument document, BtsmtlGraphDocumentNode node, string portId,
            CompileValueType type, JToken value)
        {
            try
            {
                return BtsmtlGraphVariableDeclarationsJson.ReadDefault(type, value);
            }
            catch (InvalidDataException exception)
            {
                throw new InvalidDataException($"图 '{document.AuthoringId}' 节点 '{node.Id}' 输入 '{portId}'：{exception.Message}", exception);
            }
        }

        static CompileGraphParameter Parameter(GraphNodePort port) => new(port.Id, port.DisplayName,
            port.IsFlow ? null : CompileValueTypes.FromId(port.ValueTypeId), port.IsFlow);

        static void RequireInterface(BtsmtlGraphDocument document)
        {
            var identities = new HashSet<string>(StringComparer.Ordinal);
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (GraphNodePort port in document.Inputs.Concat(document.Outputs))
            {
                if (!identities.Add(port.Id))
                    throw new InvalidDataException($"子图 '{document.AuthoringId}' 的参数身份 '{port.Id}' 重复。");
                string name = (port.IsInput ? "input:" : "output:") + port.DisplayName;
                if (string.IsNullOrWhiteSpace(port.DisplayName) || !names.Add(name))
                    throw new InvalidDataException($"子图 '{document.AuthoringId}' 的参数名称必须非空且在同方向内唯一。");
            }
            if (document.Inputs.Count(port => port.IsFlow) != 1 || document.Outputs.Any(port => port.IsFlow))
                throw new InvalidDataException($"子图 '{document.AuthoringId}' 必须有唯一执行入口，完成时由调用返回。");
        }

        public static CompileNodeRole MacroNodeRole(string type) => type switch
        {
            nameof(BtsmtlMacroInputNode) => CompileNodeRole.MacroInput,
            nameof(BtsmtlMacroOutputNode) => CompileNodeRole.MacroOutput,
            nameof(BtsmtlMacroCallNode) => CompileNodeRole.MacroCall,
            _ => CompileNodeRole.Leaf
        };

        public static IReadOnlyList<GraphNodePort> MacroPorts(CompileNodeRole role, BtsmtlGraphDocument owner,
            BtsmtlGraphDocument callee = null) => role switch
        {
            CompileNodeRole.MacroCall => callee.Inputs.Concat(callee.Outputs).ToArray(),
            CompileNodeRole.MacroInput => Reverse(owner.Inputs),
            CompileNodeRole.MacroOutput => Reverse(owner.Outputs),
            _ => throw new ArgumentException("节点不是子图调用或子图锚点。", nameof(role))
        };

        static IReadOnlyList<GraphNodePort> Reverse(IReadOnlyList<GraphNodePort> ports) => ports.Select(port =>
            new GraphNodePort(port.IsInput ? GraphAuthoringPortDirection.Output : GraphAuthoringPortDirection.Input,
                port.IsFlow, port.Id, port.DisplayName, port.ValueTypeId, port.Order)).ToArray();

        public static string SourceType(BtsmtlGraphDocument document) => document.IsMacro
            ? "BTSMTL.Graphs.BtsmtlMacroGraph" : "BTSMTL.Graphs.BtsmtlGraphRoot";
    }
}
