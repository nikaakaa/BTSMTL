using System.IO.Compression;
using System.Text;
using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using Microsoft.AspNetCore.Http;

namespace BTSMTL.WebWorkbench;

static class StandaloneDataDownload
{
    static readonly Encoding s_Utf8 = new UTF8Encoding(false);

    public static async Task<IResult> Download(AuthoringDocumentService documents, string documentPath, string revision,
        CancellationToken cancellation)
    {
        IReadOnlyList<AuthoringDocumentSnapshot> saved = await documents.Repository.Read(cancellation);
        AuthoringDocumentSnapshot document = StandaloneAuthoring.FindDocument(saved, documentPath);
        if (document.Kind != AuthoringDocumentKind.Graph && document.Kind != AuthoringDocumentKind.Timeline)
            throw new ArgumentException("请选择要下载的图或 Timeline。");
        if (document.Revision != revision)
            throw new InvalidOperationException("保存的修订已变化。请重新打开文档，再下载数据。");

        BtsmtlGraphDocument[] roots = StandaloneAuthoring.GraphFiles(document.Kind, document.Files.Keys)
            .Select(path => BtsmtlGraphDocumentJson.Read(document.Read(path))).ToArray();
        var shared = new AuthoringSharedGraphs(saved);
        AuthoringDocumentSnapshot[] callees = shared.Closure(roots).ToArray();
        var variables = saved.Where(item => item.Kind == AuthoringDocumentKind.Variables)
            .ToDictionary(item => item.Identity, StringComparer.Ordinal);
        var owners = roots.Concat(callees.Select(shared.Read)).Select(graph => graph.VariableOwnerId)
            .Where(owner => !string.IsNullOrEmpty(owner)).Distinct(StringComparer.Ordinal);
        var declarations = owners.Select(owner => variables.GetValueOrDefault(owner) ??
            throw new InvalidDataException($"找不到图引用的变量声明「{owner}」。"));
        var files = new MemoryStream();
        using (var archive = new ZipArchive(files, ZipArchiveMode.Create, leaveOpen: true))
            foreach (var owner in callees.Prepend(document).Concat(declarations)
                .DistinctBy(item => item.DocumentPath, StringComparer.Ordinal))
                foreach (var (path, content) in owner.Files.OrderBy(item => item.Key, StringComparer.Ordinal))
                {
                    cancellation.ThrowIfCancellationRequested();
                    using var writer = new StreamWriter(archive.CreateEntry($"{owner.DocumentPath}/{path}").Open(), s_Utf8);
                    writer.Write(content);
                }
        files.Position = 0;
        return Results.File(files, "application/zip", $"{Path.GetFileName(document.DirectoryPath)}.zip");
    }
}
