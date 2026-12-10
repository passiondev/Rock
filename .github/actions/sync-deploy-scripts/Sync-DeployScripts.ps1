<#
.SYNOPSIS
    Auto-publishes changed deployment scripts to a VM's GCS bootstrap prefix
    immediately before queueing a deploy command.

.DESCRIPTION
    Connect-srv-prod and connect-srv-test run Invoke-PrEnvironmentCommandQueue.ps1,
    whose Invoke-CommandQueuePass refreshes C:\RockDeploy\*.ps1 from the VM's
    bootstrap prefix BEFORE dispatching any queued command. Historically, those
    prefixes were only updated when someone remembered to run a manual bootstrap
    workflow, allowing merged fixes in Deployment/PrTestEnvironments/*.ps1 (such
    as Blue/Green zero-downtime hot-swap fixes) to sit inert on the VM across
    production deploys.

    Running this action inside env-deploy-command.yml (which already sits behind
    the `production` GitHub environment approval gate for `commands-prod`) closes
    that gap automatically while enforcing four strict invariants:

      1. Dry-run invariance: InPlace dry runs (apply != true) never touch GCS.
      2. Queue <-> Prefix isolation: commands-prod may only write
         pr-environments/bootstrap/prod/; non-prod queues may only write
         pr-environments/bootstrap/latest/.
      3. Branch provenance: productionBranch is read from
         .github/pr-test-environments.json on the repository's default branch via
         the GitHub API (never from the local checkout). Prod only publishes from
         exact equality with productionBranch; staging only publishes from
         productionBranch or defaultBranch (never an unmerged feature branch).
      4. Syntax & Content-Type safety: every *.ps1 file is parse-checked with
         PowerShell's AST parser before any upload, and uploads always set
         Content-Type:text/plain; charset=utf-8 so Read-GcsObjectText on Windows
         never receives application/octet-stream bytes.
#>

[CmdletBinding()]
param()

Set-StrictMode -Version Latest

function Resolve-SyncBootstrapPrefix {
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory = $true)][string]$BootstrapPrefix
    )

    $normalized = $BootstrapPrefix.Trim()
    if (-not $normalized.EndsWith('/')) {
        $normalized = "$normalized/"
    }

    if ($normalized -notin @('pr-environments/bootstrap/prod/', 'pr-environments/bootstrap/latest/')) {
        throw "BootstrapPrefix must be 'pr-environments/bootstrap/prod/' or 'pr-environments/bootstrap/latest/': '$BootstrapPrefix'."
    }

    return $normalized
}

function Get-SyncNormalizedHash {
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory = $true)][string]$Path)

    $text = [System.IO.File]::ReadAllText($Path).Replace("`r`n", "`n")
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($text)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        return [System.BitConverter]::ToString($sha.ComputeHash($bytes)).Replace("-", "")
    }
    finally {
        $sha.Dispose()
    }
}

function Test-SyncAllowed {
    <#
    .SYNOPSIS
        Decides whether auto-publishing deploy scripts is permitted for this run.
    .OUTPUTS
        Ordered dictionary with Allowed ([bool]), Reason ([string]), and
        BootstrapPrefix ([string]). Throws on queue/prefix isolation violations.
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory = $true)][string]$QueueName,
        [Parameter(Mandatory = $true)][string]$BootstrapPrefix,
        [Parameter(Mandatory = $true)][AllowEmptyString()][string]$Mode,
        [Parameter(Mandatory = $true)][AllowEmptyString()][string]$Apply,
        [Parameter(Mandatory = $true)][AllowEmptyString()][string]$RefName,
        [Parameter(Mandatory = $true)][AllowEmptyString()][string]$ProductionBranch,
        [Parameter(Mandatory = $true)][AllowEmptyString()][string]$DefaultBranch
    )

    $resolvedPrefix = Resolve-SyncBootstrapPrefix -BootstrapPrefix $BootstrapPrefix

    # Enforce strict queue <-> prefix isolation so staging can never publish to
    # bootstrap/prod/ and production can never publish to bootstrap/latest/.
    if ($QueueName -eq 'commands-prod' -and $resolvedPrefix -ne 'pr-environments/bootstrap/prod/') {
        throw "Queue 'commands-prod' may only publish to 'pr-environments/bootstrap/prod/', got '$resolvedPrefix'."
    }
    if ($QueueName -ne 'commands-prod' -and $resolvedPrefix -eq 'pr-environments/bootstrap/prod/') {
        throw "Non-production queue '$QueueName' is forbidden from publishing to 'pr-environments/bootstrap/prod/'."
    }

    if ($Mode -eq 'InPlace' -and $Apply -ne 'true') {
        return [ordered]@{
            Allowed         = $false
            Reason          = "InPlace dry run (apply=$Apply) -- skipping script publish so nothing changes."
            BootstrapPrefix = $resolvedPrefix
        }
    }

    if ([string]::IsNullOrWhiteSpace($ProductionBranch)) {
        return [ordered]@{
            Allowed         = $false
            Reason          = "Could not resolve productionBranch from default branch '$DefaultBranch' -- refusing to auto-publish scripts."
            BootstrapPrefix = $resolvedPrefix
        }
    }

    if ($resolvedPrefix -eq 'pr-environments/bootstrap/prod/') {
        if ($RefName -ne $ProductionBranch) {
            return [ordered]@{
                Allowed         = $false
                Reason          = "Workflow ref '$RefName' does not match productionBranch '$ProductionBranch' -- skipping auto-publish to $resolvedPrefix."
                BootstrapPrefix = $resolvedPrefix
            }
        }
    }
    else {
        $allowedBranches = @($ProductionBranch, $DefaultBranch) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Select-Object -Unique
        if ($RefName -notin $allowedBranches) {
            return [ordered]@{
                Allowed         = $false
                Reason          = "Workflow ref '$RefName' is not a release/default branch ($($allowedBranches -join ', ')) -- skipping auto-publish to $resolvedPrefix."
                BootstrapPrefix = $resolvedPrefix
            }
        }
    }

    return [ordered]@{
        Allowed         = $true
        Reason          = "Branch '$RefName' authorized for $resolvedPrefix."
        BootstrapPrefix = $resolvedPrefix
    }
}

function Test-DeployScriptsParse {
    <#
    .SYNOPSIS
        Parses every *.ps1 file under the given directories with the PowerShell
        language parser. Returns an ordered dictionary with Passed, Checked, and Errors.
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory = $true)][string[]]$LocalDirectory
    )

    $files = @( $LocalDirectory | ForEach-Object {
        if (Test-Path -LiteralPath $_) {
            Get-ChildItem -Path $_ -Filter '*.ps1' -File -ErrorAction SilentlyContinue
        }
    } )

    $parseErrors = @()
    foreach ($file in $files) {
        $errors = $null
        [System.Management.Automation.Language.Parser]::ParseFile($file.FullName, [ref]$null, [ref]$errors) | Out-Null
        if ($null -ne $errors -and $errors.Count -gt 0) {
            foreach ($err in $errors) {
                $parseErrors += "$($file.Name):$($err.Extent.StartLineNumber): $($err.Message)"
            }
        }
    }

    return [ordered]@{
        Passed  = ($files.Count -gt 0 -and $parseErrors.Count -eq 0)
        Checked = $files.Count
        Files   = @($files)
        Errors  = @($parseErrors)
    }
}

function Get-ScriptsToUpload {
    <#
    .SYNOPSIS
        Returns the local *.ps1 FileInfo objects whose LF-normalized SHA-256
        differs from (or is missing in) PublishedDirectory.
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory = $true)][string[]]$LocalDirectory,
        [Parameter(Mandatory = $true)][string]$PublishedDirectory
    )

    $localFiles = @( $LocalDirectory | ForEach-Object {
        if (Test-Path -LiteralPath $_) {
            Get-ChildItem -Path $_ -Filter '*.ps1' -File -ErrorAction SilentlyContinue
        }
    } )

    $toUpload = @()
    foreach ($local in $localFiles) {
        $published = Join-Path $PublishedDirectory $local.Name
        if (-not (Test-Path -LiteralPath $published)) {
            $toUpload += $local
            continue
        }
        if ((Get-SyncNormalizedHash -Path $local.FullName) -ne (Get-SyncNormalizedHash -Path $published)) {
            $toUpload += $local
        }
    }

    return [ordered]@{
        Checked  = $localFiles.Count
        ToUpload = @($toUpload | Sort-Object Name)
    }
}

function Get-ProductionBranchFromApi {
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory = $true)][string]$Repository,
        [Parameter(Mandatory = $true)][string]$DefaultBranch,
        [Parameter(Mandatory = $false)][scriptblock]$InvokeApi
    )

    $configPath = '.github/pr-test-environments.json'
    # Brace ${configPath}: in PowerShell double-quoted strings, `?` is a valid
    # variable-name character, so `$configPath?ref` would fail under StrictMode.
    $endpoint = "repos/$Repository/contents/${configPath}?ref=$DefaultBranch"

    if ($null -ne $InvokeApi) {
        $rawContent = & $InvokeApi $endpoint
    }
    else {
        $rawContent = & gh api $endpoint --jq '.content' 2>$null
        if ($LASTEXITCODE -ne 0) {
            return ''
        }
    }

    if ([string]::IsNullOrWhiteSpace(($rawContent -join ''))) {
        return ''
    }

    $b64 = ($rawContent -join '') -replace '\s+', ''
    $jsonText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($b64))
    $parsed = $jsonText | ConvertFrom-Json
    if ($null -ne $parsed -and ($parsed.PSObject.Properties.Name -contains 'productionBranch')) {
        return [string]$parsed.productionBranch
    }
    return ''
}

# Dot-sourcing this file in Pester must not execute the sync.
if ([string]::IsNullOrWhiteSpace($env:SYNC_SCRIPTS_INVOKED)) {
    return
}

$ErrorActionPreference = 'Stop'

$localDirectories = @( 'Deployment/PrTestEnvironments', 'Deployment/Database' )
$productionBranch = Get-ProductionBranchFromApi -Repository $env:SYNC_REPOSITORY -DefaultBranch $env:SYNC_DEFAULT_BRANCH

$decision = Test-SyncAllowed `
    -QueueName $env:SYNC_QUEUE_NAME `
    -BootstrapPrefix $env:SYNC_BOOTSTRAP_PREFIX `
    -Mode $env:SYNC_MODE `
    -Apply $env:SYNC_APPLY `
    -RefName $env:SYNC_REF_NAME `
    -ProductionBranch $productionBranch `
    -DefaultBranch $env:SYNC_DEFAULT_BRANCH

if (-not $decision.Allowed) {
    Write-Host "Auto-sync skipped: $($decision.Reason)"
    exit 0
}

$bootstrapPrefix = $decision.BootstrapPrefix
$publishedPrefix = "gs://$env:SYNC_BUCKET/$bootstrapPrefix"
$downloadDirectory = Join-Path $env:RUNNER_TEMP 'sync-published-deploy-scripts'
if (Test-Path -LiteralPath $downloadDirectory) {
    Remove-Item -LiteralPath $downloadDirectory -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $downloadDirectory | Out-Null

# Best-effort download of currently published scripts so we only upload on drift.
# If the prefix is empty or unreachable, all local scripts land in ToUpload.
$previousEap = $ErrorActionPreference
try {
    $ErrorActionPreference = 'Continue'
    & gsutil -m cp "${publishedPrefix}*.ps1" $downloadDirectory 2>&1 | Out-Null
}
catch {
    # Ignore best-effort download failure; local scripts will fall into ToUpload.
}
finally {
    $ErrorActionPreference = $previousEap
}

$diff = Get-ScriptsToUpload -LocalDirectory $localDirectories -PublishedDirectory $downloadDirectory
if ($diff.Checked -eq 0) {
    Write-Host "::warning::Auto-sync found no local deploy scripts under $($localDirectories -join ', '); skipping publish."
    exit 0
}

if ($diff.ToUpload.Count -eq 0) {
    Write-Host "Deploy scripts already in sync with $bootstrapPrefix ($($diff.Checked) checked); no upload needed."
    exit 0
}

# Parse EVERY script in the published set before uploading anything so a broken
# file never lands in a prefix polled by a SYSTEM scheduled task.
$parseResult = Test-DeployScriptsParse -LocalDirectory $localDirectories
if (-not $parseResult.Passed) {
    foreach ($err in $parseResult.Errors) {
        Write-Host "::error::Refusing to publish deploy scripts due to PowerShell syntax error: $err"
    }
    throw "Deploy script parse check failed ($($parseResult.Errors.Count) error(s))."
}

$pathsToUpload = @($diff.ToUpload | ForEach-Object { $_.FullName })
$namesToUpload = @($diff.ToUpload | ForEach-Object { $_.Name })
Write-Host "Auto-publishing $($namesToUpload.Count) updated deploy script(s) to ${publishedPrefix}: $($namesToUpload -join ', ')"

# Always set Content-Type:text/plain; charset=utf-8 so Read-GcsObjectText receives
# a string rather than application/octet-stream bytes on every VM.
$previousUploadEap = $ErrorActionPreference
try {
    $ErrorActionPreference = 'Continue'
    gsutil -h "Content-Type:text/plain; charset=utf-8" -m cp @pathsToUpload $publishedPrefix
    $uploadExitCode = $LASTEXITCODE
}
finally {
    $ErrorActionPreference = $previousUploadEap
}
if ($uploadExitCode -ne 0) {
    throw "Failed to auto-publish deploy scripts to $publishedPrefix (gsutil exit code $uploadExitCode)."
}

if (-not [string]::IsNullOrWhiteSpace($env:GITHUB_STEP_SUMMARY)) {
    "| Deploy script auto-sync | published $($namesToUpload.Count) updated script(s) to ``$bootstrapPrefix`` ($($namesToUpload -join ', ')) |" |
        Out-File -FilePath $env:GITHUB_STEP_SUMMARY -Append
}
