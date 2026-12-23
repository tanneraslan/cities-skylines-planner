# Build from a reviewed Git tree. No untracked workspace files enter the package.
[CmdletBinding()]
param([switch]$Offline,[switch]$Staged)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$version = '24.22.3'
$sha = 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f'
$node = "node-v$version-win-x64"
$cache = Join-Path $root '.local'
$zip = Join-Path $cache "$node.zip"
$tree = if ($Staged) {git write-tree} else {git rev-parse 'HEAD^{tree}'}
if ($LASTEXITCODE -ne 0 -or $tree -notmatch '^[a-f0-9]{40}$') { throw 'Build requires a Git source tree.' }
$work = Join-Path $cache ("pack-" + [Guid]::NewGuid().ToString('N').Substring(0,8))
$target = Join-Path $work 'City Planner'
$null = New-Item -ItemType Directory -Path $target -Force
if (-not (Test-Path -LiteralPath $zip)) {
    if ($Offline) { throw "Missing verified runtime archive $node.zip." }
    Invoke-WebRequest -Uri "https://nodejs.org/dist/v$version/$node.zip" -OutFile $zip
}
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash -ne $sha) { throw 'Unexpected Node archive digest.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$source = Join-Path $work 'source.zip'
git archive --format=zip "--output=$source" $tree
if ($LASTEXITCODE -ne 0) { throw 'Git archive failed.' }
[IO.Compression.ZipFile]::ExtractToDirectory($source,$target)
$runtime = Join-Path $target 'runtime'
$null = New-Item -ItemType Directory -Path $runtime
$bundle = [IO.Compression.ZipFile]::OpenRead($zip)
try {
    foreach ($file in 'node.exe','LICENSE') {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($bundle.GetEntry("$node/$file"),(Join-Path $runtime $file))
    }
} finally { $bundle.Dispose() }
Push-Location -LiteralPath $target
try {
    $flags = @('install','--prod','--ignore-scripts','--frozen-lockfile','--config.node-linker=hoisted')
    if ($Offline) { $flags += '--offline' }
    & pnpm @flags
    if ($LASTEXITCODE -ne 0) {throw 'Production dependency install failed.'}
    & '.\Launch Planner.cmd' --check
    if ($LASTEXITCODE -ne 0) {throw 'Windows launcher preflight failed.'}
    & '.\runtime\node.exe' --input-type=module -e "await import('@modelcontextprotocol/sdk/server/mcp.js')"
    if ($LASTEXITCODE -ne 0) {throw 'Bundled MCP dependency is missing.'}
} finally { Pop-Location }
$dist = Join-Path $root 'dist'
$null = New-Item -ItemType Directory -Path $dist -Force
$output = Join-Path $dist ('City-Planner-win-x64-' + $tree.Substring(0,8) + '.zip')
$artifact = [IO.Compression.ZipFile]::Open((Join-Path $work 'build.zip'),'Create')
try {
    foreach ($item in (Get-ChildItem -LiteralPath $target -Recurse -File -Force)) {
        $path = $item.FullName.Substring($target.Length + 1).Replace('\','/')
        if ($path -match '^node_modules/\.') { continue }
        if ($path -match '(^|/)(\.local|\.codex|\.git|\.env)(/|$)|\.(cok|bin|sqlite|db|cs2map|plan\.json|zip)$') {throw "Private or unexpected file: $path"}
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Symlink found in package.'}
        $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($artifact,$item.FullName,"City Planner/$path",'Optimal')
    }
} finally { $artifact.Dispose() }
Copy-Item -LiteralPath (Join-Path $work 'build.zip') -Destination $output
Get-FileHash -LiteralPath $output -Algorithm SHA256 | Format-List
Write-Output "Staging folder retained for inspection: $work"
