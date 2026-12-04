using System.Text.Json;
using System.Text.Json.Serialization;
using BTSMTL.Authoring.Graph;

namespace BTSMTL.WebWorkbench;

public sealed record SkillAuthoringFile([property: JsonRequired] string Path,
    [property: JsonRequired] string Content);
public sealed record SkillAuthoringFileRevision(string Path, string Revision);
public sealed record PreviewSourceFile(string Path, string Revision);
public sealed record PublishedScopePreviewQuery([property: JsonRequired] GraphAuthoringScopeQuery Scope,
    [property: JsonRequired] string Scene);
public sealed record PublishedScopePreviewReply(bool Available, string? Reason, PreviewSourceFile? Scene, string[] Actors);
public sealed record SkillAuthoringSnapshot(string Skill, string Revision, SkillAuthoringFile[] Files,
    SkillAuthoringFile[] SourceFiles, JsonElement Document);
public sealed record SkillAuthoringChanges(string Skill, string Revision, bool Changed,
    SkillAuthoringFileRevision[] Files);
public sealed record SkillAuthoringWrite([property: JsonRequired] SkillAuthoringFile[] Files,
    [property: JsonRequired] string[] RemovedFiles);
public sealed record AuthoringDocumentEdit([property: JsonRequired, JsonPropertyName("kind")] string Kind,
    [property: JsonRequired, JsonPropertyName("documentPath")] string DocumentPath,
    [property: JsonRequired, JsonPropertyName("expectedRevision")] string ExpectedRevision,
    [property: JsonRequired, JsonPropertyName("files")] IReadOnlyDictionary<string, string> Files,
    [property: JsonPropertyName("deleted")] bool Deleted = false);
public sealed record AuthoringDocumentReadRevision([property: JsonRequired, JsonPropertyName("documentPath")] string DocumentPath,
    [property: JsonRequired, JsonPropertyName("revision")] string Revision);
public sealed record AuthoringDocumentWatch([property: JsonRequired] string DocumentPath,
    [property: JsonRequired] string Revision, bool IncludeContent = false);
public sealed record AuthoringDocumentEditingView([property: JsonRequired, JsonPropertyName("writes")] AuthoringDocumentEdit[] Writes,
    [property: JsonRequired, JsonPropertyName("reads")] AuthoringDocumentReadRevision[] Reads,
    GraphAuthoringExecutionScopeSelection? Execution = null, PreviewSourceFile? Scene = null);
public sealed record AuthoringDocumentProjectionQuery(string? GraphId = null, AuthoringDocumentEditingView? EditingView = null,
    bool ReuseReadSources = false)
{
    public HashSet<AuthoringDocumentReadRevision> ReadSources() =>
        ReuseReadSources && EditingView is not null ? EditingView.Reads.ToHashSet() : [];
}
public sealed record AuthoringDocumentProjectionSource(JsonElement Document, SkillAuthoringFile[]? SourceFiles,
    SkillAuthoringFile[] ProjectedFiles);
public sealed record SkillAuthoringTypeQuery([property: JsonRequired] string Type,
    JsonElement? Configuration = null, string? GraphId = null, int Offset = 0, int Limit = 128,
    AuthoringDocumentEditingView? EditingView = null);
public sealed record SkillAuthoringConfigurationQuery([property: JsonRequired] string Type,
    JsonElement? Configuration = null, GraphAuthoringScopeQuery? Scope = null,
    GraphAuthoringProfileQuery? Profile = null, string? Domain = null, int Offset = 0, int Limit = 128);
public sealed record SkillAuthoringPageQuery(int Offset = 0, int Limit = 128, string? GraphId = null,
    AuthoringDocumentEditingView? EditingView = null);
[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(AuthoringDocumentInputContext), "document")]
[JsonDerivedType(typeof(AuthoringTimelineInputContext), "timeline")]
[JsonDerivedType(typeof(AuthoringSceneInputContext), "scene")]
public abstract record AuthoringInputContext;
public sealed record AuthoringDocumentInputContext : AuthoringInputContext;
public sealed record AuthoringTimelineInputContext([property: JsonRequired] string Timeline) : AuthoringInputContext;
public sealed record AuthoringSceneInputContext([property: JsonRequired] PreviewSourceFile Scene,
    [property: JsonRequired] string Actor) : AuthoringInputContext;
public sealed record AuthoringElementsQuery(AuthoringInputContext? InputContext = null,
    AuthoringDocumentEditingView? EditingView = null);
// 工程目录：首页带编辑视图并取得快照标识，后续页只带快照标识。
public sealed record SkillAuthoringProjectQuery(int Offset = 0, int Limit = 128, string? Snapshot = null,
    AuthoringDocumentEditingView? EditingView = null);
public sealed record SkillAuthoringNodeQuery([property: JsonRequired] string GraphId,
    [property: JsonRequired] string NodeId, int Offset = 0, int Limit = 128,
    AuthoringDocumentEditingView? EditingView = null);
[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(SkillAuthoringProfileEntryTarget), "ProfileEntry")]
[JsonDerivedType(typeof(SkillAuthoringNodeTarget), "Node")]
[JsonDerivedType(typeof(SkillAuthoringResourceTarget), "Resource")]
public abstract record SkillAuthoringReferenceTarget;
public sealed record SkillAuthoringProfileEntryTarget([property: JsonRequired] string CarrierIdentity,
    [property: JsonRequired] string ProfileSource, [property: JsonRequired] string Domain,
    [property: JsonRequired] string EntryKind, [property: JsonRequired] string Key,
    string? ResourceIdentity = null) : SkillAuthoringReferenceTarget;
public sealed record SkillAuthoringNodeTarget([property: JsonRequired] string GraphId,
    [property: JsonRequired] string NodeId) : SkillAuthoringReferenceTarget;
public sealed record SkillAuthoringResourceTarget([property: JsonRequired] string Domain,
    [property: JsonRequired] string Value, string? Context = null) : SkillAuthoringReferenceTarget;
public sealed record SkillAuthoringReferenceQuery(string? Identity = null,
    int Offset = 0, int Limit = 128, AuthoringDocumentEditingView? EditingView = null,
    SkillAuthoringReferenceTarget? Target = null);
