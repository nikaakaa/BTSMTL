using BTSMTL.Authoring.Workspace;
using BTSMTL.Timeline;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

static class StandaloneTimeline
{
    public static TimelineData Read(AuthoringDocumentSnapshot document)
    {
        var serializer = new JsonSerializer { DateParseHandling = DateParseHandling.None };
        object ReadValue(JToken token, Type type)
        {
            if (type == typeof(List<TimelineMarker>))
                return token.Select(item => (TimelineMarker)ReadValue(item, typeof(TimelineMarker))).ToList();
            if (type != typeof(TreeClip) && type != typeof(TimelineMarker))
                return token.ToObject(type, serializer)!;
            object instance = Activator.CreateInstance(type)!;
            foreach (var field in TimelineJson.StoredFields(type))
                if (token[field.Key] is { } value)
                    field.Value.SetValue(instance, ReadValue(value, field.Value.FieldType));
            return instance;
        }

        return TimelineJson.Read(document.Root, ReadValue);
    }

    public static IEnumerable<GraphReference> References(TimelineData timeline) =>
        ReferenceElements(timeline).DistinctBy(reference => (reference.Id, reference.Role));

    static IEnumerable<GraphReference> ReferenceElements(TimelineData timeline)
    {
        foreach (Track track in timeline.Tracks)
        {
            foreach (Clip clip in track.Clips)
                if (clip is ITimelineTreeClipAuthoringSource tree)
                    yield return new(tree.AssetTreeId, StandaloneAuthoring.TimelineBody, "片段", clip.AuthoringId);
            foreach (TimelineMarker marker in track.Markers)
                yield return new(marker.GraphId, StandaloneAuthoring.TimelineTrigger, "标记", marker.AuthoringId);
        }
    }

    public static (string File, JObject Value) Resolve(AuthoringDocumentSnapshot document, GraphReference reference)
    {
        string file = $"graphs/{reference.Id}.json";
        JObject? graph = document.Files.ContainsKey(file) ? document.Read(file) : null;
        if ((string?)graph?["AuthoringId"] != reference.Id || (string?)graph?["Role"] != reference.Role)
            throw new ArgumentException($"Timeline「{document.DocumentPath}」的{reference.ElementKind}「{reference.ElementId}」引用的图「{reference.Id}」需要是该文档内的 {reference.Role} 图。");
        return (file, graph!);
    }

    public readonly record struct GraphReference(string Id, string Role, string ElementKind, string ElementId);
}
