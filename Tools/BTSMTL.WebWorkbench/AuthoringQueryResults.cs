using System.Text;
using System.Text.Json;
using BTSMTL.Authoring.Workspace;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

// 作者查询的 HTTP 回执：成功按规范紧凑文本返回，已知的作者错误按分类转成 4xx 并记录请求选择器。
public static class AuthoringQueryResults
{
    public static JsonElement[] Documents(AuthoringDocumentService service, IEnumerable<AuthoringDocumentSnapshot> documents) => documents
        .Select(document => JsonSerializer.Deserialize<JsonElement>(AuthoringJsonText.Text(service.Describe(document, true))))
        .ToArray();

    public static AuthoringDocumentProjectionSource ProjectionSource(AuthoringDocumentService service, AuthoringDocumentSnapshot document,
        IReadOnlySet<AuthoringDocumentReadRevision> readSources, IEnumerable<SkillAuthoringFile> projections) => new(
            JsonSerializer.Deserialize<JsonElement>(AuthoringJsonText.Compact(service.Describe(document, false))),
            readSources.Contains(new(document.DocumentPath, document.Revision)) ? null : document.Files
                .OrderBy(file => file.Key, StringComparer.Ordinal).Select(file => new SkillAuthoringFile(file.Key, file.Value)).ToArray(),
            projections.Where(file => document.Files.TryGetValue(file.Path, out string? content) && content != file.Content).ToArray());

    public static IResult Read<T>(HttpContext context, object? selector, Func<T> query)
    {
        try
        {
            return Result(query(), 200);
        }
        catch (Exception exception) when (Handles(exception))
        {
            return Failure(context, selector, exception);
        }
    }

    public static async Task<IResult> ReadAsync<T>(HttpContext context, object? selector, Func<Task<T>> query)
    {
        try
        {
            return Result(await query(), 200);
        }
        catch (Exception exception) when (Handles(exception))
        {
            return Failure(context, selector, exception);
        }
    }

    static bool Handles(Exception exception) => exception is AuthoringJsonFormatException or
        Newtonsoft.Json.JsonException or InvalidDataException or IOException or ArgumentException or InvalidOperationException;

    static IResult Failure(HttpContext context, object? selector, Exception exception)
    {
        context.RequestServices.GetRequiredService<ILoggerFactory>()
            .CreateLogger(typeof(AuthoringQueryResults).FullName!)
            .LogError(exception,
                "作者查询失败 TraceIdentifier={TraceIdentifier} Method={Method} Path={Path} DocumentPath={DocumentPath} Selector={Selector}",
                context.TraceIdentifier, context.Request.Method, context.Request.Path,
                context.Request.Query["documentPath"].ToString(), JsonSerializer.Serialize(selector));
        if (exception is AuthoringJsonFormatException format)
            return Result(format.Result(), 422);
        (string code, int status) = exception switch
        {
            AuthoringCommitPendingException => ("authoring-commit-pending", 503),
            Newtonsoft.Json.JsonException => ("authoring-json-syntax", 422),
            InvalidDataException or IOException => ("source-asset", 422),
            ArgumentException => ("authoring-request", 400),
            _ => ("authoring-conflict", 409)
        };
        var result = new JObject { ["success"] = false, ["code"] = code, ["message"] = exception.Message };
        if (exception is AuthoringDocumentRevisionConflictException conflict)
        {
            result["saved"] = false;
            result["content"] = null;
            result["documents"] = new JArray();
            result["documentConflicts"] = new JArray(conflict.Conflicts.Select(entry => new JObject
            {
                ["documentPath"] = entry.DocumentPath,
                ["expectedRevision"] = entry.ExpectedRevision,
                ["actualRevision"] = entry.ActualRevision
            }));
        }
        return Result(result, status);
    }

    static IResult Result(object? result, int statusCode)
    {
        if (result is AuthoringQueryResult reply)
        {
            result = reply.Value;
            statusCode = reply.StatusCode;
        }
        if (result is not JObject json)
            return Results.Json(result, statusCode: statusCode);
        if (json.Property("availability") == null)
            json["availability"] = new JObject
            {
                ["available"] = statusCode == 200,
                ["reason"] = statusCode == 200 ? null : json["message"]
            };
        return Results.Content(AuthoringJsonText.Compact(json), "application/json", Encoding.UTF8, statusCode);
    }
}
