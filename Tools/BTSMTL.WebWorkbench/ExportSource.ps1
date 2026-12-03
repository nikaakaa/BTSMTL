param(
    [Parameter(Mandatory)][string]$OutputPath,
    [string]$Revision = 'HEAD'
)

$ErrorActionPreference = 'Stop'
$repository = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$output = [IO.Path]::GetFullPath($OutputPath, (Get-Location).Path)
$commit = git -C $repository rev-parse --verify --end-of-options "$Revision^{commit}"
if ($LASTEXITCODE -ne 0) { throw "无法解析源码修订 $Revision。" }
$timestamp = git -C $repository show --no-patch --format=%ct $commit
if ($LASTEXITCODE -ne 0) { throw "无法读取源码修订 $commit 的提交时间。" }
$entryTime = [DateTimeOffset]::FromUnixTimeSeconds([long]$timestamp)
$workRoot = [IO.Path]::GetFullPath((Join-Path $repository '.codex/tmp/workbench-source'))
$job = Join-Path $workRoot ([Guid]::NewGuid().ToString('N').Substring(0, 12))
$snapshot = Join-Path $job 'src'
$snapshotZip = Join-Path $job 'snapshot.zip'
$temporaryOutput = "$output.$([Guid]::NewGuid().ToString('N')).partial"
$temporaryRoot = Join-Path $repository '.codex/tmp/system-temp'
[IO.Directory]::CreateDirectory($job) | Out-Null
[IO.Directory]::CreateDirectory($temporaryRoot) | Out-Null
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($output)) | Out-Null
$previousTemp = $env:TEMP
$previousTmp = $env:TMP
$env:TEMP = $temporaryRoot
$env:TMP = $temporaryRoot

$files = [Collections.Generic.SortedDictionary[string, string]]::new([StringComparer]::Ordinal)
function Add-SourceFile([string]$SourcePath) {
    $relative = [IO.Path]::GetRelativePath($snapshot, $SourcePath).Replace('\', '/')
    if ($relative.StartsWith('../', [StringComparison]::Ordinal) -or [IO.Path]::IsPathRooted($relative)) {
        throw "工作台源码依赖提交范围之外的文件 $SourcePath。"
    }
    $files[$relative] = $SourcePath
}

try {
    git -c core.autocrlf=false -c core.eol=lf -C $repository archive --format=zip "--output=$snapshotZip" $commit
    if ($LASTEXITCODE -ne 0) { throw "无法读取源码修订 $commit。" }
    [IO.Compression.ZipFile]::ExtractToDirectory($snapshotZip, $snapshot)
    $workbench = Join-Path $snapshot 'Tools/BTSMTL.WebWorkbench'
    $projects = [Collections.Generic.Queue[string]]::new()
    $visited = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    $standaloneProjects = @(Get-ChildItem -LiteralPath $workbench -Directory -Filter 'Standalone*' |
        ForEach-Object { Get-ChildItem -LiteralPath $_.FullName -File -Filter '*.csproj' } |
        Select-Object -ExpandProperty FullName)
    foreach ($project in $standaloneProjects) { $projects.Enqueue($project) }
    $launchers = 0
    while ($projects.Count -gt 0) {
        $project = $projects.Dequeue()
        if (!$visited.Add($project)) { continue }
        Add-SourceFile $project
        $evaluation = @('-getItem:ProjectReference,Compile,AdditionalFiles,EmbeddedResource,Content',
            '-getProperty:MSBuildAllProjects,DirectoryBuildPropsPath,DirectoryBuildTargetsPath,NuGetLockFilePath,OutputType')
        $model = dotnet msbuild $project -nologo /nr:false /p:UseSharedCompilation=false /p:Configuration=Release @evaluation
        if ($LASTEXITCODE -ne 0) { throw "无法求出 $project 的构建输入。" }
        $inputs = ($model -join [Environment]::NewLine) | ConvertFrom-Json
        if ($project -in $standaloneProjects -and $inputs.Properties.OutputType -eq 'Exe') { $launchers++ }
        foreach ($reference in $inputs.Items.ProjectReference) {
            $projects.Enqueue($reference.FullPath)
        }
        foreach ($kind in @('Compile', 'AdditionalFiles', 'EmbeddedResource', 'Content')) {
            foreach ($item in $inputs.Items.$kind) { Add-SourceFile $item.FullPath }
        }
        $imports = @($inputs.Properties.DirectoryBuildPropsPath, $inputs.Properties.DirectoryBuildTargetsPath) +
            ($inputs.Properties.MSBuildAllProjects -split ';')
        foreach ($import in $imports) {
            if ($import -and $import.StartsWith("$snapshot$([IO.Path]::DirectorySeparatorChar)", [StringComparison]::Ordinal)) {
                Add-SourceFile $import
            }
        }
        $projectDirectory = [IO.Path]::GetDirectoryName($project)
        $lockPath = $inputs.Properties.NuGetLockFilePath
        if (!$lockPath) { $lockPath = 'packages.lock.json' }
        $lockFile = [IO.Path]::GetFullPath($lockPath, $projectDirectory)
        if ([IO.File]::Exists($lockFile)) { Add-SourceFile $lockFile }
    }

    if ($launchers -ne 1) { throw "修订 $commit 应包含一个独立工作台启动项目，实际找到 $launchers 个。" }

    foreach ($name in @('.gitattributes', '.gitignore', 'LICENSE', 'Tools/BTSMTL.WebWorkbench/Start.ps1',
        'Tools/BTSMTL.WebWorkbench/.gitignore', 'Tools/BTSMTL.WebWorkbench/README.md', 'Tools/BTSMTL.WebWorkbench/API.md')) {
        Add-SourceFile (Join-Path $snapshot $name)
    }
    foreach ($directory in @('web', 'Examples')) {
        foreach ($file in Get-ChildItem -LiteralPath (Join-Path $workbench $directory) -File -Recurse -Force) {
            Add-SourceFile $file.FullName
        }
    }
    $files['README.md'] = Join-Path $snapshot 'WORKBENCH.md'

    $archive = [IO.Compression.ZipFile]::Open($temporaryOutput, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in $files.GetEnumerator()) {
            $entry = $archive.CreateEntry($file.Key)
            $entry.LastWriteTime = $entryTime
            $target = $entry.Open()
            try {
                $source = [IO.File]::OpenRead($file.Value)
                try { $source.CopyTo($target) }
                finally { $source.Dispose() }
            } finally { $target.Dispose() }
        }
        $revisionEntry = $archive.CreateEntry('SOURCE_REVISION')
        $revisionEntry.LastWriteTime = $entryTime
        $writer = [IO.StreamWriter]::new($revisionEntry.Open(), [Text.UTF8Encoding]::new($false))
        try { $writer.Write($commit + [char]10) }
        finally { $writer.Dispose() }
    } finally {
        $archive.Dispose()
    }
    [IO.File]::Move($temporaryOutput, $output)
    [pscustomobject]@{ Revision = $commit; OutputPath = $output; FileCount = $files.Count + 1 }
} finally {
    $env:TEMP = $previousTemp
    $env:TMP = $previousTmp
    [IO.File]::Delete($temporaryOutput)
    $resolvedJob = (Resolve-Path -LiteralPath $job).ProviderPath
    $resolvedRoot = (Resolve-Path -LiteralPath $workRoot).ProviderPath
    if ([IO.Path]::GetDirectoryName($resolvedJob) -eq $resolvedRoot) {
        Remove-Item -LiteralPath $resolvedJob -Recurse -Force
    }
}
