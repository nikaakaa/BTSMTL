param(
    [string]$AnimationLibrary,
    [int]$Port = 5367,
    [string]$Workspace = (Join-Path $PSScriptRoot 'Examples')
)

$ErrorActionPreference = 'Stop'

function Restore-WebDependencies([string]$CacheDirectory) {
    $nodeIdentity = node -p 'JSON.stringify([process.platform, process.arch, process.version])'
    if ($LASTEXITCODE -ne 0) { throw '无法读取网页构建所用的 Node.js 版本。' }
    $npmVersion = npm --version
    if ($LASTEXITCODE -ne 0) { throw '无法读取网页构建所用的 npm 版本。' }

    $installOptions = @('--ignore-scripts', '--no-audit', '--no-fund',
        '--include=dev', '--include=optional', '--include=peer', '--cache', $CacheDirectory)
    $npmConfig = npm config list --json @installOptions
    if ($LASTEXITCODE -ne 0) { throw '无法读取网页依赖安装所用的 npm 配置。' }
    $configHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($npmConfig -join [char]10)))
    $inputHashes = (Get-FileHash -LiteralPath 'package.json', 'package-lock.json' -Algorithm SHA256).Hash
    $inputsIdentity = @($nodeIdentity, $npmVersion, $configHash) + $inputHashes -join '|'
    $installedLock = 'node_modules/.package-lock.json'
    $receipt = 'node_modules/.btsmtl-workbench-install'
    if ((Test-Path -LiteralPath $receipt -PathType Leaf) -and (Test-Path -LiteralPath $installedLock -PathType Leaf)) {
        $installedHash = (Get-FileHash -LiteralPath $installedLock -Algorithm SHA256).Hash
        if ((Get-Content -LiteralPath $receipt -Encoding UTF8 -Raw) -ceq "$inputsIdentity|$installedHash") {
            Write-Host '网页依赖与锁文件一致，沿用已安装依赖。'
            return
        }
    }

    npm ci @installOptions
    if ($LASTEXITCODE -ne 0) { throw '网页依赖安装失败，服务未启动。' }
    $installedHash = (Get-FileHash -LiteralPath $installedLock -Algorithm SHA256).Hash
    Set-Content -LiteralPath $receipt -Encoding UTF8 -NoNewline -Value "$inputsIdentity|$installedHash"
}

$invocationDirectory = (Get-Location).ProviderPath
$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$processTemp = Join-Path $repositoryRoot '.codex/tmp/system-temp'
$artifacts = Join-Path $repositoryRoot '.codex/tmp/web-workbench'
$buildArtifacts = Join-Path $artifacts 'build'
$sessions = Join-Path $artifacts 'sessions'
$session = [IO.Directory]::CreateDirectory((Join-Path $sessions ([Guid]::NewGuid().ToString('N')))).FullName
$webRoot = Join-Path $session 'wwwroot'
$application = Join-Path $session 'app'
$buildLocation = if ($IsWindows) { $artifacts.ToUpperInvariant() } else { $artifacts }
$buildIdentity = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($buildLocation)))
$buildGate = [Threading.Mutex]::new($false, "BTSMTL.WebWorkbench.Build.$buildIdentity")
New-Item -ItemType Directory -Force -Path $processTemp | Out-Null
$previousTemp = $env:TEMP
$previousTmp = $env:TMP
$env:TEMP = $processTemp
$env:TMP = $processTemp

try {
    try {
        $buildGate.WaitOne() | Out-Null
    } catch [Threading.AbandonedMutexException] {
        # 上一次构建被中断，当前启动已取得构建锁。
    }
    try {
        $previousWebOutput = $env:BTSMTL_WORKBENCH_OUT
        Push-Location (Join-Path $PSScriptRoot 'web')
        try {
            Restore-WebDependencies (Join-Path $artifacts 'npm-cache')
            $env:BTSMTL_WORKBENCH_OUT = $webRoot
            npm run build
            if ($LASTEXITCODE -ne 0) { throw '网页前端构建失败，服务未启动。' }
        } finally {
            $env:BTSMTL_WORKBENCH_OUT = $previousWebOutput
            Pop-Location
        }
        try {
            dotnet build (Join-Path $PSScriptRoot 'StandaloneApp/BTSMTL.WebWorkbench.StandaloneApp.csproj') --configuration Release --disable-build-servers /nr:false /p:UseSharedCompilation=false /p:RestoreLockedMode=true /m:1 /p:UseArtifactsOutput=true "/p:ArtifactsPath=$buildArtifacts"
            $buildExit = $LASTEXITCODE
        } finally {
            dotnet build-server shutdown
        }
        if ($buildExit -ne 0) { throw '网页工作台编译失败，服务未启动。' }
        $builtApp = Join-Path $buildArtifacts 'bin/BTSMTL.WebWorkbench.StandaloneApp/release'
        Copy-Item -LiteralPath $builtApp -Destination $application -Recurse
    } finally {
        $buildGate.ReleaseMutex()
    }
    $serviceArguments = @('--urls', "http://127.0.0.1:$Port", '--contentRoot', $PSScriptRoot, '--webroot', $webRoot,
        '--Workspace', [IO.Path]::GetFullPath($Workspace, $invocationDirectory))
    if ($AnimationLibrary) { $serviceArguments += @('--AnimationLibrary', [IO.Path]::GetFullPath($AnimationLibrary, $invocationDirectory)) }
    dotnet (Join-Path $application 'BTSMTL.WebWorkbench.StandaloneApp.dll') @serviceArguments
    if ($LASTEXITCODE -ne 0) {
        throw '网页工作台服务退出，原因见上方日志。'
    }
} finally {
    $buildGate.Dispose()
    $env:TEMP = $previousTemp
    $env:TMP = $previousTmp
    $resolvedSession = Get-Item -LiteralPath $session
    $resolvedSessions = Get-Item -LiteralPath $sessions
    if ($resolvedSession.Parent.FullName -ne $resolvedSessions.FullName -or $resolvedSession.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
        throw "工作台会话目录不属于启动产物目录，无法清理 $session。"
    }
    Remove-Item -LiteralPath $resolvedSession.FullName -Recurse -Force
}
