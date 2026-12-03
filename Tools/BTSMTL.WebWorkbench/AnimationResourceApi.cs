using Microsoft.Net.Http.Headers;

namespace BTSMTL.WebWorkbench;

public static class AnimationResourceApi
{
    public static void MapAnimationResourceApi(this WebApplication app, string? manifestPath)
    {
        WebAnimationLibrary? library = manifestPath == null ? null : new WebAnimationLibrary(manifestPath);
        app.MapGet("/api/resources/animations", (HttpContext context) =>
        {
            if (library == null)
                return Results.Conflict(new { code = "web_animation_library_missing",
                    message = "请用 --AnimationLibrary 指定完整导出的网页动画清单。" });
            try
            {
                WebAnimationLibrary.Snapshot snapshot = library.Read();
                var entityTag = new EntityTagHeaderValue('"' + snapshot.Revision + '"');
                context.Response.GetTypedHeaders().ETag = entityTag;
                context.Response.Headers.CacheControl = "no-cache";
                return context.Request.GetTypedHeaders().IfNoneMatch.Any(tag =>
                    tag.Equals(EntityTagHeaderValue.Any) || tag.Compare(entityTag, false))
                    ? Results.StatusCode(StatusCodes.Status304NotModified)
                    : Results.Content(snapshot.Json, "application/json", System.Text.Encoding.UTF8);
            }
            catch (Exception error) when (error is IOException or InvalidDataException or System.Text.Json.JsonException)
            {
                return InvalidLibrary(error);
            }
        });
        app.MapGet("/api/resources/animations/file/{hash}", (string hash) =>
        {
            if (library == null)
                return Results.Conflict(new { code = "web_animation_library_missing",
                    message = "当前服务未装配网页动画清单。" });
            try
            {
                var (file, lastModified) = library.OpenVersion(hash);
                return Results.File(file, "model/gltf-binary", enableRangeProcessing: true,
                    lastModified: lastModified, entityTag: new EntityTagHeaderValue('"' + hash + '"'));
            }
            catch (KeyNotFoundException)
            {
                return Results.NotFound(new { code = "web_animation_version_unknown",
                    message = "该资源版本尚未被当前服务读取，请先读取对应清单。", hash });
            }
            catch (InvalidDataException error)
            {
                return InvalidLibrary(error);
            }
        });
    }

    static IResult InvalidLibrary(Exception error) =>
        Results.UnprocessableEntity(new { code = "web_animation_library_invalid", message = error.Message });
}
