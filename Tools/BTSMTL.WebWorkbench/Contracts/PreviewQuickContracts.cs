using System.Text.Json;
using System.Text.Json.Serialization;
using BTSMTL.Authoring.Graph;

namespace BTSMTL.WebWorkbench;

public static class PreviewQuickProtocol
{
    public const string Identity = "btsmtl.native-timeline-preview/4";
}

[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(PreviewQuickGraphEntry), "graph")]
[JsonDerivedType(typeof(PreviewQuickTimelineEntry), "timeline")]
[JsonDerivedType(typeof(PreviewQuickGraphEntrypoint), "graphEntry")]
public abstract record PreviewQuickEntry;
public sealed record PreviewQuickGraphEntry([property: JsonRequired] string GraphId, int Machine = 0) : PreviewQuickEntry;
public sealed record PreviewQuickTimelineEntry([property: JsonRequired] string TimelineId) : PreviewQuickEntry;
public sealed record PreviewQuickGraphEntrypoint([property: JsonRequired] string GraphId,
    [property: JsonRequired] string EntryId) : PreviewQuickEntry;
public sealed record PreviewQuickAuthoringTarget([property: JsonRequired] string DocumentPath,
    [property: JsonRequired] string SavedRevision, [property: JsonRequired] PreviewQuickEntry Entry);

[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(PreviewQuickNativeRoot), "nativeDocument")]
[JsonDerivedType(typeof(PreviewQuickWebRoot), "webEditingView")]
[JsonDerivedType(typeof(PreviewQuickDocumentRoot), "authoringDocument")]
public abstract record PreviewQuickRoot([property: JsonRequired] PreviewQuickAuthoringTarget Authoring);
public sealed record PreviewQuickNativeRoot(PreviewQuickAuthoringTarget Authoring) : PreviewQuickRoot(Authoring);
public sealed record PreviewQuickWebRoot(PreviewQuickAuthoringTarget Authoring,
    [property: JsonRequired] AuthoringDocumentEditingView EditingView) : PreviewQuickRoot(Authoring);
public sealed record PreviewQuickDocumentRoot(PreviewQuickAuthoringTarget Authoring) : PreviewQuickRoot(Authoring);

public sealed record PreviewQuickTarget([property: JsonRequired] string? ScenePath, PreviewQuickRoot? Root = null,
    PreviewSourceFile? ScenePublication = null);
public sealed record PreviewQuickInputPoint(string InputId, double Time, JsonElement Value);
public sealed record PreviewQuickConditionPoint(string Key, double Time, bool Satisfied, bool RestoreDefault, string? Element = null);

[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(PreviewQuickDocumentInput), "documentInput")]
[JsonDerivedType(typeof(PreviewQuickRootInputs), "rootDefaults")]
public abstract record PreviewQuickInputSource;
public sealed record PreviewQuickDocumentInput([property: JsonRequired] string DocumentPath,
    [property: JsonRequired] string SavedRevision, [property: JsonRequired] string InputId,
    [property: JsonRequired] string SchemeId) : PreviewQuickInputSource;
public sealed record PreviewQuickRootInputs : PreviewQuickInputSource;
// SourceRevision 与 Input.Revision 为 null 表示跟随当前内容：宿主只捕获一次，按本次捕获的来源与方案推导，
// 并在作业状态里交回实际修订和当前文档的来源描述；入口目录由 describe 读取。非 null 时须与本次捕获一致。
public sealed record PreviewQuickInput([property: JsonRequired] PreviewQuickInputSource Source,
    string? Revision, PreviewQuickInputPoint[]? Points = null,
    PreviewQuickConditionPoint[]? Conditions = null);
public sealed record PreviewQuickRequest([property: JsonRequired] string Mode,
    [property: JsonRequired] PreviewQuickTarget Target, string? SourceRevision,
    [property: JsonRequired] PreviewQuickInput Input, [property: JsonRequired] string OutputDirectory,
    double? RangeEndSeconds = null, int TimeoutSeconds = 180, double InitialSeconds = 0);
public sealed record PreviewQuickSeekRequest([property: JsonRequired] string RequestId,
    [property: JsonRequired] string SourceRevision, [property: JsonRequired] string InputRevision,
    [property: JsonRequired] double Seconds);
// 拖技能 Timeline 片段时的时间候选：列出的片段相对已保存文档的新起止（及 ClipIn），定点原始值；
// 每次都是完整候选，不累加。Host 在内存里换算路线交播放器，先出 Seconds 这一刻的画面。
public sealed record PreviewQuickClipTime([property: JsonRequired] string ClipId,
    [property: JsonRequired] long StartRaw, [property: JsonRequired] long EndRaw, long? ClipInRaw = null);
public sealed record PreviewQuickRetimeRequest([property: JsonRequired] string RequestId,
    [property: JsonRequired] string SourceRevision, [property: JsonRequired] string InputRevision,
    [property: JsonRequired] string TimelineId, [property: JsonRequired] PreviewQuickClipTime[] Clips,
    [property: JsonRequired] double Seconds);

public sealed record PreviewQuickReply<T>(bool Success, bool Pending, string? Code, string? Message, T? Data, string RawJson);
public sealed record PreviewQuickDocument(string Kind, string DocumentPath, string Identity, string Revision,
    string SavedRevision, bool HasUnsavedChanges);
public sealed record PreviewQuickSource(string Kind, PreviewQuickAuthoringTarget Authoring, string Revision,
    string? SceneRevision, PreviewQuickDocument[] Documents);
public sealed record PreviewQuickEntryChoice(PreviewQuickEntry Entry, string DisplayName, bool IsDefault);
public sealed record PreviewQuickDocumentChoice(string Kind, string DocumentPath, string Identity,
    string DisplayName, string SavedRevision, PreviewQuickEntryChoice[] Entries);
public sealed record PreviewQuickScene(PreviewSourceFile Publication, string ScenePath, string SceneGuid, string SceneRevision);
public sealed record PreviewQuickMachine(PreviewQuickAuthoringTarget Authoring, int Operation,
    string? EntryTimeline, string? EntryTimelineId);
public sealed record PreviewQuickScheme(PreviewQuickInputSource Source, string Name, string Revision, string? TimelineId);
public sealed record PreviewQuickInputDeclaration(string InputId, string Kind, string? Type);
public sealed record PreviewQuickInputRequest(string InputId, double BufferSeconds);
public sealed record PreviewQuickRootDescription(PreviewQuickAuthoringTarget Authoring, string Label,
    PreviewQuickMachine[] Machines, PreviewQuickScheme[] InputSchemes, PreviewQuickInputSource? CurrentInputScheme,
    PreviewQuickInputSource? DefaultInput, string? SceneApplyUnavailableReason, PreviewQuickCondition[] Conditions);
public sealed record PreviewQuickDescription(string? ScenePath, string CarrierPath, string CarrierIdentity,
    string ActorId, string ActorScope, int TickRate, PreviewQuickDocumentChoice[] Documents, PreviewQuickInputDeclaration[] Inputs,
    PreviewQuickInputRequest[] ActionRequests, PreviewQuickRootDescription? Root, PreviewQuickSource? Source, string Note);

public sealed record PreviewQuickLocation(string DocumentPath, string GraphId, string NodeId, string EdgeId, string DisplayPath);
public sealed record PreviewQuickSegment(int Instance, string? Timeline, string? TimelineId, string? DocumentPath, string State,
    PreviewQuickLocation? StateSource, double Start, double End, double LocalStart, double LocalEnd,
    int Playback, int Cycle, int Occurrence, bool PlaybackCompleted, int CallerPlayback, string CallerClipId)
{
    public PreviewQuickConditionDependency[] ConditionDependencies { get; init; } = [];
}
public sealed record PreviewQuickConditionDependency(string Key, string Label, bool Written);
public sealed record PreviewQuickCondition(string Key, string Label, string Source, int OperationIndex, bool Undeterminable,
    bool DefaultSatisfied, string? Group);
public sealed record PreviewQuickMissingCondition(string Key, string Label);
public sealed record PreviewQuickSuggestion(string FromState, string ToState, string Transition,
    PreviewQuickLocation? FromSource, PreviewQuickLocation? ToSource, PreviewQuickLocation TransitionSource,
    double Start, double End, PreviewQuickMissingCondition[] Missing, string Branch);
public sealed record PreviewQuickClock(string Unit, double Origin, string Owner, int TickRate);
public sealed record PreviewQuickPlan(string Root, string SourceType, PreviewQuickClock Clock,
    PreviewQuickInputSource Input, string InputSchemeRevision, string InputRevision, PreviewQuickConditionPoint[] ConditionsUsed,
    string[] Assumptions, double Duration, string? StopReason, string? StopDetail, string Status,
    PreviewRouteInstance[] Instances, PreviewQuickSegment[] Segments, PreviewQuickCondition[] Conditions, PreviewQuickSuggestion[] Suggestions,
    PreviewQuickInputDeclaration[] DeclaredInputs, PreviewQuickInputPoint[] InputsUsed, string InputSource)
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public PreviewQuickGraphExecution? GraphExecution { get; init; }
}

[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(PreviewQuickGraphCompleted), "completed")]
[JsonDerivedType(typeof(PreviewQuickGraphInProgress), "inProgress")]
[JsonDerivedType(typeof(PreviewQuickGraphFailed), "failed")]
public abstract record PreviewQuickGraphExecution;
public sealed record PreviewQuickGraphCompleted(PreviewQuickGraphValueSeries[] Series) : PreviewQuickGraphExecution;
public sealed record PreviewQuickGraphInProgress(PreviewQuickGraphValueSeries[] Series) : PreviewQuickGraphExecution;
public sealed record PreviewQuickGraphFailed(string Error) : PreviewQuickGraphExecution;
public sealed record PreviewQuickGraphValueSeries(string? ClipId, string DocumentPath, string GraphId, string NodeId,
    string PortId, string InvocationPath, PreviewQuickGraphValue[] Samples);
public sealed record PreviewQuickGraphValue(double Seconds, string Value);

public sealed record PreviewQuickStatus(string JobId, string Stage, bool Completed, bool CancellationRequested,
    string NativeMode, string? AdoptedMode, PreviewQuickSource? Source, int SamplesDone, int SamplesTotal,
    string? OutputDirectory, string? SummaryPath, PreviewQuickPlan? Plan, string? Error,
    string[] CleanupErrors, string[] Notes, string[] LogErrors, PreviewQuickFrame? Frame, PreviewQuickDescription? Description,
    PreviewQuickPlayer? Player);
// 快预览播放器：网页按其进程与画面尺寸建共享画面区并接给播放器，画面像素只经画面区传递。
public sealed record PreviewQuickPlayer(string LiveId, int? ProcessId, int Width, int Height);
// 像素在快预览共享画面区序号为 SurfaceSequence 的帧槽里；FlipY 为原始 RGBA 按首行在上绘制时的翻转。
public sealed record PreviewQuickFrame(string JobId, string RequestId, string SourceRevision, string InputRevision,
    double RequestedSeconds, double SampledSeconds, string SampledRevision, string SurfaceSequence,
    [property: JsonRequired] bool FlipY);
