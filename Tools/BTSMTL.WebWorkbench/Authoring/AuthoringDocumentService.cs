using System.Diagnostics;
using BTSMTL.Authoring.Graph;
using BTSMTL.Authoring.Workspace;
using BTSMTL.Graphs;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

public sealed record AuthoringVariablesDraft(AuthoringDocumentEditingView EditingView, JObject Result);

// 作者文档的列表、打开、编辑视图、保存与变量声明编辑；文档类型与保存规范化由项目文档适配提供。
public sealed class AuthoringDocumentService
{
    readonly AuthoringDocumentRepository m_Documents;

    public AuthoringDocumentService(string workspace, IAuthoringDocumentAdapter adapter,
        Action<IReadOnlyList<AuthoringDocumentSnapshot>, IReadOnlyList<AuthoringDocumentSnapshot>,
            IReadOnlyList<AuthoringDocumentWrite>>? validateEdit = null)
    {
        Adapter = adapter;
        m_Documents = new AuthoringDocumentRepository(workspace, adapter.DeclaredElements, validateEdit);
    }

    public IAuthoringDocumentAdapter Adapter { get; }
    public AuthoringDocumentRepository Repository => m_Documents;
    public string Workspace => m_Documents.Workspace;

    public JObject Types() => new()
    {
        ["types"] = new JArray(Adapter.DocumentTypes.Select(type => new JObject
        {
            ["id"] = type.Id, ["displayName"] = type.DisplayName, ["rootType"] = type.RootType?.FullName,
            ["directory"] = type.Directory, ["rootFile"] = type.RootFile,
            ["deleteThroughPublication"] = type.DeleteThroughPublication
        }))
    };

    public async Task<JObject> List(string? kind = null)
    {
        IReadOnlyList<AuthoringDocumentSnapshot> documents = await m_Documents.Read();
        return new JObject
        {
            ["success"] = true,
            ["documents"] = new JArray(documents.Where(document => kind == null || document.Kind.Id == kind)
                .Select(document => Describe(document, false)))
        };
    }

    public async Task<JObject> Open(string documentPath, string? revision = null, TimeSpan wait = default,
        CancellationToken cancellation = default)
    {
        AuthoringDocumentSnapshot document = await WaitForChange(() => m_Documents.Open(documentPath),
            current => current.Revision != revision, wait, cancellation);
        return document.Revision == revision
            ? new JObject { ["success"] = true, ["changed"] = false, ["revision"] = revision }
            : new JObject { ["success"] = true, ["document"] = Describe(document, true) };
    }

    public async Task<JObject> Changes(AuthoringDocumentWatch[] watches, TimeSpan wait, CancellationToken cancellation)
    {
        var revisions = new Dictionary<string, string?>(StringComparer.Ordinal);
        var contentRevisions = new Dictionary<string, string?>(StringComparer.Ordinal);
        foreach (AuthoringDocumentWatch watch in watches)
        {
            AddRevision(revisions, watch);
            if (watch.IncludeContent)
                AddRevision(contentRevisions, watch);
        }
        var changed = await WaitForChange(() => m_Documents.ReadChanges(revisions),
            current => current.Count > 0 || revisions.Count == 0, wait, cancellation);
        return new JObject
        {
            ["success"] = true,
            ["changes"] = new JArray(changed.Select(item =>
            {
                var change = new JObject { ["documentPath"] = item.Key, ["revision"] = item.Value?.Revision ?? "" };
                if (item.Value != null && contentRevisions.TryGetValue(item.Key, out string? revision) && item.Value.Revision != revision)
                    change["document"] = Describe(item.Value, true);
                return change;
            }))
        };

        static void AddRevision(Dictionary<string, string?> revisions, AuthoringDocumentWatch watch)
        {
            if (!revisions.TryAdd(watch.DocumentPath, watch.Revision) && revisions[watch.DocumentPath] != watch.Revision)
                revisions[watch.DocumentPath] = null;
        }
    }

    static async Task<T> WaitForChange<T>(Func<Task<T>> read, Func<T, bool> changed, TimeSpan wait,
        CancellationToken cancellation)
    {
        var elapsed = Stopwatch.StartNew();
        while (true)
        {
            T current = await read();
            if (changed(current) || elapsed.Elapsed >= wait)
                return current;
            await Task.Delay(250, cancellation);
        }
    }

    public async Task<JObject> Elements(string? kind = null)
    {
        IReadOnlyList<AuthoringDocumentSnapshot> documents = await m_Documents.Read();
        return new JObject { ["success"] = true, ["elements"] = Elements(documents, kind) };
    }

    public async Task<JObject> ReferenceElements(AuthoringDocumentEditingView request, string contentDomain)
    {
        IReadOnlyList<AuthoringDocumentSnapshot> view = await Capture(request);
        return new JObject { ["success"] = true, ["elements"] = Elements(view, null, contentDomain) };
    }

    public async Task<IReadOnlyList<AuthoringDocumentSnapshot>> Capture(AuthoringDocumentEditingView? request) =>
        request == null ? await m_Documents.Read() : m_Documents.EditingView(await m_Documents.Read(), Writes(request));

    public async Task<JObject> EditingView(AuthoringDocumentEditingView request)
    {
        AuthoringDocumentWrite[] writes = Writes(request);
        IReadOnlyList<AuthoringDocumentSnapshot> documents = m_Documents.EditingView(await m_Documents.Read(), writes);
        return View(documents, writes);
    }

    public async Task<JObject> Save(AuthoringDocumentEditingView request)
    {
        var (documents, writes) = await m_Documents.Save(Writes(request), Reads(request), (captured, requested) =>
        {
            AuthoringDocumentWrite[] planned = Adapter.PrepareSave(Workspace, requested, captured, request);
            return (planned, planned);
        });
        return DocumentReceipts(documents, writes);
    }

    public async Task<JObject> Save(AuthoringDocumentEditingView request,
        Func<IReadOnlyList<AuthoringDocumentSnapshot>, IReadOnlyList<AuthoringDocumentSnapshot>,
            IReadOnlyList<AuthoringDocumentWrite>, IReadOnlyList<AuthoringDocumentWrite>> plan)
    {
        IReadOnlyList<AuthoringDocumentWrite> writes = Writes(request);
        IReadOnlyList<AuthoringDocumentSnapshot> documents = await m_Documents.Save(writes, Reads(request),
            (captured, view, requested) => writes = plan(captured, view, requested));
        return DocumentReceipts(documents, writes);
    }

    public static string NormalizeGraphFile(AuthoringDocumentSnapshot? saved, string file, string content)
    {
        string? previous = saved?.Files.GetValueOrDefault(file);
        if (previous == content)
            return content;
        JObject edited = AuthoringJsonText.Parse(content);
        BtsmtlGraphDocument graph = BtsmtlGraphDocumentJson.Read(previous is null ? edited : saved!.Read(file));
        if (previous is not null)
            graph.Replace(edited);
        return AuthoringJsonText.Text(BtsmtlGraphDocumentJson.Write(graph));
    }

    public async Task<JObject> Variables(string ownerId, AuthoringDocumentEditingView request)
    {
        IReadOnlyList<AuthoringDocumentSnapshot> view = await Capture(request);
        AuthoringDocumentSnapshot owner = VariablesOwner(view, ownerId);
        var declarations = BtsmtlGraphVariableDeclarationsJson.Read(owner.Root);
        JToken choices = Adapter.VariableTypeChoices();
        return new JObject
        {
            ["success"] = true, ["document"] = Describe(owner, false),
            ["value"] = BtsmtlGraphVariableDeclarationsJson.Write(declarations),
            ["choices"] = choices, ["existingTypes"] = AuthoringVariableChoices.DescribeExistingTypes(declarations, choices)
        };
    }

    public async Task<AuthoringVariablesDraft> MutateVariables(string ownerId, AuthoringDocumentEditingView request,
        Action<BtsmtlGraphVariableDeclarations> mutate)
    {
        IReadOnlyList<AuthoringDocumentSnapshot> captured = await m_Documents.Read();
        IReadOnlyList<AuthoringDocumentSnapshot> view = m_Documents.EditingView(captured, Writes(request));
        AuthoringDocumentSnapshot owner = VariablesOwner(view, ownerId);
        var variables = BtsmtlGraphVariableDeclarationsJson.Read(owner.Root);
        string revision = variables.Revision;
        mutate(variables);
        JObject value = BtsmtlGraphVariableDeclarationsJson.Write(variables);
        AuthoringDocumentEditingView edited = request;
        if (variables.Revision != revision)
        {
            var files = owner.Files.ToDictionary(file => file.Key, file => file.Value, StringComparer.Ordinal);
            files[owner.Kind.RootFile] = AuthoringJsonText.Text(value);
            AuthoringDocumentEdit? previous = request.Writes.SingleOrDefault(write => write.DocumentPath == owner.DocumentPath);
            var replacement = new AuthoringDocumentEdit(owner.Kind.Id, owner.DocumentPath,
                previous == null ? captured.Single(document => document.DocumentPath == owner.DocumentPath).Revision
                    : previous.ExpectedRevision, files);
            edited = request with
            {
                Writes = request.Writes.Where(write => write.DocumentPath != owner.DocumentPath).Append(replacement).ToArray()
            };
        }
        AuthoringDocumentWrite[] writes = Writes(edited);
        IReadOnlyList<AuthoringDocumentSnapshot> finalView = m_Documents.EditingView(captured, writes);
        JObject result = DocumentReceipts(finalView, writes);
        result["document"] = Describe(finalView.Single(document => document.DocumentPath == owner.DocumentPath), false);
        result["value"] = value;
        return new AuthoringVariablesDraft(edited, result);
    }

    static AuthoringDocumentSnapshot VariablesOwner(IReadOnlyList<AuthoringDocumentSnapshot> view, string ownerId) =>
        view.Single(document => document.Kind == AuthoringDocumentKind.Variables && document.Identity == ownerId);

    public static AuthoringDocumentReadRevision[] GraphDependencies(IReadOnlyList<AuthoringDocumentSnapshot> view,
        IEnumerable<string?> variableOwners, IEnumerable<AuthoringDocumentSnapshot> related, AuthoringDocumentEditingView? editingView)
    {
        var owners = variableOwners.ToHashSet(StringComparer.Ordinal);
        var drafts = (editingView?.Writes ?? []).ToDictionary(write => write.DocumentPath,
            write => write.ExpectedRevision, StringComparer.Ordinal);
        return related.Concat(view.Where(document => document.Kind == AuthoringDocumentKind.Variables && owners.Contains(document.Identity)))
            .DistinctBy(document => document.DocumentPath, StringComparer.Ordinal)
            .OrderBy(document => document.DocumentPath, StringComparer.Ordinal)
            .Select(document => new AuthoringDocumentReadRevision(document.DocumentPath,
                drafts.GetValueOrDefault(document.DocumentPath, document.Revision))).ToArray();
    }

    public AuthoringDocumentRead[] Reads(AuthoringDocumentEditingView request) => request.Reads.Select(read =>
        new AuthoringDocumentRead(DirectoryPath(read.DocumentPath), read.Revision)).ToArray();

    public AuthoringDocumentWrite[] Writes(AuthoringDocumentEditingView request) => request.Writes
        .Select(write =>
        {
            AuthoringDocumentKind kind = AuthoringDocumentKind.All.Single(kind => kind.Id == write.Kind);
            if (write.Deleted && Adapter.DocumentTypes.Any(type => type.Id == kind.Id && type.DeleteThroughPublication))
                throw new ArgumentException($"文档「{write.DocumentPath}」需要通过 /api/authoring/documents/delete 删除。");
            string directory = DirectoryPath(write.DocumentPath);
            return write.Deleted ? AuthoringDocumentWrite.Delete(kind, directory, write.ExpectedRevision)
                : new AuthoringDocumentWrite(kind, directory, write.ExpectedRevision, write.Files);
        }).ToArray();

    public string DirectoryPath(string documentPath) => Path.GetFullPath(Path.Combine(m_Documents.Workspace, documentPath));

    JObject View(IReadOnlyList<AuthoringDocumentSnapshot> documents, IReadOnlyList<AuthoringDocumentWrite> writes)
    {
        JObject view = DocumentReceipts(documents, writes);
        view["elements"] = Elements(documents, null);
        return view;
    }

    JObject DocumentReceipts(IReadOnlyList<AuthoringDocumentSnapshot> documents, IReadOnlyList<AuthoringDocumentWrite> writes)
    {
        var written = writes.Select(write => write.DirectoryPath).ToHashSet(StringComparer.OrdinalIgnoreCase);
        return new JObject { ["success"] = true,
            ["documents"] = new JArray(documents.Where(document => written.Contains(document.DirectoryPath))
                .Select(document => Describe(document, true))) };
    }

    public JArray Elements(IReadOnlyList<AuthoringDocumentSnapshot> documents, string? kind, string? contentDomain = null) =>
        new(m_Documents.Elements(documents, contentDomain).Where(element => kind == null || element.Kind == kind).Select(Describe));

    public static JObject Describe(AuthoringDocumentElement element) => new()
    {
        // 作者看到的名称取内容自身的 m_Name；身份是目录哈希，只在内容没有名称时显示。
        ["kind"] = element.Kind, ["identity"] = element.Identity,
        ["name"] = element.Value["m_Name"]?.Value<string>() ?? element.Identity,
        ["contentDomain"] = element.ContentDomain, ["sourceIdentity"] = element.SourceIdentity,
        ["documentPath"] = element.Owner.DocumentPath, ["relativePath"] = element.RelativePath,
        ["jsonPath"] = element.JsonPath, ["revision"] = element.Owner.Revision,
        ["authoringType"] = element.AuthoringType?.FullName
    };

    public JObject Describe(AuthoringDocumentSnapshot document, bool content) => Describe(document, content, Adapter);

    public static JObject Describe(AuthoringDocumentSnapshot document, bool content, IAuthoringDocumentAdapter adapter)
    {
        var result = new JObject
        {
            // 作者看到的名称取根文件的名称（图文档为 name）；没有名称的文档用目录名。
            ["kind"] = document.Kind.Id, ["identity"] = document.Identity,
            ["name"] = (string?)document.Root?["m_Name"] ?? (string?)document.Root?["name"] ?? Path.GetFileName(document.DocumentPath),
            ["documentPath"] = document.DocumentPath, ["rootFile"] = document.Kind.RootFile,
            ["revision"] = document.Revision, ["sourceIdentity"] = document.SourceIdentity,
            ["contentDomain"] = document.ContentDomain, ["scope"] = document.Scope
        };
        if (adapter.AuthoringType(document) is { } authoringType)
        {
            result["authoringType"] = authoringType.FullName;
            result["roles"] = JObject.FromObject(adapter.StorageRoles(authoringType));
            // 存储形状只随正文给出，供读写该文档的调用方使用；目录列表只列身份与修订。
            if (content && adapter.StorageShape(authoringType) is { } shape)
                result["storageShape"] = shape;
        }
        else result["roles"] = new JObject();
        if (content)
            result["files"] = new JObject(document.Files.OrderBy(file => file.Key, StringComparer.Ordinal)
                .Select(file => new JProperty(file.Key, file.Value)));
        return result;
    }
}
