using System;
using System.Collections.Generic;
using System.Linq;
using BTSMTL.Authoring.Blackboard;
using BTSMTL.Authoring.Graph;
using BTSMTL.Graphs;
using BTSMTL.Orchestration;
using ThirdPersonSimulation;

namespace BTSMTL.Compilation
{
    public static class BtsmtlGraphDocumentCompiler
    {
        static readonly InMemoryContentFactory s_InMemory = new();

        public static OrchestrationGraphContent<Float32OrchestrationValue> CompileFloat32InMemory(
            BtsmtlGraphDocument graph, string revision, string snapshotRevision, BtsmtlGraphDocumentViews views,
            Func<string, BtsmtlGraphVariableDeclarations> variableOwner)
        {
            GraphExecutionDependency variables = variableOwner(graph.VariableOwnerId).CompilationDependency;
            var domain = new BtsmtlOrchestrationCompilationDomain<Float32OrchestrationValue, Float32Scalar>(
                new ProgramStateSchema(), null, null, s_InMemory, _ => StableHash.Compute(revision, snapshotRevision, variables.Revision));
            var identity = new GraphCompilationIdentity(graph.AuthoringId, revision, s_InMemory.EncodingContract,
                GraphNodeSemanticContract.Identity, "Float32",
                typeof(BtsmtlGraphDocumentCompiler<,>).Assembly.ManifestModule.ModuleVersionId.ToString("D"),
                new[] { variables });
            var compiler = new BtsmtlGraphDocumentCompiler<Float32OrchestrationValue, Float32Scalar>(graph, views,
                variableOwner, new[] { PipelineBlackboardVariableScope.Graph }, identity.SourceRevision,
                new SimulationCompileReport(), domain);
            return compiler.Build<Float32Vector2, Float32Vector3, Float32Yaw, Float32Quaternion,
                Float32OrchestrationValueAccess, BtsmtlFloat32OrchestrationLowering>(identity, new(new()));
        }

        sealed class InMemoryContentFactory : IOrchestrationGraphContentFactory<Float32OrchestrationValue>
        {
            public string EncodingContract => "btsmtl.workbench.in-memory/1";
            public StableHash EncodingIdentity => StableHash.Compute(EncodingContract);

            public OrchestrationGraphContent<Float32OrchestrationValue> Create(GraphCompilationIdentity source,
                OrchestrationGraphStructure structure, OrchestrationGraphParameters<Float32OrchestrationValue> parameters,
                OrchestrationGraphSourceMap sources, OrchestrationGraphContent<Float32OrchestrationValue> previous)
            {
                StableHash revision = StableHash.Compute(source.GraphId, source.SourceRevision,
                    source.CompilationContract, source.NodeContract, source.NumericTarget, parameters.SourceIdentity.Value);
                var identity = new GraphExecutionIdentity(source, StableHash.Compute("structure", revision.Value),
                    parameters.SourceIdentity, StableHash.Compute("parameters", revision.Value),
                    StableHash.Compute("state", revision.Value), StableHash.Compute("source", revision.Value));
                return new(identity, structure, parameters, sources);
            }
        }
    }

    public sealed class BtsmtlGraphDocumentCompiler<TValue, TScalar>
        where TValue : unmanaged
        where TScalar : unmanaged, IComparable<TScalar>, IEquatable<TScalar>
    {
        readonly BtsmtlGraphDocument m_Root;
        readonly BtsmtlGraphDocumentViews m_Graphs;
        readonly CompileGraph m_RootGraph;
        readonly Func<string, BtsmtlGraphVariableDeclarations> m_Variables;
        readonly string m_Hash;
        readonly string m_Route;
        readonly BtsmtlGraphSemanticBuilder m_Builder;
        readonly BtsmtlGraphCompilation m_Canvas;
        readonly BtsmtlBlackboardCompilation m_Blackboard;
        readonly BtsmtlOrchestrationCompilationDomain<TValue, TScalar> m_Domain;

        public BtsmtlGraphDocumentCompiler(BtsmtlGraphDocument root, BtsmtlGraphDocumentViews graphs,
            Func<string, BtsmtlGraphVariableDeclarations> variables,
            IReadOnlyList<PipelineBlackboardVariableScope> scopes, string sourceRevision,
            SimulationCompileReport report, BtsmtlOrchestrationCompilationDomain<TValue, TScalar> domain)
        {
            m_Root = root;
            m_Graphs = graphs;
            m_Variables = variables;
            m_Hash = sourceRevision;
            m_Route = "graph:" + root.AuthoringId;
            m_Domain = domain;
            m_Builder = new BtsmtlGraphSemanticBuilder(report, domain.StateSchema);
            m_Canvas = new BtsmtlGraphCompilation(m_Builder);
            m_RootGraph = graphs.Read(root);
            RequireEntries(root, m_RootGraph);
            var sources = new Dictionary<string, BtsmtlBlackboardDeclarationSource>(StringComparer.Ordinal);
            CollectDeclarations(root, m_RootGraph, m_Route, sources, new Dictionary<string, string>(StringComparer.Ordinal));
            m_Blackboard = new BtsmtlBlackboardCompilation(sources, m_Builder, scopes,
                (declaration, source, fields) => fields.Add(m_Builder.ConstantField(source, "Public",
                    ((BtsmtlGraphVariableDeclaration)declaration.AuthoringDeclaration).IsPublic)));
        }

        public OrchestrationGraphContent<TValue>
            Build<TVector2, TVector3, TYaw, TQuaternion, TValues, TLowering>(
                GraphCompilationIdentity identity, TLowering lowering)
            where TVector2 : unmanaged
            where TVector3 : unmanaged
            where TYaw : unmanaged
            where TQuaternion : unmanaged
            where TValues : struct, IOrchestrationValueAccess<TValue, TScalar, TVector2, TVector3, TYaw, TQuaternion>
            where TLowering : struct, IBtsmtlOrchestrationNumericLowering<TScalar, TVector2, TVector3, TYaw, TQuaternion>
        {
            GraphExecutionDependency variables = identity.Dependencies.Single(dependency =>
                dependency.Kind == GraphExecutionDependencyKind.GraphVariables);
            if (variables.Identity != m_Root.VariableOwnerId || variables.Revision != m_Variables(m_Root.VariableOwnerId).Revision)
                throw new InvalidOperationException("图编译身份没有记录当前唯一变量来源及其修订。");
            using var invocation = m_Builder.PushGraphInvocation(m_Route, string.Empty);
            m_Blackboard.CompileDeclarations();
            BtsmtlGraphOperationBindings operations = EmitGraph(m_Root, m_RootGraph, m_Route, out _);
            IReadOnlyList<BtsmtlGraphEntryDeclaration> declarations = m_Root.Entries;
            OperationHandle owner = operations.Node(declarations[0].NodeId);
            SimulationSourceLocation source = GraphSource(m_Root, m_Route);
            var entries = new Dictionary<string, OrchestrationExecutionContract>(StringComparer.Ordinal);
            foreach (BtsmtlGraphEntryDeclaration entry in declarations)
            {
                OperationHandle operation = operations.Node(entry.NodeId);
                m_Builder.DeclareReference(entry.EntryId, OperationHandle.Invalid, ProgramReferenceKind.Operation,
                    operation.Value, m_Root.AuthoringId, source);
                m_Builder.DeclareGraphInvocation(owner, operation, source,
                    ProgramInvocationCallerKind.None, entry.EntryId, string.Empty, -1);
                entries.Add(entry.EntryId, entry.Contract);
            }
            m_Blackboard.DeclareScopes();
            if (!m_Builder.Report.IsValid)
                throw new InvalidOperationException($"图 '{m_Root.AuthoringId}' 编译失败：" + string.Join("；",
                    m_Builder.Report.Messages.Select(message => $"{message.Code} {message.SourceIdentity} {message.Message}")));
            return m_Builder.BuildOrchestration<TValue, TScalar, TVector2, TVector3, TYaw, TQuaternion, TValues, TLowering>(
                owner, identity, lowering, m_Domain, OrchestrationExecutionContract.Complete, entries);
        }

        BtsmtlGraphOperationBindings EmitGraph(BtsmtlGraphDocument document, CompileGraph graph, string route,
            out BtsmtlMacroCompilation compiled)
        {
            var operations = new BtsmtlGraphOperationBindings();
            BtsmtlGraphVariableDeclarations variables = m_Variables(document.VariableOwnerId);
            m_Blackboard.BeginGraph(variables.OwnerId, route,
                variables.BlackboardDeclarations.Select(value => value.VariableId).ToArray(), OperationHandle.Invalid);
            try
            {
                compiled = graph.IsMacro ? new BtsmtlMacroCompilation(m_Builder, null, document.AuthoringId,
                    route, m_Hash, graph, operations) : null;
                foreach (CompileNode node in graph.Nodes)
                    if (node.Role == CompileNodeRole.MacroCall)
                        EmitCall(node, document.AuthoringId, route, operations);
                    else if (node.Role != CompileNodeRole.MacroInput && node.Role != CompileNodeRole.MacroOutput)
                        EmitLeaf(node, document.AuthoringId, route, operations);
                foreach (CompileNode node in graph.Nodes)
                    for (int index = 0; index < node.OutEdges.Count; index++)
                    {
                        CompileEdge edge = node.OutEdges[index];
                        int port = edge.IsValue ? 0 : IndexOf(node.FlowOutputs, edge.SourcePortId);
                        m_Canvas.EmitEdge(document.AuthoringId, route + "/edge:" + edge.Id, m_Hash,
                            edge, operations, ProgramControlFlowKind.Child, port * (node.OutEdges.Count + 1) + index,
                            port, OrchestrationAbortPolicy.None, OperationHandle.Invalid);
                    }
                m_Canvas.PublishPortSources(document.AuthoringId, route, m_Hash, graph.Nodes, operations);
                return operations;
            }
            finally
            {
                m_Blackboard.EndGraph();
            }
        }

        void EmitLeaf(CompileNode node, string graphId, string route, BtsmtlGraphOperationBindings operations)
        {
            OperationHandle operation = m_Canvas.EmitLeaf(node, graphId, route, m_Hash, node.Describe());
            operations.AddNode(node, operation);
            SimulationSourceLocation source = BtsmtlGraphCompilation.Source(graphId, route, m_Hash, node);
            if (node.Role == CompileNodeRole.Variable)
            {
                m_Blackboard.Bind(operation, route, node.VariableOwnerId, node.VariableId, null, source, node.VariableWrites);
                if (node.VariableWrites)
                {
                    OperationHandle read = m_Builder.DeclareOperation(source, OrchestrationOperationCode.BlackboardGet,
                        Array.Empty<int>(), text0: node.VariableId, phase: "value");
                    m_Blackboard.Bind(read, route, node.VariableOwnerId, node.VariableId, null, source,
                        binding: BtsmtlGraphVariableReference.CompileIdentity(node.VariableOwnerId, node.VariableId) + "/value");
                    operations.AddValueInput(node, "Value", operation, "m_Value");
                    operations.AddValueOutput(node, "Value", read, "m_Output");
                }
                else
                    operations.AddValueOutput(node, "Value", operation, "m_Output");
                return;
            }
            foreach (CompileValuePort input in node.ValueInputs)
                operations.AddValueInput(node, input.Id, operation, input.CompiledId);
            foreach (CompileValuePort output in node.ValueOutputs)
                operations.AddValueOutput(node, output.Id, operation, output.CompiledId);
        }

        void EmitCall(CompileNode call, string callerGraphId, string callerRoute, BtsmtlGraphOperationBindings parent)
        {
            BtsmtlGraphDocument macro = m_Graphs.Document(call.Callee.Id);
            string route = $"{callerRoute}/call:{call.Id}";
            using (m_Builder.PushGraphInvocation(route, m_Builder.CurrentGraphInvocationPath))
            {
                EmitGraph(macro, call.Callee, route, out BtsmtlMacroCompilation compiled);
                m_Builder.DeclareGraphInvocation(compiled.Entry, compiled.Entry, GraphSource(macro, route),
                    ProgramInvocationCallerKind.Node, call.Id, string.Empty, -1);
                compiled.EmitCall(call, callerGraphId, route, m_Hash, parent);
            }
        }

        void CollectDeclarations(BtsmtlGraphDocument document, CompileGraph graph, string route,
            Dictionary<string, BtsmtlBlackboardDeclarationSource> sources, Dictionary<string, string> owners)
        {
            BtsmtlGraphVariableDeclarations variables = m_Variables(document.VariableOwnerId);
            if (owners.TryGetValue(variables.OwnerId, out string graphId))
            {
                if (graphId != document.AuthoringId)
                    throw new InvalidOperationException($"{route}: 图 '{document.AuthoringId}' 与 '{graphId}' 的变量 owner 身份重复。");
            }
            else
            {
                foreach (CompileNode node in graph.Nodes.Where(node => node.Role == CompileNodeRole.Variable))
                    if (node.VariableOwnerId != variables.OwnerId ||
                        variables.Variables.SingleOrDefault(variable => variable.VariableId == node.VariableId) is not { } declaration ||
                        !node.ValueOutputs.Single(port => port.Id == "Value").Type.SameType(declaration.ValueType))
                        throw new InvalidOperationException($"{route}/node:{node.Id}: 没有引用所属 owner 中同类型的变量声明。");
                if (document.IsMacro && variables.Variables.Any(variable => variable.IsPublic ||
                        variable.Declaration.Scope != PipelineBlackboardVariableScope.Graph ||
                        variable.Declaration.Lifetime != PipelineBlackboardVariableLifetime.GraphInstance))
                    throw new InvalidOperationException($"{route}: 子图变量必须为不发布的图作用域、图实例生命周期变量。");
                owners.Add(variables.OwnerId, document.AuthoringId);
                foreach (BtsmtlBlackboardDeclarationSource declaration in BtsmtlGraphVariableCompilation.Declarations(variables, route, m_Hash))
                    sources.Add(BtsmtlGraphVariableReference.CompileIdentity(variables.OwnerId,
                        declaration.Declaration.DeclarationId), declaration);
            }
            foreach (CompileNode call in graph.Nodes.Where(node => node.Role == CompileNodeRole.MacroCall))
                CollectDeclarations(m_Graphs.Document(call.Callee.Id), call.Callee, $"{route}/call:{call.Id}", sources, owners);
        }

        SimulationSourceLocation GraphSource(BtsmtlGraphDocument document, string route) =>
            new(BtsmtlGraphDocumentViews.SourceType(document), document.AuthoringId, string.Empty, string.Empty,
                string.Empty, string.Empty, route, contentHash: m_Hash);

        static int IndexOf(IReadOnlyList<string> ports, string port)
        {
            for (int index = 0; index < ports.Count; index++)
                if (ports[index] == port)
                    return index;
            return -1;
        }

        static void RequireEntries(BtsmtlGraphDocument root, CompileGraph graph)
        {
            var ids = new HashSet<string>(StringComparer.Ordinal);
            var nodes = new HashSet<string>(StringComparer.Ordinal);
            string[] roots = graph.Nodes.Where(node => node.NodeType != null &&
                    Attribute.GetCustomAttribute(node.NodeType, typeof(BtsmtlGraphOperationAttribute), false)
                        is BtsmtlGraphOperationAttribute operation && operation.Code == OrchestrationOperationCode.Root)
                .Select(node => node.Id).ToArray();
            foreach (BtsmtlGraphEntryDeclaration entry in root.Entries)
                if (string.IsNullOrWhiteSpace(entry.EntryId) || !ids.Add(entry.EntryId) || !nodes.Add(entry.NodeId) ||
                    !roots.Contains(entry.NodeId) || !Enum.IsDefined(typeof(OrchestrationExecutionContract), entry.Contract))
                    throw new InvalidOperationException($"图入口 '{entry.EntryId}' 没有唯一节点和有效的执行合同。");
            if (ids.Count == 0 || roots.Any(id => !nodes.Contains(id)))
                throw new InvalidOperationException("每个图入口节点必须由根声明唯一的执行入口。");
        }
    }
}
