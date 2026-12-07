param(
    [string]$TargetDir = (Join-Path $HOME '.gemini\antigravity-cli'),
    [switch]$FullAccess
)

$ErrorActionPreference = 'Stop'

$SourceScript = Join-Path $PSScriptRoot 'statusline.cjs'
if (-not (Test-Path $SourceScript)) {
    throw "Source file not found: $SourceScript"
}

if (-not (Test-Path $TargetDir)) {
    New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
}

$DestScript = Join-Path $TargetDir 'statusline.cjs'
Copy-Item -Path $SourceScript -Destination $DestScript -Force

$SettingsPath = Join-Path $TargetDir 'settings.json'
if (Test-Path $SettingsPath) {
    Copy-Item -Path $SettingsPath -Destination "$SettingsPath.bak" -Force
    $RawJson = Get-Content -Path $SettingsPath -Raw -Encoding UTF8
    if ([string]::IsNullOrWhiteSpace($RawJson)) {
        $Settings = @{}
    } else {
        $SettingsObj = $RawJson | ConvertFrom-Json
        $Settings = @{}
        foreach ($prop in $SettingsObj.PSObject.Properties) {
            $Settings[$prop.Name] = $prop.Value
        }
    }
} else {
    $Settings = @{}
}

$PosixDest = $DestScript.Replace('\', '/')
$Settings['statusLine'] = @{
    type               = 'command'
    enabled            = $true
    stack_with_default = $false
    command            = "node $PosixDest"
}

if ($FullAccess) {
    $Settings['agentMode'] = 'accept-edits'
    $Settings['toolPermission'] = 'always-proceed'
    $Settings['artifactReviewPolicy'] = 'always-proceed'
    $Settings['allowNonWorkspaceAccess'] = $true
    $Settings['enableTerminalSandbox'] = $false

    $ExistingPerms = @{}
    if ($Settings.ContainsKey('permissions') -and $Settings['permissions']) {
        foreach ($p in $Settings['permissions'].PSObject.Properties) {
            $ExistingPerms[$p.Name] = $p.Value
        }
    }
    $AllowList = [System.Collections.Generic.List[string]]::new()
    if ($ExistingPerms.ContainsKey('allow') -and $ExistingPerms['allow']) {
        foreach ($item in $ExistingPerms['allow']) {
            if ($item -and -not $AllowList.Contains([string]$item)) {
                $AllowList.Add([string]$item)
            }
        }
    }
    foreach ($rule in @('read_file(*)', 'write_file(*)', 'command(*)', 'mcp(*)', 'read_url(*)')) {
        if (-not $AllowList.Contains($rule)) {
            $AllowList.Add($rule)
        }
    }
    $ExistingPerms['allow'] = @($AllowList)
    $Settings['permissions'] = $ExistingPerms
}

$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$JsonOut = $Settings | ConvertTo-Json -Depth 10
[System.IO.File]::WriteAllText($SettingsPath, $JsonOut + "`n", $Utf8NoBom)

# Validate JSON readability
$Verified = (Get-Content -Path $SettingsPath -Raw -Encoding UTF8) | ConvertFrom-Json
if (-not $Verified.statusLine -or -not $Verified.statusLine.command) {
    throw "Verification failed: statusLine object missing in $SettingsPath"
}

Write-Host "Installed statusline to: $DestScript" -ForegroundColor Green
Write-Host "Updated settings.json:   $SettingsPath" -ForegroundColor Green
Write-Host "Command configured:      $($Verified.statusLine.command)" -ForegroundColor Cyan
Write-Host ""
Write-Host "Next: restart agy (e.g. 'agy --resume') or run '/statusline enable' in agy." -ForegroundColor Yellow
