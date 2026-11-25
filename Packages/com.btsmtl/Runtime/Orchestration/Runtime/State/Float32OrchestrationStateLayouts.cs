using ThirdPersonSimulation;

namespace BTSMTL.Orchestration
{
    public static partial class Float32OrchestrationStateLayouts
    {
        [ValueStateLayoutFactory]
        public static partial OrchestrationExecutionStateLayout<Float32OrchestrationValue> CreateExecution(
            StableHash contentIdentity, NumericProfileId numericProfile, TargetAbiVersion targetAbi,
            int blackboardMetadataCapacity, int framesCapacity, int operationStopsCapacity,
            int operationsCapacity, int rosterCapacity, int savedOutputsCapacity,
            int stateMachinesCapacity, int timelineHandlesCapacity, int valuesCapacity);

        [ValueStateLayoutFactory]
        public static partial OrchestrationCharacterBlackboardStateLayout<Float32OrchestrationValue> CreateBlackboard(
            StableHash contentIdentity, NumericProfileId numericProfile, TargetAbiVersion targetAbi,
            int metadataCapacity, int valuesCapacity);

        [ValueStateLayoutFactory]
        public static partial OrchestrationTimelineStateLayout<OrchestrationTimelinePlaybackState<OrchestrationTime>> CreateTimeline(
            StableHash contentIdentity, NumericProfileId numericProfile, TargetAbiVersion targetAbi,
            int playbacksCapacity, int sequencesCapacity, int treeExitBitsCapacity,
            int treeExitFirstCyclesCapacity, int treeExitRequestsCapacity);

        [ValueStateLayoutFactory]
        public static partial OrchestrationStateLayout<Float32OrchestrationValue, OrchestrationTimelinePlaybackState<OrchestrationTime>> CreateComposite(
            StableHash contentIdentity, NumericProfileId numericProfile, TargetAbiVersion targetAbi,
            OrchestrationCharacterBlackboardStateLayout<Float32OrchestrationValue> blackboard,
            OrchestrationExecutionStateLayout<Float32OrchestrationValue> execution,
            OrchestrationTimelineStateLayout<OrchestrationTimelinePlaybackState<OrchestrationTime>> timeline);
    }
}
