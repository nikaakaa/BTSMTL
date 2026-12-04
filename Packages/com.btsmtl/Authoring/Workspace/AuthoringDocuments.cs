using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace BTSMTL.Authoring.Workspace
{
    public sealed class AuthoringDocumentKind
    {
        public static readonly AuthoringDocumentKind Skill = new("skill", "Skills", "skill.json", "m_AbilityId");
        public static readonly AuthoringDocumentKind Timeline = new("timeline", "Timelines", "timeline.json", "m_AuthoringId", "timeline");
        public static readonly AuthoringDocumentKind Curve = new("curve", "Curves", "curve.json", "m_AuthoringId", "curve");
        public static readonly AuthoringDocumentKind Scenario = new("scenario", "Scenarios", null, null);
        public static readonly AuthoringDocumentKind Profile = new("profile", "Profiles", "profile.json",
            "m_AuthoringId", "profile", "m_SourceIdentity");
        public static readonly AuthoringDocumentKind Variables = new("variables", "Variables", "variables.json",
            "m_OwnerId", "variables");
        public static readonly AuthoringDocumentKind Graph = new("graph", "Graphs", "graph.json", "AuthoringId", "graph");
        public static readonly IReadOnlyList<AuthoringDocumentKind> All = new[] { Skill, Timeline, Curve, Scenario, Profile, Variables, Graph };

        AuthoringDocumentKind(string id, string directory, string rootFile, string identityMember,
            string rootElementKind = null, string sourceIdentityMember = null)
        {
            Id = id;
            Directory = directory;
            RootFile = rootFile;
            IdentityMember = identityMember;
            RootElementKind = rootElementKind;
            SourceIdentityMember = sourceIdentityMember;
        }
        public string Id { get; }
        public string Directory { get; }
        public string RootFile { get; }
        public string IdentityMember { get; }
        public string RootElementKind { get; }
        public string SourceIdentityMember { get; }
    }

    public sealed class AuthoringDocumentSnapshot
    {
        sealed class SnapshotFile
        {
            public SnapshotFile(string text)
            {
                Json = new Lazy<JObject>(() => Parse(text));
                Revision = new Lazy<string>(() => AuthoringCommits.Revision(text));
            }

            public Lazy<JObject> Json { get; }
            public Lazy<string> Revision { get; }
        }

        readonly Dictionary<string, SnapshotFile> m_Values;

        internal AuthoringDocumentSnapshot(AuthoringDocumentKind kind, string workspace, string directory,
            IReadOnlyDictionary<string, string> files, AuthoringDocumentSnapshot previous = null)
        {
            Kind = kind;
            DirectoryPath = directory;
            DocumentPath = Path.GetRelativePath(workspace, directory).Replace('\\', '/');
            Files = new ReadOnlyDictionary<string, string>(files.ToDictionary(file => file.Key, file => file.Value, StringComparer.Ordinal));
            m_Values = Files.ToDictionary(file => file.Key, file =>
                previous != null && previous.Files.TryGetValue(file.Key, out string old) && old == file.Value
                    ? previous.m_Values[file.Key] : new SnapshotFile(file.Value), StringComparer.Ordinal);
            Root = kind.RootFile == null ? null : Read(kind.RootFile);
            Identity = kind.RootFile == null ? Path.GetFileName(directory) : (string)Root[kind.IdentityMember];
            if (string.IsNullOrEmpty(Identity))
                throw new InvalidDataException($"作者文档 '{directory}' 缺少正式身份字段 '{kind.IdentityMember}'。");
            if (kind.SourceIdentityMember != null && string.IsNullOrEmpty(SourceIdentity))
                throw new InvalidDataException($"作者文档 '{directory}' 缺少正式来源身份字段 '{kind.SourceIdentityMember}'。");
            if ((kind.SourceIdentityMember != null || kind == AuthoringDocumentKind.Curve) && string.IsNullOrEmpty(ContentDomain))
                throw new InvalidDataException($"作者文档 '{directory}' 缺少正式来源领域字段 'm_ContentDomain'。");
            Revision = AuthoringCommits.Revision(new JArray(files.OrderBy(file => file.Key, StringComparer.Ordinal)
                .Select(file => new JArray(file.Key, file.Value))).ToString(Formatting.None));
        }

        public AuthoringDocumentKind Kind { get; }
        public string Identity { get; }
        public string DirectoryPath { get; }
        public string DocumentPath { get; }
        public string SourcePath => Kind.RootFile == null ? DirectoryPath : Path.Combine(DirectoryPath, Kind.RootFile);
        public string Scope => (string)Root?["m_AuthoringScope"];
        public string ContentDomain => Kind == AuthoringDocumentKind.Timeline ? Kind.RootElementKind :
            (string)Root?["m_ContentDomain"];
        public string SourceIdentity => Kind.SourceIdentityMember == null ? Identity : (string)Root[Kind.SourceIdentityMember];
        public string Revision { get; }
        public IReadOnlyDictionary<string, string> Files { get; }
        // 快照按文件戳在同一工作区的读取之间复用，Root 与 Read 的结果只读使用。
        public JObject Root { get; }
        public JObject Read(string relativePath) => m_Values[relativePath].Json.Value;
        public string FileRevision(string relativePath) => m_Values[relativePath].Revision.Value;
        internal ConcurrentDictionary<Delegate, AuthoringDocumentIdentities> Identities { get; } = new();

        internal static JObject Parse(string text)
        {
            using var reader = new JsonTextReader(new StringReader(text)) { DateParseHandling = DateParseHandling.None };
            return JObject.Load(reader, new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error });
        }
    }

    public sealed class AuthoringDocumentElement
    {
        readonly Func<object, object> m_ReadAuthoring;

        public AuthoringDocumentElement(AuthoringDocumentSnapshot owner, string domain, string identity, string path,
            JObject value, Type authoringType, Func<object, object> readAuthoring)
            : this(owner, domain, identity, path, value, domain, identity)
        {
            AuthoringType = authoringType;
            m_ReadAuthoring = readAuthoring;
            if (string.IsNullOrEmpty(identity))
                throw new InvalidDataException($"作者文档 '{owner.DocumentPath}/{path}' 的元素 '{domain}' 在 '{JsonPath}' 缺少正式身份。");
        }

        internal AuthoringDocumentElement(AuthoringDocumentSnapshot owner, string kind, string identity, string path,
            JObject value, string contentDomain, string sourceIdentity)
        {
            Owner = owner; Kind = kind; Identity = identity; RelativePath = path; Value = value;
            ContentDomain = contentDomain; SourceIdentity = sourceIdentity;
            m_ReadAuthoring = authoring => authoring;
        }
        public AuthoringDocumentSnapshot Owner { get; }
        public string Kind { get; }
        public string Identity { get; }
        public string RelativePath { get; }
        public string SourcePath => Path.Combine(Owner.DirectoryPath, RelativePath);
        public JObject Value { get; }
        public string ContentDomain { get; }
        public string SourceIdentity { get; }
        public string JsonPath => AuthoringJsonPointer.Of(Value);
        public Type AuthoringType { get; }
        public object ReadAuthoring(object authoring) => m_ReadAuthoring(authoring);
    }

    public sealed class AuthoringDocumentWrite
    {
        public AuthoringDocumentWrite(AuthoringDocumentKind kind, string directoryPath, string expectedRevision,
            IReadOnlyDictionary<string, string> files)
        { Kind = kind; DirectoryPath = directoryPath; ExpectedRevision = expectedRevision; Files = files; }
        AuthoringDocumentWrite(AuthoringDocumentKind kind, string directoryPath, string expectedRevision)
        {
            Kind = kind; DirectoryPath = directoryPath; ExpectedRevision = expectedRevision;
            Files = new ReadOnlyDictionary<string, string>(new Dictionary<string, string>());
            IsDeletion = true;
        }
        public static AuthoringDocumentWrite Delete(AuthoringDocumentKind kind, string directoryPath,
            string expectedRevision) => new(kind, directoryPath, expectedRevision);
        public AuthoringDocumentKind Kind { get; }
        public string DirectoryPath { get; }
        public string ExpectedRevision { get; }
        public IReadOnlyDictionary<string, string> Files { get; }
        public bool IsDeletion { get; }
    }

    public sealed class AuthoringDocumentRead
    {
        public AuthoringDocumentRead(string directoryPath, string revision)
        { DirectoryPath = directoryPath; Revision = revision; }
        public string DirectoryPath { get; }
        public string Revision { get; }
    }

    public sealed class AuthoringDocumentRevisionConflictException : InvalidOperationException
    {
        public AuthoringDocumentRevisionConflictException(
            IReadOnlyList<(string DocumentPath, string ExpectedRevision, string ActualRevision)> conflicts)
            : base(string.Join(Environment.NewLine, conflicts.Select(conflict =>
                $"作者文档 '{conflict.DocumentPath}' 已在读取后变化，期望修订 {conflict.ExpectedRevision}、实际 {conflict.ActualRevision}。")))
        {
            Conflicts = conflicts;
        }

        public IReadOnlyList<(string DocumentPath, string ExpectedRevision, string ActualRevision)> Conflicts { get; }
    }

    // 单份文档参与全库身份唯一性检查的键；随快照缓存，未变化的文档不再重新解析。
    sealed class AuthoringDocumentIdentities
    {
        public AuthoringDocumentIdentities((string Kind, string Identity)[] roots, (string Domain, string Source)[] contents)
        { Roots = roots; Contents = contents; }
        public (string Kind, string Identity)[] Roots { get; }
        public (string Domain, string Source)[] Contents { get; }
    }

    // 同一工作区的文档快照，按目录内全部 JSON 的路径、修改时间与长度判定复用。
    sealed class AuthoringDocumentCache
    {
        static readonly ConcurrentDictionary<string, AuthoringDocumentCache> s_Workspaces = new(StringComparer.OrdinalIgnoreCase);
        readonly Dictionary<string, (Dictionary<string, (long Modified, long Length)> Files, Lazy<AuthoringDocumentSnapshot> Snapshot)>
            m_Documents = new(StringComparer.OrdinalIgnoreCase);

        public static AuthoringDocumentCache For(string workspace) => s_Workspaces.GetOrAdd(workspace, _ => new AuthoringDocumentCache());

        public AuthoringDocumentSnapshot Read(AuthoringDocumentKind kind, string workspace, string directory, IReadOnlyCollection<FileInfo> files)
        {
            // 同一目录、同一文件戳的并发读取共用一次读盘与解析；失败不缓存，下一次读取重新尝试。
            Lazy<AuthoringDocumentSnapshot> entry;
            lock (m_Documents)
            {
                if (!m_Documents.TryGetValue(directory, out var cached) || !Matches(files, cached.Files))
                {
                    var stamps = files.ToDictionary(file => file.FullName, Stamp, StringComparer.Ordinal);
                    var previousStamps = cached.Files;
                    AuthoringDocumentSnapshot previous = cached.Snapshot?.IsValueCreated == true ? cached.Snapshot.Value : null;
                    m_Documents[directory] = cached = (stamps, new Lazy<AuthoringDocumentSnapshot>(() =>
                    {
                        var contents = new Dictionary<string, string>(stamps.Count, StringComparer.Ordinal);
                        foreach (var file in stamps.Select(item => (Path: item.Key,
                                     Relative: Path.GetRelativePath(directory, item.Key).Replace('\\', '/'), Stamp: item.Value))
                                 .OrderBy(file => file.Relative, StringComparer.Ordinal))
                        {
                            string text = previous != null && previousStamps.TryGetValue(file.Path, out var stamp) && stamp == file.Stamp
                                ? previous.Files[file.Relative]
                                : File.ReadAllText(file.Path, Encoding.UTF8);
                            contents.Add(file.Relative, text);
                        }
                        return new AuthoringDocumentSnapshot(kind, workspace, directory, contents, previous);
                    }));
                }
                entry = cached.Snapshot;
            }
            try
            {
                return entry.Value;
            }
            catch
            {
                lock (m_Documents)
                    if (m_Documents.TryGetValue(directory, out var failed) && failed.Snapshot == entry)
                        m_Documents.Remove(directory);
                throw;
            }
        }

        static (long Modified, long Length) Stamp(FileInfo file) => (file.LastWriteTimeUtc.Ticks, file.Length);

        static bool Matches(IReadOnlyCollection<FileInfo> files, Dictionary<string, (long Modified, long Length)> stamps)
        {
            if (files.Count != stamps.Count)
                return false;
            foreach (FileInfo file in files)
                if (!stamps.TryGetValue(file.FullName, out var stamp) || stamp != Stamp(file))
                    return false;
            return true;
        }

        public void Retain(HashSet<string> directories)
        {
            lock (m_Documents)
                foreach (string removed in m_Documents.Keys.Where(directory => !directories.Contains(directory)).ToArray())
                    m_Documents.Remove(removed);
        }
    }

    public sealed class AuthoringDocumentRepository
    {
        static readonly StringComparer DirectoryNames =
            RuntimeInformation.IsOSPlatform(OSPlatform.Windows) || RuntimeInformation.IsOSPlatform(OSPlatform.OSX)
                ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal;
        static readonly Func<AuthoringDocumentSnapshot, IEnumerable<AuthoringDocumentElement>> NoDeclaredElements =
            _ => Array.Empty<AuthoringDocumentElement>();
        readonly AuthoringDocumentCache m_Cache;
        readonly Func<AuthoringDocumentSnapshot, IEnumerable<AuthoringDocumentElement>> m_DeclaredElements;
        readonly Action<IReadOnlyList<AuthoringDocumentSnapshot>, IReadOnlyList<AuthoringDocumentSnapshot>,
            IReadOnlyList<AuthoringDocumentWrite>> m_ValidateEdit;

        // 只组合内存编辑视图的调用方（如持锁宿主启动的编译子进程）不触碰磁盘，不能在构造时抢占跨进程作者锁。
        AuthoringCommits Commits => AuthoringCommits.For(Workspace);

        public AuthoringDocumentRepository(string workspace,
            Func<AuthoringDocumentSnapshot, IEnumerable<AuthoringDocumentElement>> declaredElements = null,
            Action<IReadOnlyList<AuthoringDocumentSnapshot>, IReadOnlyList<AuthoringDocumentSnapshot>,
                IReadOnlyList<AuthoringDocumentWrite>> validateEdit = null)
        {
            Workspace = Path.GetFullPath(workspace);
            m_Cache = AuthoringDocumentCache.For(Workspace);
            m_DeclaredElements = declaredElements;
            m_ValidateEdit = validateEdit;
        }

        public string Workspace { get; }

        public string DirectoryPath(AuthoringDocumentKind kind, string identity) =>
            Inside(Path.Combine(Workspace, kind.Directory, identity));

        public Task<IReadOnlyList<AuthoringDocumentSnapshot>> Read() => Read(CancellationToken.None);

        public Task<IReadOnlyList<AuthoringDocumentSnapshot>> Read(CancellationToken cancellation) =>
            Commits.Read(() => Task.FromResult(Capture(cancellation)));

        public Task<IReadOnlyList<AuthoringDocumentSnapshot>> ReadLibrary(AuthoringDocumentKind kind) =>
            Commits.Read(() => Task.FromResult(Capture(libraryKind: kind)));

        public Task<IReadOnlyList<AuthoringDocumentSnapshot>> ReadWithJsonFilesIn(string relativeDirectory,
            CancellationToken cancellation = default) =>
            Commits.Read(() => Task.FromResult(Capture(cancellation, relativeDirectory)));

        public Task<AuthoringDocumentSnapshot> Open(string identityOrPath) => Commits.Read(() =>
            Task.FromResult(Path.IsPathRooted(identityOrPath) || AuthoringDocumentKind.All.Any(kind =>
                    identityOrPath.Replace('\\', '/').StartsWith(kind.Directory + "/", StringComparison.OrdinalIgnoreCase))
                ? ReadDirectory(identityOrPath, new Dictionary<string, ILookup<string, string>>(StringComparer.Ordinal)) ??
                    throw new FileNotFoundException($"找不到作者文档 '{identityOrPath}'。")
                : Capture().Single(document => document.Identity == identityOrPath)));

        public Task<Dictionary<string, AuthoringDocumentSnapshot>> ReadChanges(
            IReadOnlyDictionary<string, string> revisions) => Commits.Read(() =>
        {
            var changed = new Dictionary<string, AuthoringDocumentSnapshot>(StringComparer.Ordinal);
            var directories = new Dictionary<string, ILookup<string, string>>(StringComparer.Ordinal);
            foreach (var expected in revisions)
            {
                AuthoringDocumentSnapshot document = ReadDirectory(expected.Key, directories);
                if ((document?.Revision ?? "") != expected.Value)
                    changed.Add(expected.Key, document);
            }
            return Task.FromResult(changed);
        });

        AuthoringDocumentSnapshot ReadDirectory(string documentPath, Dictionary<string, ILookup<string, string>> directories)
        {
            string requested = Inside(Path.Combine(Workspace, documentPath))
                .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            string[] segments = Path.GetRelativePath(Workspace, requested).Split(Path.DirectorySeparatorChar);
            AuthoringDocumentKind kind = AuthoringDocumentKind.All.Single(item =>
                string.Equals(item.Directory, segments[0], StringComparison.OrdinalIgnoreCase));
            int depth = Path.IsPathRooted(documentPath) && File.Exists(requested) &&
                string.Equals(segments[segments.Length - 1], kind.RootFile, StringComparison.OrdinalIgnoreCase)
                ? segments.Length - 1 : segments.Length;
            string directory = Workspace;
            for (int index = 0; index < depth; index++)
            {
                if (!directories.TryGetValue(directory, out var children))
                {
                    children = Directory.EnumerateDirectories(directory).ToLookup(Path.GetFileName, DirectoryNames);
                    directories.Add(directory, children);
                }
                directory = children[segments[index]].SingleOrDefault();
                if (directory == null)
                    return null;
            }
            FileInfo[] files = new DirectoryInfo(directory).GetFiles("*.json", SearchOption.AllDirectories);
            bool ownsDocument = kind.RootFile == null ? depth == 2 : depth > 1 && files.Any(file =>
                file.DirectoryName == directory && string.Equals(file.Name, kind.RootFile, StringComparison.OrdinalIgnoreCase));
            return ownsDocument ? m_Cache.Read(kind, Workspace, directory, files) : null;
        }

        public IReadOnlyList<AuthoringDocumentSnapshot> EditingView(IReadOnlyList<AuthoringDocumentSnapshot> source,
            IReadOnlyList<AuthoringDocumentWrite> writes) => Edit(source, Prepare(writes));

        IReadOnlyList<AuthoringDocumentSnapshot> Edit(IReadOnlyList<AuthoringDocumentSnapshot> source,
            IReadOnlyList<AuthoringDocumentWrite> writes)
        {
            var documents = source.ToDictionary(document => document.DirectoryPath, StringComparer.OrdinalIgnoreCase);
            foreach (AuthoringDocumentWrite write in writes)
            {
                string directory = write.DirectoryPath;
                if (write.IsDeletion)
                    documents.Remove(directory);
                else if (!documents.TryGetValue(directory, out AuthoringDocumentSnapshot previous) ||
                    previous.DirectoryPath != directory || previous.Kind != write.Kind ||
                    previous.Files.Count != write.Files.Count ||
                    !write.Files.All(file => previous.Files.TryGetValue(file.Key, out string old) && old == file.Value))
                    documents[directory] = new AuthoringDocumentSnapshot(write.Kind, Workspace, directory, write.Files, previous);
            }
            return documents.Values.OrderBy(document => document.DirectoryPath, StringComparer.Ordinal).ToArray();
        }

        public IReadOnlyList<AuthoringDocumentElement> Elements(IReadOnlyList<AuthoringDocumentSnapshot> documents,
            string contentDomain = null) => EnumerateElements(documents, contentDomain, null).ToArray();

        IEnumerable<AuthoringDocumentElement> EnumerateElements(IReadOnlyList<AuthoringDocumentSnapshot> documents,
            string contentDomain, string sourceIdentity)
        {
            foreach (AuthoringDocumentSnapshot owner in documents)
            {
                if (owner.Kind.RootElementKind == null || contentDomain != null && owner.ContentDomain != contentDomain ||
                    sourceIdentity != null && owner.SourceIdentity != sourceIdentity)
                    continue;
                yield return new AuthoringDocumentElement(owner, owner.Kind.RootElementKind, owner.Identity,
                    owner.Kind.RootFile, owner.Root, owner.ContentDomain, owner.SourceIdentity);
            }
            foreach (AuthoringDocumentSnapshot owner in documents)
            {
                foreach (var file in owner.Files.Where(file => file.Key != owner.Kind.RootFile)
                             .OrderBy(file => file.Key, StringComparer.Ordinal))
                {
                    string folder = Path.GetDirectoryName(file.Key)?.Replace('\\', '/');
                    string kind = folder == "timelines" ? "timeline" :
                        folder == "graphs" ? "graph" : folder == "inputs" ? "input" : null;
                    if (kind == null) continue;
                    string domain = kind == "timeline" ? AuthoringDocumentKind.Timeline.RootElementKind : null;
                    if (contentDomain != null && domain != contentDomain) continue;
                    JObject value = owner.Read(file.Key);
                    string identity = kind == "input" ? Path.GetFileNameWithoutExtension(file.Key) :
                        (string)value[kind == "graph" ? "AuthoringId" : "m_AuthoringId"];
                    if (sourceIdentity != null && identity != sourceIdentity) continue;
                    yield return new AuthoringDocumentElement(owner, kind, identity, file.Key, value,
                        domain, domain == null ? null : identity);
                }
                if (m_DeclaredElements != null)
                    foreach (AuthoringDocumentElement element in m_DeclaredElements(owner))
                        if ((contentDomain == null || element.ContentDomain == contentDomain) &&
                            (sourceIdentity == null || element.SourceIdentity == sourceIdentity))
                            yield return element;
            }
        }

        public AuthoringDocumentElement Resolve(IReadOnlyList<AuthoringDocumentSnapshot> documents, string kind, string identity) =>
            EnumerateElements(documents, null, null).Single(element => element.Kind == kind && element.Identity == identity);

        public AuthoringDocumentSnapshot ResolveContent(IReadOnlyList<AuthoringDocumentSnapshot> documents,
            string domain, string sourceIdentity) => ResolveContentElement(documents, domain, sourceIdentity).Owner;

        public AuthoringDocumentElement ResolveContentElement(IReadOnlyList<AuthoringDocumentSnapshot> documents,
            string domain, string sourceIdentity) => EnumerateElements(documents, domain, sourceIdentity).First();

        public async Task<IReadOnlyList<AuthoringDocumentSnapshot>> Save(IReadOnlyList<AuthoringDocumentWrite> writes,
            IReadOnlyList<AuthoringDocumentRead> reads,
            Func<IReadOnlyList<AuthoringDocumentSnapshot>, IReadOnlyList<AuthoringDocumentSnapshot>,
                IReadOnlyList<AuthoringDocumentWrite>, IReadOnlyList<AuthoringDocumentWrite>> plan = null)
        {
            var (documents, _) = await Save<object>(writes, reads, (captured, requested) =>
                (plan == null ? requested : plan(captured, Edit(captured, requested), requested), null)).ConfigureAwait(false);
            return documents;
        }

        public Task<(IReadOnlyList<AuthoringDocumentSnapshot> Documents, TResult Result)> Save<TResult>(
            IReadOnlyList<AuthoringDocumentWrite> writes, IReadOnlyList<AuthoringDocumentRead> reads,
            Func<IReadOnlyList<AuthoringDocumentSnapshot>, AuthoringDocumentWrite[],
                (IReadOnlyList<AuthoringDocumentWrite> Writes, TResult Result)> plan) => Commits.Write(() =>
        {
            AuthoringDocumentWrite[] requested = Prepare(writes);
            IReadOnlyList<AuthoringDocumentSnapshot> captured = Capture();
            var documents = captured.ToDictionary(document => document.DirectoryPath, StringComparer.OrdinalIgnoreCase);
            var expected = reads.Select(read => (Directory: Inside(read.DirectoryPath), read.Revision))
                .Concat(requested.Select(write => (Directory: write.DirectoryPath, Revision: write.ExpectedRevision)))
                .GroupBy(read => read.Directory, StringComparer.OrdinalIgnoreCase)
                .ToDictionary(group => group.Key, group => group.Select(read => read.Revision).Distinct(StringComparer.Ordinal).Single(),
                    StringComparer.OrdinalIgnoreCase);
            List<(string DocumentPath, string ExpectedRevision, string ActualRevision)> conflicts = null;
            foreach (var read in expected)
            {
                string actual = documents.TryGetValue(read.Key, out AuthoringDocumentSnapshot document) ? document.Revision : "";
                if (actual == read.Value)
                    continue;
                string documentPath = document?.DocumentPath ?? Path.GetRelativePath(Workspace, read.Key).Replace('\\', '/');
                (conflicts ??= new()).Add((documentPath, read.Value, actual));
            }
            if (conflicts != null)
                throw new AuthoringDocumentRevisionConflictException(conflicts);
            var (planned, result) = plan(captured, requested);
            IReadOnlyList<AuthoringDocumentSnapshot> edited = Edit(captured, planned);
            m_ValidateEdit?.Invoke(captured, edited, planned);
            var roots = new HashSet<(string, string)>();
            var contents = new HashSet<(string, string)>();
            foreach (AuthoringDocumentSnapshot document in edited)
            {
                AuthoringDocumentIdentities identities = IdentitiesOf(document);
                foreach (var root in identities.Roots)
                    if (!roots.Add(root))
                        throw new InvalidDataException($"作者 {root.Kind} 身份 '{root.Identity}' 有多个正式来源。");
                foreach (var content in identities.Contents)
                    if (!contents.Add(content))
                        throw new InvalidDataException($"作者内容 '{content.Domain}' 的身份 '{content.Source}' 有多个正式来源。");
            }
            var changes = new List<AuthoringFileChange>();
            foreach (AuthoringDocumentWrite write in planned)
            {
                string directory = write.DirectoryPath;
                var previous = documents.TryGetValue(directory, out AuthoringDocumentSnapshot document)
                    ? document.Files : new Dictionary<string, string>();
                foreach (var file in write.Files)
                {
                    string path = DocumentFile(directory, file.Key);
                    if (!previous.TryGetValue(file.Key, out string old) || old != file.Value)
                        changes.Add(new AuthoringFileChange(path, file.Value));
                }
                foreach (string removed in previous.Keys.Except(write.Files.Keys, StringComparer.Ordinal))
                    changes.Add(new AuthoringFileChange(DocumentFile(directory, removed), null,
                        write.IsDeletion ? document.FileRevision(removed) : null));
            }
            Commits.Commit(changes);
            foreach (AuthoringDocumentWrite write in planned)
                if (write.IsDeletion && Directory.Exists(write.DirectoryPath))
                    foreach (string directory in Directory.EnumerateDirectories(write.DirectoryPath, "*", SearchOption.AllDirectories)
                                 .OrderByDescending(path => path.Length).Append(write.DirectoryPath))
                        if (!Directory.EnumerateFileSystemEntries(directory).Any())
                            Directory.Delete(directory);
            return Task.FromResult((edited, result));
        });

        AuthoringDocumentWrite[] Prepare(IReadOnlyList<AuthoringDocumentWrite> writes) => writes.Select(write =>
        {
            string directory = Inside(write.DirectoryPath);
            string library = Path.Combine(Workspace, write.Kind.Directory) + Path.DirectorySeparatorChar;
            if (!directory.StartsWith(library, StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException($"{write.Kind.Id} 文档必须位于 {library}：{directory}");
            return write.IsDeletion ? AuthoringDocumentWrite.Delete(write.Kind, directory, write.ExpectedRevision) :
                new AuthoringDocumentWrite(write.Kind, directory, write.ExpectedRevision, write.Files);
        }).ToArray();

        AuthoringDocumentIdentities IdentitiesOf(AuthoringDocumentSnapshot document) =>
            document.Identities.GetOrAdd(m_DeclaredElements ?? NoDeclaredElements, _ =>
            {
                AuthoringDocumentElement[] elements = EnumerateElements(new[] { document }, null, null).ToArray();
                return new AuthoringDocumentIdentities(
                    elements.Where(element => element.Kind != "input" && element.Value.Parent == null)
                        .Select(element => (element.Kind, element.Identity)).ToArray(),
                    elements.Where(element => element.ContentDomain != null)
                        .Select(element => (element.ContentDomain, element.SourceIdentity)).ToArray());
            });

        IReadOnlyList<AuthoringDocumentSnapshot> Capture(CancellationToken cancellation = default, string withJsonFilesIn = null,
            AuthoringDocumentKind libraryKind = null)
        {
            var documents = new List<AuthoringDocumentSnapshot>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (AuthoringDocumentKind kind in libraryKind == null ? AuthoringDocumentKind.All : new[] { libraryKind })
            {
                cancellation.ThrowIfCancellationRequested();
                string library = Path.Combine(Workspace, kind.Directory);
                if (!Directory.Exists(library)) continue;
                // 每个库只遍历一次目录树：全部 JSON 的路径、修改时间与长度按所属文档目录分组，再交缓存判定复用。
                var files = new List<FileInfo>();
                foreach (FileInfo file in new DirectoryInfo(library).EnumerateFiles("*.json", SearchOption.AllDirectories))
                {
                    cancellation.ThrowIfCancellationRequested();
                    files.Add(file);
                }
                var owned = new Dictionary<string, List<FileInfo>>(StringComparer.OrdinalIgnoreCase);
                if (kind.RootFile == null)
                    foreach (string directory in Directory.EnumerateDirectories(library))
                        owned[directory] = new List<FileInfo>();
                else
                    foreach (FileInfo file in files)
                        if (string.Equals(file.Name, kind.RootFile, StringComparison.OrdinalIgnoreCase))
                            owned[file.DirectoryName] = new List<FileInfo>();
                foreach (FileInfo file in files)
                    for (string directory = file.DirectoryName; directory != null && directory.Length > library.Length;
                         directory = Path.GetDirectoryName(directory))
                        if (owned.TryGetValue(directory, out List<FileInfo> list))
                            list.Add(file);
                foreach (var document in owned.OrderBy(pair => pair.Key, StringComparer.Ordinal))
                {
                    cancellation.ThrowIfCancellationRequested();
                    seen.Add(document.Key);
                    if (withJsonFilesIn != null)
                    {
                        string directory = Path.Combine(document.Key, withJsonFilesIn);
                        if (!document.Value.Exists(file => file.DirectoryName == directory && file.Extension == ".json"))
                            continue;
                    }
                    documents.Add(m_Cache.Read(kind, Workspace, document.Key, document.Value));
                }
            }
            if (libraryKind == null) m_Cache.Retain(seen);
            return documents;
        }

        string Inside(string path)
        {
            string full = Path.GetFullPath(path);
            if (!full.StartsWith(Workspace + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException($"作者文档必须位于 {Workspace}：{path}");
            return full;
        }

        static string DocumentFile(string directory, string relative)
        {
            string path = Path.GetFullPath(Path.Combine(directory, relative));
            if (!path.StartsWith(directory + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException($"作者文件必须位于文档目录 {directory}：{relative}");
            return path;
        }
    }
}
