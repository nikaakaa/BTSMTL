param(
    [Parameter(Mandatory)][string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'

function Restore-WebDependencies([string]$CacheDirectory, [string]$Receipt) {
    $nodeIdentity = node -p 'JSON.stringify([process.platform, process.arch, process.version])'
    if ($LASTEXITCODE -ne 0) { throw '无法读取网页构建所用的 Node.js 版本。' }
    $npmVersion = npm --version
    if ($LASTEXITCODE -ne 0) { throw '无法读取网页构建所用的 npm 版本。' }

    $installOptions = @('--ignore-scripts', '--no-audit', '--no-fund',
        '--include=dev', '--include=optional', '--include=peer', '--cache', $CacheDirectory)
    $npmConfig = npm config list --json @installOptions
    if ($LASTEXITCODE -ne 0) { throw '无法读取网页依赖安装所用的 npm 配置。' }
    $effectiveConfig = ConvertFrom-Json -InputObject ($npmConfig -join [char]10) -AsHashtable
    $orderedConfig = [Collections.Generic.SortedDictionary[string, object]]::new([StringComparer]::Ordinal)
    foreach ($setting in $effectiveConfig.GetEnumerator()) {
        $orderedConfig.Add($setting.Key, $setting.Value)
    }
    $configJson = ConvertTo-Json -InputObject $orderedConfig -Depth 8 -Compress
    $configHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($configJson)))
    $inputHashes = (Get-FileHash -LiteralPath 'package.json', 'package-lock.json' -Algorithm SHA256).Hash
    $inputsIdentity = @('built', $nodeIdentity, $npmVersion, $configHash) + $inputHashes -join '|'
    $installedLock = 'node_modules/.package-lock.json'
    if ((Test-Path -LiteralPath $Receipt -PathType Leaf) -and (Test-Path -LiteralPath $installedLock -PathType Leaf)) {
        $installedHash = (Get-FileHash -LiteralPath $installedLock -Algorithm SHA256).Hash
        if ((Get-Content -LiteralPath $Receipt -Encoding UTF8 -Raw) -ceq "$inputsIdentity|$installedHash") {
            Write-Host '网页依赖与锁文件一致，沿用已安装依赖。'
            return
        }
    }

    npm ci @installOptions | Out-Host
    if ($LASTEXITCODE -ne 0) { throw '网页依赖安装失败，服务未启动。' }
    $installedHash = (Get-FileHash -LiteralPath $installedLock -Algorithm SHA256).Hash
    return "$inputsIdentity|$installedHash"
}

$output = [IO.Path]::GetFullPath($OutputDirectory, (Get-Location).ProviderPath)
$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$artifacts = Join-Path $repositoryRoot '.codex/tmp/web-workbench'
$processTemp = Join-Path $repositoryRoot '.codex/tmp/system-temp'
[IO.Directory]::CreateDirectory($processTemp) | Out-Null
$buildLocation = if ($IsWindows) { $artifacts.ToUpperInvariant() } else { $artifacts }
$buildIdentity = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($buildLocation)))
$webGate = [Threading.Mutex]::new($false, "BTSMTL.WebWorkbench.Web.$buildIdentity")
$previousTemp = $env:TEMP
$previousTmp = $env:TMP
$previousWebOutput = $env:BTSMTL_WORKBENCH_OUT

try {
    try {
        $webGate.WaitOne() | Out-Null
    } catch [Threading.AbandonedMutexException] {
        # 上一次构建被中断，当前构建已取得锁。
    }
    try {
        $env:TEMP = $processTemp
        $env:TMP = $processTemp
        $env:BTSMTL_WORKBENCH_OUT = $output
        Push-Location -LiteralPath (Join-Path $PSScriptRoot 'web')
        try {
            $receipt = 'node_modules/.btsmtl-workbench-install'
            $newReceipt = Restore-WebDependencies (Join-Path $artifacts 'npm-cache') $receipt
            npm run build
            if ($LASTEXITCODE -ne 0) { throw '网页前端构建失败。' }
            if ($newReceipt) {
                Set-Content -LiteralPath $receipt -Encoding UTF8 -NoNewline -Value $newReceipt
            }
        } finally {
            Pop-Location
        }
    } finally {
        $webGate.ReleaseMutex()
    }
} finally {
    $webGate.Dispose()
    $env:TEMP = $previousTemp
    $env:TMP = $previousTmp
    $env:BTSMTL_WORKBENCH_OUT = $previousWebOutput
}
