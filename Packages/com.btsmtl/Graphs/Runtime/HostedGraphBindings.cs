using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using BTSMTL.Orchestration;
using ThirdPersonSimulation;

namespace BTSMTL.Graphs
{
    sealed class HostedGraphBindings<TValue, TNumerics>
        where TValue : unmanaged
        where TNumerics : struct, IGraphNumerics<TValue>
    {
        static readonly ConditionalWeakTable<OrchestrationGraphContent<TValue>,
            Dictionary<string, PreparedProgram>> s_PreparedPrograms = new();

        internal sealed class PreparedProgram
        {
            internal readonly PreparedOrchestrationGraph<TValue, TNumerics> Graph;
            internal readonly OrchestrationProgram<TValue> Program;
            internal readonly OrchestrationPreparedStateLayout<TValue> StateLayout;
            internal readonly OrchestrationStateRegion<TValue> StateValues;
            internal readonly OrchestrationExecutionScratchLayout ScratchLayout;
            internal readonly int[] RequiredExtensions;
            internal readonly int SourceIdentityId;
            internal readonly int InputCapacity;
            internal readonly HostedGraphResultSharing<TValue> SharedResults;

            internal PreparedProgram(OrchestrationGraphContent<TValue> content, string contractId)
            {
                FrozenOrchestrationIdentities identities = FrozenOrchestrationIdentities.Prepare(
                    new[] { content.Identities, OrchestrationIdentityPublication.Create(new[] { contractId }) },
                    Array.Empty<string>());
                Graph = PreparedOrchestrationGraph<TValue, TNumerics>.Prepare(content, identities, 0,
                    ReadOnlySpan<OrchestrationDefaultValue<TValue>>.Empty, content.Structure.Program.ExecutionStorage);
                Program = new OrchestrationProgram<TValue>(Graph.Program, Graph.Parameters, bindHostInputs: true);
                SourceIdentityId = identities.Table.Bind(contractId);

                var programs = new[] { Program };
                var storages = new[] { OrchestrationGraphPreparation<TValue, TNumerics>.PrepareProgramStorage(
                    SourceIdentityId, Program.Content) };
                var admissions = new[] { new OrchestrationRootAdmission(
                    new[] { new OrchestrationRootAlternative(0, Program.RootOperationIndex) }, 1) };
                OrchestrationExecutionCapacity capacity = OrchestrationExecutionFrames<TValue>.PrepareCapacity(
                    programs, storages, admissions, ReadOnlySpan<OrchestrationTimelineCallCapacity>.Empty);
                OrchestrationExecutionTickCapacity tickCapacity = OrchestrationExecutionTickCapacity.Prepare<TValue>(
                    programs, new[] { content.Structure.Extensions }, new[] { new OrchestrationProgramTickBudget(1, 1) },
                    capacity, ReadOnlySpan<OrchestrationTimelineTickContentCapacity>.Empty);
                OrchestrationExecutionStateCapacity stateCapacity = capacity.State;
                OrchestrationExecutionStateLayout<TValue> layout = default(TNumerics).CreateStateLayout(
                    stateCapacity.BindIdentity(content.Identity.ExecutionIdentity),
                    content.Structure.NumericProfile.Id, content.Structure.NumericProfile.AbiVersion,
                    stateCapacity.ValueCount, stateCapacity.FrameCount, stateCapacity.OperationCount,
                    stateCapacity.OperationStopCount, stateCapacity.StateMachineCount, stateCapacity.TimelineHandleCount,
                    1, stateCapacity.SavedOutputCount, stateCapacity.ValueCount);
                StateLayout = new OrchestrationPreparedStateLayout<TValue>(layout.Layout, layout.StateSegments,
                    in stateCapacity, storages, ReadOnlyMemory<OrchestrationValueSlotType>.Empty,
                    new OrchestrationStateRegion<byte>(layout.Layout.SizeBytes, 0), default);
                StateValues = layout.Values;
                ScratchLayout = OrchestrationExecutionScratchLayout.Prepare(
                    Program.View, in stateCapacity, 0, tickCapacity.Programs.Span[0].CursorOutputs);
                RequiredExtensions = OrchestrationExtensionRequirements.Collect(Program, content.Structure.Extensions.Length);
                foreach (ref readonly var input in Graph.HostInputs.Span)
                    InputCapacity = Math.Max(InputCapacity, input.InputSlot + 1);
                if (RequiredExtensions.Length == 0 && typeof(TNumerics) == typeof(Float32GraphNumerics))
                    SharedResults = HostedGraphResultSharing<TValue>.Prepare(Program, StateLayout, in layout,
                        Graph.HostInputs.Span, identities.Table, InputCapacity);
            }
        }

        internal readonly OrchestrationGraphContent<TValue> Content;
        internal readonly PreparedProgram Execution;
        internal readonly PreparedOrchestrationGraph<TValue, TNumerics> Prepared;
        internal readonly OrchestrationProgram<TValue> Program;
        internal readonly GraphVariableContract Variables;
        internal readonly Type[] StateTypes;
        internal readonly int[] PublishedSlots;
        internal readonly string[] OperationNodes;
        internal readonly OrchestrationExecutionEntry Start;
        internal readonly OrchestrationExecutionEntry Update;
        readonly InputBinding[] m_Inputs;
        readonly (int Source, int Destination)[] m_InputCopies;
        internal readonly int InputCapacity;
        internal readonly int SourceIdentityId;

        internal readonly struct InputBinding
        {
            internal InputBinding(int hostSlot, int inputSlot, int enumTypeContentId,
                GraphHostInputDescriptor descriptor)
            {
                HostSlot = hostSlot;
                InputSlot = inputSlot;
                EnumTypeContentId = enumTypeContentId;
                ValueKind = descriptor.ValueKind;
                ValueType = descriptor.ValueType;
                InputId = descriptor.InputId;
            }

            internal int HostSlot { get; }
            internal int InputSlot { get; }
            internal int EnumTypeContentId { get; }
            internal GraphHostValueKind ValueKind { get; }
            internal Type ValueType { get; }
            internal string InputId { get; }
        }

        internal HostedGraphBindings(GraphHostContract contract,
            OrchestrationGraphContent<TValue> content)
        {
            Content = content;
            var programs = s_PreparedPrograms.GetValue(content, _ => new(StringComparer.Ordinal));
            PreparedProgram preparedProgram;
            lock (programs)
            {
                if (!programs.TryGetValue(contract.ContractId, out preparedProgram))
                {
                    preparedProgram = new PreparedProgram(content, contract.ContractId);
                    programs.Add(contract.ContractId, preparedProgram);
                }
            }
            Execution = preparedProgram;
            Prepared = preparedProgram.Graph;
            Program = preparedProgram.Program;
            SourceIdentityId = preparedProgram.SourceIdentityId;
            FrozenOrchestrationIdentities frozen = Prepared.Identities;
            StateTypes = new Type[Program.ValueSlotCount];
            for (int i = 0; i < StateTypes.Length; i++)
                StateTypes[i] = default(TNumerics).ValueType(Program.DefaultValue(i), frozen.Table);
            var descriptors = new List<GraphVariableDescriptor>();
            var slots = new Dictionary<string, int>(StringComparer.Ordinal);
            GraphExecutionDependency variableSource = Content.Identity.Source.Dependencies.Single(dependency =>
                dependency.Kind == GraphExecutionDependencyKind.GraphVariables);
            string variableOwnerId = variableSource.Identity;
            int graphIdentity = frozen.Table.Bind(variableOwnerId);
            foreach (ref readonly OrchestrationGraphVariable variable in Prepared.Variables.Span)
            {
                if (variable.GraphIdentityId != graphIdentity)
                    continue;
                string declaration = frozen.Table.Resolve(variable.DeclarationIdentityId);
                Type type = StateTypes[variable.ValueSlot];
                TValue value = Program.DefaultValue(variable.ValueSlot);
                string identity = default(TNumerics).Kind(in value) == OrchestrationValueKind.Identity
                    ? frozen.Resolve(default(TNumerics).Identity(in value)) : default;
                descriptors.Add(new GraphVariableDescriptor(
                    new BtsmtlGraphVariableReference(variableOwnerId, declaration),
                    frozen.Table.Resolve(variable.KeyIdentityId), type,
                    default(TNumerics).FromState(in value, type, identity), variable.IsPublic));
                slots.Add(declaration, variable.ValueSlot);
            }
            Variables = new GraphVariableContract(variableOwnerId, variableSource.Revision, descriptors);
            PublishedSlots = new int[Variables.PublishedDescriptors.Count];
            if (PublishedSlots.Length != contract.Outputs.Count)
                throw new InvalidOperationException("事件图已编译变量与宿主发布合同数量不同。");
            for (int i = 0; i < PublishedSlots.Length; i++)
            {
                GraphVariableDescriptor variable = Variables.PublishedDescriptors[i];
                if (!contract.TryGetOutput(variable.Reference.VariableId, out GraphHostOutputDescriptor output) ||
                    output.ValueType != variable.ValueType)
                    throw new InvalidOperationException($"事件图变量 '{variable.Reference.VariableId}' 与宿主发布合同不匹配。");
                PublishedSlots[i] = slots[variable.Reference.VariableId];
            }

            var inputs = new List<InputBinding>(Prepared.HostInputs.Length);
            var copies = new List<(int Source, int Destination)>();
            var inputSlotsByHost = new int[contract.Inputs.Count];
            Array.Fill(inputSlotsByHost, -1);
            foreach (ref readonly OrchestrationGraphHostInput input in Prepared.HostInputs.Span)
            {
                string id = frozen.Table.Resolve(input.InputIdentityId);
                int hostSlot = BindInput(id, frozen.Table.Resolve(input.ValueTypeIdentityId));
                GraphHostInputDescriptor descriptor = contract.Inputs[hostSlot];
                int source = inputSlotsByHost[hostSlot];
                if (source >= 0)
                    copies.Add((source, input.InputSlot));
                else
                {
                    Type type = descriptor.ValueType;
                    inputs.Add(new InputBinding(hostSlot, input.InputSlot,
                        type.IsEnum ? frozen.Table.Bind(type.AssemblyQualifiedName) : 0, descriptor));
                    if (descriptor.ValueKind != GraphHostValueKind.Text)
                        inputSlotsByHost[hostSlot] = input.InputSlot;
                }
            }
            m_Inputs = inputs.ToArray();
            m_InputCopies = copies.ToArray();
            InputCapacity = preparedProgram.InputCapacity;
            OperationNodes = new string[Program.OperationCount];
            foreach (OrchestrationGraphSource map in Prepared.Sources.Span)
                if (map.Source.TargetKind == OrchestrationGraphSourceTargetKind.Operation)
                    OperationNodes[map.Source.TargetIndex] = map.Source.NodeId;
            Start = FindEntry("event:start");
            Update = FindEntry("event:update");

            int BindInput(string id, string typeIdentity)
            {
                for (int i = 0; i < contract.Inputs.Count; i++)
                {
                    GraphHostInputDescriptor input = contract.Inputs[i];
                    if (input.InputId != id)
                        continue;
                    if (GraphCompiledValues.TypeIdentity(input.ValueType) != typeIdentity)
                        throw new InvalidOperationException($"事件图输入 '{id}' 与宿主类型不匹配。");
                    return i;
                }
                throw new InvalidOperationException($"事件图输入 '{id}' 未由宿主声明。");
            }
        }

        internal TValue ToState(in GraphHostValue value, int enumTypeContentId,
            GraphTextStorage texts)
        {
            OrchestrationIdentityValue identity = default;
            if (value.Kind == GraphHostValueKind.Text)
            {
                identity = texts.Capture(value.TextValue);
            }
            return default(TNumerics).ToState(in value, enumTypeContentId, in identity);
        }

        internal void PrepareInputs(IGraphHostContext host, Span<TValue> destination,
            GraphTextStorage texts
#if UNITY_EDITOR
            , OrchestrationWorkloadObservation workload
#endif
        )
        {
            foreach (ref readonly InputBinding input in m_Inputs.AsSpan())
            {
#if UNITY_EDITOR
                workload?.Count(-1, OrchestrationWorkloadCounter.HostInputBindingReads);
#endif
                GraphHostValue value = host.ReadInput(input.HostSlot);
                if (value.Kind != input.ValueKind ||
                    input.ValueKind == GraphHostValueKind.Enum && value.EnumType != input.ValueType)
                    throw new InvalidOperationException($"事件图输入 '{input.InputId}' 与宿主声明类型不同。");
                destination[input.InputSlot] = ToState(in value, input.EnumTypeContentId, texts);
#if UNITY_EDITOR
                workload?.Count(-1, OrchestrationWorkloadCounter.HostInputBindingWrites);
#endif
            }
            foreach (ref readonly var copy in m_InputCopies.AsSpan())
            {
                destination[copy.Destination] = destination[copy.Source];
#if UNITY_EDITOR
                workload?.Count(-1, OrchestrationWorkloadCounter.HostInputBindingWrites);
#endif
            }
        }

        internal GraphHostValue FromState(in TValue value, Type enumType,
            GraphTextStorage texts)
        {
            string identity = default(TNumerics).Kind(in value) == OrchestrationValueKind.Identity
                ? texts.Resolve(default(TNumerics).Identity(in value)) : default;
            return default(TNumerics).FromState(in value, enumType, identity);
        }

        OrchestrationExecutionEntry FindEntry(string identity)
        {
            foreach (ref readonly OrchestrationGraphEntry entry in Prepared.Entries.Span)
                if (Prepared.Identities.Table.Resolve(entry.EntryIdentityId) == identity)
                    return entry.Execution;
            return new OrchestrationExecutionEntry(-1, OrchestrationExecutionContract.Complete);
        }
    }
}
