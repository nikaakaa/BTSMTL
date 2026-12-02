param(
    [string]$AnimationLibrary,
    [int]$Port = 5367,
    [string]$Workspace = (Join-Path $PSScriptRoot 'Examples')
)

$ErrorActionPreference = 'Stop'
$invocationDirectory = (Get-Location).ProviderPath
$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$processTemp = Join-Path $repositoryRoot '.codex/tmp/system-temp'
$buildArtifacts = Join-Path $repositoryRoot '.codex/tmp/web-workbench/build'
New-Item -ItemType Directory -Force -Path $processTemp | Out-Null
$previousTemp = $env:TEMP
$previousTmp = $env:TMP
$env:TEMP = $processTemp
$env:TMP = $processTemp

try {
    # 网页前端：安装依赖、类型检查、构建到 wwwroot；任一步失败即停止，不用旧产物启动宿主。
    Push-Location (Join-Path $PSScriptRoot 'web')
    try {
        npm ci --ignore-scripts --no-audit --no-fund --cache (Join-Path $repositoryRoot '.codex/tmp/web-workbench/npm-cache')
        if ($LASTEXITCODE -ne 0) { throw '网页依赖安装失败，服务未启动。' }
        npm run build
        if ($LASTEXITCODE -ne 0) { throw '网页前端构建失败，服务未启动。' }
    } finally {
        Pop-Location
    }
    try {
        dotnet build (Join-Path $PSScriptRoot 'StandaloneApp/BTSMTL.WebWorkbench.StandaloneApp.csproj') --configuration Release --disable-build-servers /nr:false /p:UseSharedCompilation=false /p:RestoreLockedMode=true /m:1 /p:UseArtifactsOutput=true "/p:ArtifactsPath=$buildArtifacts"
        $buildExit = $LASTEXITCODE
    } finally {
        dotnet build-server shutdown
    }
    if ($buildExit -ne 0) {
        throw '网页工作台编译失败，服务未启动。'
    }
    $serviceArguments = @('--urls', "http://127.0.0.1:$Port", '--contentRoot', $PSScriptRoot,
        '--Workspace', [IO.Path]::GetFullPath($Workspace, $invocationDirectory))
    if ($AnimationLibrary) { $serviceArguments += @('--AnimationLibrary', [IO.Path]::GetFullPath($AnimationLibrary, $invocationDirectory)) }
    dotnet (Join-Path $buildArtifacts 'bin/BTSMTL.WebWorkbench.StandaloneApp/release/BTSMTL.WebWorkbench.StandaloneApp.dll') @serviceArguments
    if ($LASTEXITCODE -ne 0) {
        throw '网页工作台服务退出，原因见上方日志。'
    }
} finally {
    $env:TEMP = $previousTemp
    $env:TMP = $previousTmp
}
