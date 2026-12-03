using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;

namespace BTSMTL.WebWorkbench;

public static class WorkbenchArtifacts
{
    internal static StringComparison PathComparison { get; } = OperatingSystem.IsWindows()
        ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;

    public static JsonSerializerOptions JsonOptions { get; } = new()
    {
        WriteIndented = true,
        IncludeFields = true,
        AllowOutOfOrderMetadataProperties = true,
        PropertyNameCaseInsensitive = true
    };

    public static T Read<T>(string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        return JsonSerializer.Deserialize<T>(stream, JsonOptions)!;
    }

    public static void Write<T>(string path, T value) =>
        PreviewPublishedFile.Write(path, stream => JsonSerializer.Serialize(stream, value, JsonOptions));

    internal static bool TryCreate<T>(string path, T value) =>
        PreviewPublishedFile.TryCreate(path, stream => JsonSerializer.Serialize(stream, value, JsonOptions));

    public static void WriteBytes(string path, byte[] bytes) => PreviewPublishedFile.Write(path, stream => stream.Write(bytes));

    public static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

    public static void LinkImmutable(string destination, string source)
    {
        bool linked = OperatingSystem.IsWindows() ? CreateHardLink(destination, source, IntPtr.Zero)
            : Link(source, destination) == 0;
        if (!linked)
            throw new IOException($"无法硬链接 '{source}'：系统错误 {Marshal.GetLastPInvokeError()}。");
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateHardLink(string fileName, string existingFileName, IntPtr securityAttributes);

    [DllImport("libc", EntryPoint = "link", SetLastError = true)]
    static extern int Link([MarshalAs(UnmanagedType.LPUTF8Str)] string source,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string destination);
}
