using System;
using System.Runtime.InteropServices;
using BTSMTL.Orchestration;
using ThirdPersonSimulation;

namespace BTSMTL.Graphs
{
    sealed class HostedGraphResultSharing<TValue> where TValue : unmanaged
    {
        static volatile float s_One = 1f;
        static volatile float s_HalfUlp = 5.960464477539063e-8f;
        static volatile float s_OneAndAHalfUlp = 1.7881393432617188e-7f;
        static volatile float s_SmallestNormal = 1.1754943508222875e-38f;
        static volatile float s_SmallestSubnormal = 1.401298464324817e-45f;

        sealed class Entry
        {
            internal readonly byte[] Inputs;
            internal readonly byte[] Before;
            internal readonly byte[] After;
            internal ulong Tick;
            internal ulong PreviousTick;
            internal ulong Generation;
            internal ulong InputHash;
            internal uint NumericMode;
            internal int LastOperation;
            internal bool Assigned;

            internal Entry(int inputBytes, int stateBytes)
            {
                Inputs = new byte[inputBytes];
                Before = new byte[stateBytes];
                After = new byte[stateBytes];
            }
        }

        readonly Entry[] m_Entries;
        readonly int m_InputOffset;
        readonly int m_ValueOffset;
        readonly int m_RevisionOffset;
        readonly int m_Stride = OrchestrationStateRegion<TValue>.ElementSizeBytes;

        HostedGraphResultSharing(int inputIndex, int inputCount, int valueIndex,
            in OrchestrationExecutionStateLayout<TValue> layout)
        {
            m_InputOffset = inputIndex * m_Stride;
            m_ValueOffset = layout.Values.OffsetBytes + valueIndex * m_Stride;
            m_RevisionOffset = layout.BlackboardMetadata.OffsetBytes +
                valueIndex * OrchestrationStateRegion<OrchestrationBlackboardMetadata>.ElementSizeBytes;
            m_Entries = new Entry[16];
            for (int i = 0; i < m_Entries.Length; i++)
                m_Entries[i] = new Entry(inputCount * m_Stride, layout.Layout.SizeBytes);
        }

        internal static HostedGraphResultSharing<TValue> Prepare(OrchestrationProgram<TValue> program,
            OrchestrationPreparedStateLayout<TValue> preparedLayout, in OrchestrationExecutionStateLayout<TValue> layout,
            ReadOnlySpan<OrchestrationGraphHostInput> hostInputs, OrchestrationIdentityTable identities, int inputCount)
        {
            var view = program.View;
            if (preparedLayout.FrameCapacity != 1 || !IsLocalSynchronous(view.Operations))
                return null;
            ReadOnlySpan<OrchestrationValueInputBinding> bindings = program.Content.ValueInputs.Span;
            for (int i = 0; i < view.OperationCount; i++)
            {
                if (view.Operation(i).Code != OrchestrationOperationCode.BlackboardSet)
                    continue;
                var write = view.Payload<OrchestrationBlackboardSetPayload>(i);
                ref readonly OrchestrationBlackboardSlot slot = ref view.Blackboard(write.Slot);
                if (write.Assignment != OrchestrationAssignmentOpcode.Set || slot.ScopeKind != OrchestrationScopeKind.Graph ||
                    slot.Lifetime != OrchestrationBlackboardLifetime.GraphInstance || slot.OwnerOperationIndex >= 0 ||
                    slot.ValueKind != OrchestrationValueKind.Vector3)
                    continue;
                ReadOnlySpan<OrchestrationValueInputBinding> inputs = view.Inputs(i);
                if (inputs.Length != 1 || inputs[0].Source != OrchestrationValueInputSource.Operation ||
                    inputs[0].ValueKind != OrchestrationValueKind.Vector3)
                    continue;
                int source = inputs[0].SourceIndex;
                ref readonly OrchestrationValueOperation read = ref view.ValueOperation(source, inputs[0].SourceOutputPortIndex);
                if (read.Code == OrchestrationValueOpcode.HostInput &&
                    IsVectorInput(hostInputs, identities, read.Argument) &&
                    IsIndependentAssignment(view, bindings, i, write.Slot, source, read.Argument))
                    return new HostedGraphResultSharing<TValue>(read.Argument, inputCount,
                        view.ExecutionStorage.Values[write.Slot].ValueIndex, in layout);
            }
            return null;
        }

        static bool IsVectorInput(ReadOnlySpan<OrchestrationGraphHostInput> inputs, OrchestrationIdentityTable identities,
            int slot)
        {
            foreach (ref readonly var input in inputs)
                if (input.InputSlot == slot)
                    return identities.Resolve(input.ValueTypeIdentityId) == nameof(OrchestrationValueKind.Vector3);
            return false;
        }

        static bool IsLocalSynchronous(ReadOnlySpan<OrchestrationOperation> operations)
        {
            foreach (ref readonly var operation in operations)
                switch (operation.Code)
                {
                    case OrchestrationOperationCode.Root:
                    case OrchestrationOperationCode.Sequence:
                    case OrchestrationOperationCode.Succeed:
                    case OrchestrationOperationCode.SubGraph:
                    case OrchestrationOperationCode.Branch:
                    case OrchestrationOperationCode.BlackboardGet:
                    case OrchestrationOperationCode.BlackboardSet:
                    case OrchestrationOperationCode.Compare:
                    case OrchestrationOperationCode.And:
                    case OrchestrationOperationCode.Or:
                    case OrchestrationOperationCode.Not:
                    case OrchestrationOperationCode.Constant:
                    case OrchestrationOperationCode.Calculate:
                    case OrchestrationOperationCode.SelectValue:
                    case OrchestrationOperationCode.HostInput:
                    case OrchestrationOperationCode.IdentityValue:
                        break;
                    default:
                        return false;
                }
            return true;
        }

        static bool IsIndependentAssignment(OrchestrationProgramView<TValue> program,
            ReadOnlySpan<OrchestrationValueInputBinding> bindings, int assignment, int slot, int source, int inputIndex)
        {
            int sourceUsers = 0;
            foreach (ref readonly var binding in bindings)
            {
                if (binding.Source == OrchestrationValueInputSource.Blackboard && binding.SourceIndex == slot)
                    return false;
                if (binding.Source != OrchestrationValueInputSource.Operation)
                    continue;
                if (binding.SourceIndex == source)
                {
                    sourceUsers++;
                    continue;
                }
                if (ReadsRoleValue(in program.ValueOperation(binding.SourceIndex, binding.SourceOutputPortIndex)))
                    return false;
            }
            if (sourceUsers != 1)
                return false;
            foreach (ref readonly var edge in program.Edges)
            {
                OrchestrationOperationCode target = program.Operation(edge.TargetOperationIndex).Code;
                if (target == OrchestrationOperationCode.BlackboardGet || target == OrchestrationOperationCode.HostInput)
                {
                    ref readonly var value = ref program.ValueOperation(edge.TargetOperationIndex);
                    if (ReadsRoleValue(in value))
                        return false;
                }
                if (edge.HasCondition)
                {
                    ref readonly var condition = ref program.ValueOperation(edge.ConditionOperationIndex);
                    if (ReadsRoleValue(in condition))
                        return false;
                }
            }
            for (int i = 0; i < program.OperationCount; i++)
                if (i != assignment && program.Operation(i).Code == OrchestrationOperationCode.BlackboardSet &&
                    program.Payload<OrchestrationBlackboardSetPayload>(i).Slot == slot)
                    return false;
            return true;

            bool ReadsRoleValue(in OrchestrationValueOperation value) =>
                (value.Code == OrchestrationValueOpcode.BlackboardGet && value.Argument == slot) ||
                (value.Code == OrchestrationValueOpcode.HostInput && value.Argument == inputIndex);
        }

        internal static uint ReadNumericMode()
        {
            float one = s_One;
            float halfUlp = s_HalfUlp;
            uint roundsUp = (uint)BitConverter.SingleToInt32Bits(one + halfUlp) & 1;
            uint roundsDown = (uint)BitConverter.SingleToInt32Bits(-one - halfUlp) & 1;
            uint roundsNearest = (uint)BitConverter.SingleToInt32Bits(one + s_OneAndAHalfUlp) & 2;
            uint keepsSubnormalResult = (uint)BitConverter.SingleToInt32Bits(s_SmallestNormal * 0.5f) >> 22;
            uint keepsSubnormalInput = (uint)BitConverter.SingleToInt32Bits(s_SmallestSubnormal * 16777216f) >> 24;
            return roundsUp | (roundsDown << 1) | (roundsNearest << 1) |
                (keepsSubnormalResult << 3) | (keepsSubnormalInput << 4);
        }

        internal ulong InputHash(ReadOnlySpan<TValue> inputs)
        {
            ReadOnlySpan<byte> bytes = MemoryMarshal.AsBytes(inputs);
            ulong hash = 14695981039346656037UL;
            foreach (ulong value in MemoryMarshal.Cast<byte, ulong>(bytes[..m_InputOffset]))
                hash = unchecked((hash ^ value) * 1099511628211UL);
            foreach (ulong value in MemoryMarshal.Cast<byte, ulong>(bytes[(m_InputOffset + m_Stride)..]))
                hash = unchecked((hash ^ value) * 1099511628211UL);
            return hash ^ (hash >> 33);
        }

        internal bool TryReuse(ulong hash, uint mode, ulong tick, ulong previousTick, ulong generation, ReadOnlySpan<TValue> inputs,
            ReadOnlySpan<byte> previous, Span<byte> candidate, out int lastOperation)
        {
            Entry entry = m_Entries[(int)(hash & (uint)(m_Entries.Length - 1))];
            ReadOnlySpan<byte> bytes = MemoryMarshal.AsBytes(inputs);
            lock (entry)
            {
                if (entry.Tick == tick && entry.PreviousTick == previousTick && entry.Generation == generation &&
                    entry.InputHash == hash && entry.NumericMode == mode && EqualsExcept(entry.Inputs, bytes, m_InputOffset) &&
                    EqualsExcept(entry.Before, previous, m_ValueOffset))
                {
                    entry.After.AsSpan().CopyTo(candidate);
                    ReadOnlySpan<byte> value = entry.Assigned
                        ? bytes.Slice(m_InputOffset, m_Stride) : previous.Slice(m_ValueOffset, m_Stride);
                    value.CopyTo(candidate.Slice(m_ValueOffset, m_Stride));
                    lastOperation = entry.LastOperation;
                    return true;
                }
            }
            lastOperation = -1;
            return false;
        }

        internal void Store(ulong hash, uint mode, ulong tick, ulong previousTick, ulong generation, ReadOnlySpan<TValue> inputs,
            ReadOnlySpan<byte> previous, ReadOnlySpan<byte> candidate, int lastOperation)
        {
            Entry entry = m_Entries[(int)(hash & (uint)(m_Entries.Length - 1))];
            lock (entry)
            {
                MemoryMarshal.AsBytes(inputs).CopyTo(entry.Inputs);
                previous.CopyTo(entry.Before);
                candidate.CopyTo(entry.After);
                entry.Assigned = ReadRevision(previous) != ReadRevision(candidate);
                entry.LastOperation = lastOperation;
                entry.Tick = tick;
                entry.PreviousTick = previousTick;
                entry.Generation = generation;
                entry.InputHash = hash;
                entry.NumericMode = mode;
            }
        }

        ulong ReadRevision(ReadOnlySpan<byte> bank) =>
            MemoryMarshal.Read<OrchestrationBlackboardMetadata>(bank[m_RevisionOffset..]).Revision;

        bool EqualsExcept(ReadOnlySpan<byte> left, ReadOnlySpan<byte> right, int offset) =>
            left[(offset + m_Stride)..].SequenceEqual(right[(offset + m_Stride)..]) &&
            left[..offset].SequenceEqual(right[..offset]);
    }
}
