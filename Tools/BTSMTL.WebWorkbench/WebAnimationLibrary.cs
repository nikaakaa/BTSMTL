using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace BTSMTL.WebWorkbench;

public sealed class WebAnimationLibrary
{
    sealed record Header(
        [property: JsonRequired] string Schema,
        [property: JsonRequired] bool Complete,
        [property: JsonRequired] string File,
        [property: JsonRequired] string Sha256);

    public sealed record Snapshot(string Revision, string Hash, string FilePath, string Json);

    readonly record struct FileVersion(string Path, long Length, DateTime LastWriteTimeUtc, DateTime CreationTimeUtc);

    static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    readonly string manifestPath;
    readonly object gate = new();
    readonly Dictionary<string, FileVersion> versions = new(StringComparer.Ordinal);
    Snapshot? current;

    public WebAnimationLibrary(string manifestPath) => this.manifestPath = Path.GetFullPath(manifestPath);

    public Snapshot Read()
    {
        lock (gate)
        {
            byte[] bytes = File.ReadAllBytes(manifestPath);
            string revision = Convert.ToHexString(SHA256.HashData(bytes));
            Snapshot snapshot = current?.Revision == revision ? current : ReadManifest(bytes, revision);
            using FileStream file = OpenVerifiedFile(snapshot.FilePath, snapshot.Hash, out _);
            current = snapshot;
            return snapshot;
        }
    }

    public (FileStream Stream, DateTime LastModified) OpenVersion(string hash)
    {
        lock (gate)
        {
            FileStream file = OpenVerifiedFile(versions[hash].Path, hash, out DateTime lastModified);
            return (file, lastModified);
        }
    }

    Snapshot ReadManifest(byte[] bytes, string revision)
    {
        Header header = JsonSerializer.Deserialize<Header>(bytes, JsonOptions)!;
        if (header.Schema != "btsmtl-web-animation-library/1" || !header.Complete)
            throw new InvalidDataException("网页动画清单尚未完整导出或使用了未知协议。");
        string directory = Path.GetDirectoryName(manifestPath)!;
        string path = Path.GetFullPath(Path.Combine(directory, header.File));
        if (Path.IsPathRooted(header.File) || !path.StartsWith(directory + Path.DirectorySeparatorChar,
                StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException($"网页动画文件必须属于清单所在目录：'{header.File}'。");
        return new Snapshot(revision, header.Sha256, path, System.Text.Encoding.UTF8.GetString(bytes));
    }

    FileStream OpenVerifiedFile(string path, string hash, out DateTime lastModified)
    {
        FileStream file = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        try
        {
            lastModified = File.GetLastWriteTimeUtc(file.SafeFileHandle);
            var observed = new FileVersion(path, file.Length, lastModified, File.GetCreationTimeUtc(file.SafeFileHandle));
            if (versions.TryGetValue(hash, out FileVersion previous) && previous == observed)
                return file;
            if (!string.Equals(Convert.ToHexString(SHA256.HashData(file)), hash, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("网页 GLB 的实际字节与动画清单版本不一致。");
            file.Position = 0;
            versions[hash] = observed;
            return file;
        }
        catch
        {
            file.Dispose();
            throw;
        }
    }
}
