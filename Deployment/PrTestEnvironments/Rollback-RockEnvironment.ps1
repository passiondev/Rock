<#
.SYNOPSIS
    Instantly rolls back a Rock RMS environment to its previous release slot
    (Tier 1 physicalPath flip or Tier 2 Blue/Green ARR proxy upstream flip).
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]
    $EnvironmentName,

    [Parameter(Mandatory = $true)]
    [string]
    $HostName,

    [Parameter(Mandatory = $false)]
    [ValidateSet('DedicatedSite', 'InPlace')]
    [string]
    $Mode = 'DedicatedSite',

    # Optional release directory name or full path. When omitted, uses previousReleasePath
    # from releases-state.json.
    [Parameter(Mandatory = $false)]
    [string]
    $TargetRelease = '',

    [Parameter(Mandatory = $false)]
    [string]
    $EnvironmentRoot = "C:\RockTestEnvs",

    [Parameter(Mandatory = $false)]
    [string]
    $BackupRoot = "C:\RockBackups",

    [Parameter(Mandatory = $false)]
    [int]
    $HealthCheckTimeoutSeconds = 600,

    [Parameter(Mandatory = $false)]
    [string]
    $StepLogPath
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$script:RollbackStartedUtc = (Get-Date).ToUniversalTime()
$script:RollbackStepLogPath = $StepLogPath
if (-not [string]::IsNullOrWhiteSpace($script:RollbackStepLogPath)) {
    try {
        $dir = Split-Path -Path $script:RollbackStepLogPath -Parent
        if ($dir -and -not (Test-Path $dir)) {
            New-Item -ItemType Directory -Path $dir -Force | Out-Null
        }
        [System.IO.File]::WriteAllText($script:RollbackStepLogPath, '')
    }
    catch {
        $script:RollbackStepLogPath = $null
    }
}

function Write-RollbackStep {
    param([Parameter(Mandatory = $true)][string]$Message)
    $now = (Get-Date).ToUniversalTime()
    $elapsed = $now - $script:RollbackStartedUtc
    $line = "[{0}Z +{1:hh\:mm\:ss}] {2}" -f $now.ToString("s"), $elapsed, $Message
    Write-Host $line
    if (-not [string]::IsNullOrWhiteSpace($script:RollbackStepLogPath)) {
        try { Add-Content -Path $script:RollbackStepLogPath -Value $line -Encoding UTF8 -ErrorAction Stop } catch { }
    }
}

function Resolve-RollbackStatePath {
    param(
        [Parameter(Mandatory = $true)][ValidateSet('DedicatedSite', 'InPlace')][string]$Mode,
        [Parameter(Mandatory = $true)][string]$EnvironmentName,
        [Parameter(Mandatory = $true)][string]$EnvironmentRoot,
        [Parameter(Mandatory = $true)][string]$BackupRoot
    )

    if ($Mode -eq 'InPlace') {
        return (Join-Path (Join-Path $BackupRoot $EnvironmentName) 'releases-state.json')
    }
    return (Join-Path (Join-Path $EnvironmentRoot $EnvironmentName) 'releases-state.json')
}

function Resolve-RollbackTarget {
    <#
    .SYNOPSIS
        Determines the exact target release path, SHA, and slot/port from releases-state.json.
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory = $true)]$State,
        [Parameter(Mandatory = $false)][AllowEmptyString()][string]$TargetRelease = ''
    )

    $activePath = [string]$State.activeReleasePath
    $activeSha = [string]$State.activeSha
    $activeSlot = if ($State.PSObject.Properties.Name -contains 'activeSlot') { [string]$State.activeSlot } else { '' }
    $activePort = if ($State.PSObject.Properties.Name -contains 'activePort') { [int]$State.activePort } else { 0 }

    $chosenPath = ''
    $chosenSha = ''
    $chosenSlot = if ($State.PSObject.Properties.Name -contains 'previousSlot') { [string]$State.previousSlot } else { '' }
    $chosenPort = if ($State.PSObject.Properties.Name -contains 'previousPort') { [int]$State.previousPort } else { 0 }

    if ([string]::IsNullOrWhiteSpace($TargetRelease)) {
        $chosenPath = [string]$State.previousReleasePath
        $chosenSha = [string]$State.previousSha
    }
    else {
        $releases = if ($State.PSObject.Properties.Name -contains 'releases' -and $null -ne $State.releases) { @($State.releases) } else { @() }
        $match = $releases | Where-Object {
            $_.path -eq $TargetRelease -or
            (Split-Path -Leaf ([string]$_.path)) -eq $TargetRelease -or
            ([string]$_.sha).StartsWith($TargetRelease, [System.StringComparison]::OrdinalIgnoreCase)
        } | Select-Object -First 1

        if ($null -ne $match) {
            $chosenPath = [string]$match.path
            $chosenSha = [string]$match.sha
            if ($match.PSObject.Properties.Name -contains 'slot' -and -not [string]::IsNullOrWhiteSpace([string]$match.slot)) {
                $chosenSlot = [string]$match.slot
            }
            if ($match.PSObject.Properties.Name -contains 'port' -and [int]$match.port -gt 0) {
                $chosenPort = [int]$match.port
            }
        }
        elseif (Test-Path -LiteralPath $TargetRelease -PathType Container) {
            $chosenPath = $TargetRelease
            $chosenSha = ''
        }
        else {
            throw "Requested rollback target '$TargetRelease' was not found in release history or on disk."
        }
    }

    if ([string]::IsNullOrWhiteSpace($chosenPath)) {
        throw "No previous release is recorded in releases-state.json for rollback."
    }
    if (-not (Test-Path -LiteralPath $chosenPath -PathType Container)) {
        throw "Rollback target directory does not exist on disk: $chosenPath"
    }

    return @{
        TargetPath  = $chosenPath
        TargetSha   = $chosenSha
        TargetSlot  = $chosenSlot
        TargetPort  = $chosenPort
        CurrentPath = $activePath
        CurrentSha  = $activeSha
        CurrentSlot = $activeSlot
        CurrentPort = $activePort
        Strategy    = [string]$State.strategy
        SiteName    = [string]$State.siteName
        AppPoolName = [string]$State.appPoolName
    }
}

function Stop-RollbackAppPool {
    param([Parameter(Mandatory = $true)][string]$Name)

    if (Test-Path "IIS:\AppPools\$Name") {
        $wasRunning = $false
        if ((Get-WebAppPoolState -Name $Name).Value -ne "Stopped") {
            $wasRunning = $true
            Stop-WebAppPool -Name $Name
        }
        for ($i = 0; $i -lt 30; $i++) {
            if ((Get-WebAppPoolState -Name $Name).Value -eq "Stopped") { break }
            Start-Sleep -Seconds 1
        }
        if ($wasRunning) { Start-Sleep -Seconds 1 }
    }
}

function Set-RollbackSlotAutoStart {
    param(
        [Parameter(Mandatory = $true)][string]$SlotName,
        [Parameter(Mandatory = $true)][bool]$Enabled
    )

    $readIisValue = {
        param([string]$IisPath, [string]$PropertyName)
        try {
            $raw = Get-ItemProperty -Path $IisPath -Name $PropertyName -ErrorAction SilentlyContinue
            if ($null -eq $raw) { return $null }
            $valProp = $raw.PSObject.Properties['Value']
            if ($null -ne $valProp) { return $valProp.Value }
            return $raw
        }
        catch {
            return $null
        }
    }

    $expectedText = if ($Enabled) { 'true' } else { 'false' }

    $poolPath = "IIS:\AppPools\$SlotName"
    if (Test-Path $poolPath) {
        $curAutoStart = & $readIisValue $poolPath 'autoStart'
        if ($curAutoStart -ne $Enabled -and ([string]$curAutoStart -ine $expectedText)) {
            Set-ItemProperty $poolPath -Name autoStart -Value $Enabled
        }
    }

    $sitePath = "IIS:\Sites\$SlotName"
    if (Test-Path $sitePath) {
        $curSiteAutoStart = & $readIisValue $sitePath 'serverAutoStart'
        if ($curSiteAutoStart -ne $Enabled -and ([string]$curSiteAutoStart -ine $expectedText)) {
            Set-ItemProperty $sitePath -Name serverAutoStart -Value $Enabled
        }
        try {
            $curPreload = & $readIisValue $sitePath 'applicationDefaults.preloadEnabled'
            if ($curPreload -ne $Enabled -and ([string]$curPreload -ine $expectedText)) {
                Set-ItemProperty $sitePath -Name applicationDefaults.preloadEnabled -Value $Enabled
            }
        } catch { }
    }
}

function Invoke-RollbackProbe {
    param(
        [Parameter(Mandatory = $true)][string]$Url,
        [Parameter(Mandatory = $false)][string]$HostHeader = '',
        [Parameter(Mandatory = $false)][int]$TimeoutSeconds = 60,
        [Parameter(Mandatory = $false)][switch]$ExpectViewState
    )

    [Net.ServicePointManager]::ServerCertificateValidationCallback = { $true }
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

    $outcome = @{ Ok = $false; StatusCode = 0; Error = '' }
    try {
        $request = [System.Net.HttpWebRequest]::Create($Url)
        $request.Method = 'GET'
        $request.Timeout = $TimeoutSeconds * 1000
        $request.ReadWriteTimeout = $TimeoutSeconds * 1000
        $request.AllowAutoRedirect = $false
        $request.UserAgent = 'RockRollbackProbe'
        if (![string]::IsNullOrWhiteSpace($HostHeader)) {
            $request.Host = $HostHeader
            $request.Headers['X-Forwarded-Proto'] = 'https'
            $request.Headers['X-Forwarded-Host'] = $HostHeader
            $request.Headers['X-Forwarded-Port'] = '443'
        }

        $response = $request.GetResponse()
        try {
            $outcome.StatusCode = [int]$response.StatusCode
            if ($ExpectViewState) {
                $reader = New-Object System.IO.StreamReader($response.GetResponseStream())
                try {
                    $body = $reader.ReadToEnd()
                    $outcome.Ok = ($outcome.StatusCode -eq 200) -and ($body -match '__VIEWSTATE')
                }
                finally { $reader.Dispose() }
            }
            else {
                $outcome.Ok = ($outcome.StatusCode -lt 400)
            }
        }
        finally { $response.Close() }
    }
    catch [System.Net.WebException] {
        $failed = $_.Exception.Response
        if ($null -ne $failed) {
            try { $outcome.StatusCode = [int]$failed.StatusCode } catch { }
            try { $failed.Close() } catch { }
        }
        $outcome.Error = $_.Exception.Message
    }
    catch {
        $outcome.Error = $_.Exception.Message
    }
    return $outcome
}

function Write-RollbackProxyWebConfig {
    param(
        [Parameter(Mandatory = $true)][string]$ProxyRoot,
        [Parameter(Mandatory = $true)][int]$UpstreamPort,
        [Parameter(Mandatory = $true)][string]$SlotName
    )

    $webConfigPath = Join-Path $ProxyRoot 'web.config'
    $xml = @"
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <system.webServer>
    <rewrite>
      <rules>
        <clear />
        <rule name="RockBlueGreenUpstream" stopProcessing="true">
          <match url="(.*)" />
          <serverVariables>
            <set name="HTTP_X_FORWARDED_PROTO" value="https" />
            <set name="HTTP_X_FORWARDED_HOST" value="{HTTP_HOST}" />
            <set name="HTTP_X_FORWARDED_PORT" value="443" />
            <set name="HTTP_X_ROCK_PROXY" value="arr-bluegreen" />
          </serverVariables>
          <action type="Rewrite" url="http://127.0.0.1:$UpstreamPort/{R:1}" logRewrittenUrl="false" />
        </rule>
      </rules>
    </rewrite>
    <httpProtocol>
      <customHeaders>
        <remove name="X-Rock-Slot" />
        <add name="X-Rock-Slot" value="$SlotName" />
      </customHeaders>
    </httpProtocol>
    <httpErrors existingResponse="PassThrough" />
  </system.webServer>
</configuration>
"@
    $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
    if ((Test-Path -LiteralPath $webConfigPath -PathType Leaf) -and
        ([System.IO.File]::ReadAllText($webConfigPath, $utf8NoBom) -ceq $xml)) {
        return
    }

    $tmp = "$webConfigPath.tmp"
    [System.IO.File]::WriteAllText($tmp, $xml, $utf8NoBom)
    try {
        if (Test-Path -LiteralPath $webConfigPath -PathType Leaf) {
            # Use Win32 ReplaceFileW via File.Replace instead of Move-Item -Force so
            # IIS never sees a missing web.config (HTTP 500.19) during rollback cutover.
            $replaced = $false
            for ($attempt = 1; $attempt -le 5; $attempt++) {
                try {
                    [System.IO.File]::Replace($tmp, $webConfigPath, [NullString]::Value, $true)
                    $replaced = $true
                    break
                }
                catch [System.IO.IOException], [System.UnauthorizedAccessException] {
                    if ($attempt -eq 5) { throw }
                    Start-Sleep -Milliseconds 50
                }
            }
            if (-not $replaced) {
                throw "Failed to atomically replace proxy web.config at '$webConfigPath'."
            }
        }
        else {
            [System.IO.File]::Move($tmp, $webConfigPath)
        }
    }
    catch {
        if (Test-Path -LiteralPath $tmp) {
            Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
        }
        throw
    }
}

Import-Module WebAdministration

if ($EnvironmentName -cnotmatch '^[a-z][a-z0-9-]{1,30}$') {
    throw "EnvironmentName must be lowercase letters, digits and hyphens, starting with a letter: '$EnvironmentName'."
}

function Sync-RollbackJobsSlotDirectory {
    <#
    .SYNOPSIS
        Re-links the isolated jobs-site wrapper to the rollback release with RunJobsInIISContext=True
        and per-slot isolated Lucene*/Cache/Logs, preserving zero double-firing RockJobs.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$JobsSitePath,
        [Parameter(Mandatory = $true)][string]$ReleasePath,
        [Parameter(Mandatory = $true)][string]$SharedRoot,
        [Parameter(Mandatory = $true)][string]$JobsPoolName
    )

    if (-not (Test-Path -LiteralPath $JobsSitePath)) {
        New-Item -ItemType Directory -Path $JobsSitePath -Force | Out-Null
    }

    # Unlink existing top-level directory junctions in jobs-site (never touch shared targets).
    foreach ($child in @(Get-ChildItem -LiteralPath $JobsSitePath -Directory -Force -ErrorAction SilentlyContinue)) {
        if (($child.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
            if ([System.IO.Path]::DirectorySeparatorChar -eq '\') {
                & cmd.exe /c "rmdir `"$($child.FullName)`"" 2>$null | Out-Null
            }
            else {
                [System.IO.Directory]::Delete($child.FullName, $false)
            }
        }
    }

    if ([System.IO.Path]::DirectorySeparatorChar -eq '\') {
        & icacls $JobsSitePath /grant "IIS AppPool\${JobsPoolName}:(OI)(CI)(M)" /Q | Out-Null
    }

    foreach ($file in @(Get-ChildItem -LiteralPath $ReleasePath -File -ErrorAction SilentlyContinue)) {
        Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $JobsSitePath $file.Name) -Force
    }

    foreach ($dir in @(Get-ChildItem -LiteralPath $ReleasePath -Directory -ErrorAction SilentlyContinue)) {
        if ($dir.Name -ieq 'App_Data' -or $dir.Name -ieq 'Logs') { continue }
        $linkPath = Join-Path $JobsSitePath $dir.Name
        if ([System.IO.Path]::DirectorySeparatorChar -eq '\') {
            & cmd.exe /c "mklink /J `"$linkPath`" `"$($dir.FullName)`"" 2>&1 | Out-Null
        }
        else {
            New-Item -ItemType SymbolicLink -Path $linkPath -Target $dir.FullName -Force | Out-Null
        }
    }

    # Ensure isolated App_Data/Lucene*/Cache/Logs and shared Files/Avatar/Geolocation junctions.
    foreach ($isoRel in @('Logs', 'App_Data\Logs', 'App_Data\Cache', 'App_Data\ChromeEngine', 'App_Data\LuceneSearchIndex', 'App_Data\LuceneContentCollectionIndex')) {
        $p = Join-Path $JobsSitePath ($isoRel -replace '\\', [System.IO.Path]::DirectorySeparatorChar)
        if (-not (Test-Path -LiteralPath $p)) { New-Item -ItemType Directory -Path $p -Force | Out-Null }
    }
    foreach ($sharedRel in @('App_Data\Files', 'App_Data\Avatar', 'App_Data\Geolocation')) {
        $nativeRel = $sharedRel -replace '\\', [System.IO.Path]::DirectorySeparatorChar
        $linkPath = Join-Path $JobsSitePath $nativeRel
        $targetPath = Join-Path $SharedRoot $nativeRel
        if (-not (Test-Path -LiteralPath $targetPath)) { New-Item -ItemType Directory -Path $targetPath -Force | Out-Null }
        if (-not (Test-Path -LiteralPath $linkPath)) {
            if ([System.IO.Path]::DirectorySeparatorChar -eq '\') {
                & cmd.exe /c "mklink /J `"$linkPath`" `"$targetPath`"" 2>&1 | Out-Null
            }
            else {
                New-Item -ItemType SymbolicLink -Path $linkPath -Target $targetPath -Force | Out-Null
            }
        }
    }

    $jobsWebConfig = Join-Path $JobsSitePath 'web.config'
    if (Test-Path -LiteralPath $jobsWebConfig) {
        $cfg = Get-Content -Raw -LiteralPath $jobsWebConfig
        $pattern = '<add\s+[^>]*\bkey="RunJobsInIISContext"[^>]*>'
        if ([regex]::IsMatch($cfg, $pattern)) {
            $cfg = ([regex]$pattern).Replace($cfg, { param($m) '<add key="RunJobsInIISContext" value="True" />' }, 1)
        }
        $cfg | Out-File -FilePath $jobsWebConfig -Encoding UTF8 -Force
    }
}

$MutexName = "Global\RockEnvironment-$EnvironmentName"
$Mutex = [System.Threading.Mutex]::new($false, $MutexName)
$HasLock = $false

try {
    $HasLock = $Mutex.WaitOne([TimeSpan]::FromMinutes(15))
    if (-not $HasLock) {
        throw "Timed out waiting for deployment lock $MutexName."
    }

    $statePath = Resolve-RollbackStatePath -Mode $Mode -EnvironmentName $EnvironmentName -EnvironmentRoot $EnvironmentRoot -BackupRoot $BackupRoot
    if (-not (Test-Path -LiteralPath $statePath -PathType Leaf)) {
        throw "No release state file found at $statePath. At least one AtomicRelease or BlueGreen deploy must complete before rolling back."
    }

    $state = Get-Content -Raw -LiteralPath $statePath | ConvertFrom-Json
    $target = Resolve-RollbackTarget -State $state -TargetRelease $TargetRelease

    Write-RollbackStep "=== Rock environment instant rollback ==="
    Write-RollbackStep "  environment : $EnvironmentName ($Mode / $($target.Strategy))"
    Write-RollbackStep "  site        : $($target.SiteName) (pool $($target.AppPoolName))"
    Write-RollbackStep "  from        : $($target.CurrentPath) ($($target.CurrentSha))"
    Write-RollbackStep "  to          : $($target.TargetPath) ($($target.TargetSha))"

    $runJobsEnabled = ($state.PSObject.Properties.Name -contains 'runJobsEnabled') -and [bool]$state.runJobsEnabled
    $previousSlotPoolToDrain = ''

    if ($target.Strategy -eq 'BlueGreen' -and $target.TargetPort -gt 0 -and -not [string]::IsNullOrWhiteSpace($target.TargetSlot)) {
        $slotSiteName = "rock-$EnvironmentName-$($target.TargetSlot)"
        $slotPoolName = $slotSiteName
        $envBaseRoot = if ($Mode -eq 'InPlace') {
            Split-Path -Parent (Split-Path -Parent $target.TargetPath)
        } else {
            Join-Path $EnvironmentRoot $EnvironmentName
        }
        $proxyRoot = Join-Path $envBaseRoot 'proxy'
        $jobsSiteRoot = Join-Path $envBaseRoot 'jobs-site'
        $sharedRoot = Join-Path $envBaseRoot 'shared'

        if (Test-Path "IIS:\Sites\$slotSiteName") {
            Set-ItemProperty "IIS:\Sites\$slotSiteName" -Name physicalPath -Value $target.TargetPath
        }
        Set-RollbackSlotAutoStart -SlotName $slotSiteName -Enabled $true
        if (Test-Path "IIS:\AppPools\$slotPoolName") {
            if ((Get-WebAppPoolState -Name $slotPoolName).Value -ne 'Started') {
                Write-RollbackStep "Starting rollback slot $slotPoolName before flipping live traffic."
                Start-WebAppPool -Name $slotPoolName -ErrorAction Continue
            }
        }
        if (Test-Path "IIS:\Sites\$slotSiteName") {
            Start-Website -Name $slotSiteName -ErrorAction Continue
        }

        # Pre-warm rollback slot before flipping proxy so rollback is zero-downtime too!
        $warmDeadline = (Get-Date).AddSeconds($HealthCheckTimeoutSeconds)
        $slotReady = $false
        while ((Get-Date) -lt $warmDeadline) {
            $p = Invoke-RollbackProbe -Url "http://127.0.0.1:$($target.TargetPort)/Login" -HostHeader $HostName -TimeoutSeconds 60 -ExpectViewState
            if ($p.Ok) { $slotReady = $true; break }
            Write-RollbackStep "Waiting for rollback slot http://127.0.0.1:$($target.TargetPort)/Login (status=$($p.StatusCode) err=$($p.Error))..."
            Start-Sleep -Seconds 2
        }
        if (-not $slotReady) {
            throw "Rollback slot $slotSiteName did not pass /Login warmup before flip; live traffic left untouched."
        }

        $jobsSite = "rock-$EnvironmentName-jobs"
        if (Test-Path "IIS:\AppPools\$jobsSite") {
            Stop-RollbackAppPool -Name $jobsSite
        }

        $flipSw = [System.Diagnostics.Stopwatch]::StartNew()
        Write-RollbackProxyWebConfig -ProxyRoot $proxyRoot -UpstreamPort $target.TargetPort -SlotName $target.TargetSlot
        $flipSw.Stop()
        Write-RollbackStep "Flipped ARR proxy to slot '$($target.TargetSlot)' (127.0.0.1:$($target.TargetPort)) in $([math]::Round($flipSw.Elapsed.TotalMilliseconds, 1)) ms."

        if ($runJobsEnabled -and (Test-Path "IIS:\Sites\$jobsSite")) {
            Sync-RollbackJobsSlotDirectory -JobsSitePath $jobsSiteRoot -ReleasePath $target.TargetPath -SharedRoot $sharedRoot -JobsPoolName $jobsSite
            Set-ItemProperty "IIS:\Sites\$jobsSite" -Name physicalPath -Value $jobsSiteRoot
            Start-WebAppPool -Name $jobsSite -ErrorAction Continue
            Start-Website -Name $jobsSite -ErrorAction Continue
            Write-RollbackStep "Restarted isolated single-instance jobs slot '$jobsSite' against $jobsSiteRoot."
        }

        if (-not [string]::IsNullOrWhiteSpace($target.CurrentSlot) -and $target.CurrentSlot -ne $target.TargetSlot) {
            $previousSlotPoolToDrain = "rock-$EnvironmentName-$($target.CurrentSlot)"
        }
    }
    else {
        Write-RollbackStep "Stopping app pool $($target.AppPoolName) for atomic physicalPath rollback."
        Stop-RollbackAppPool -Name $target.AppPoolName

        $flipSw = [System.Diagnostics.Stopwatch]::StartNew()
        Set-ItemProperty "IIS:\Sites\$($target.SiteName)" -Name physicalPath -Value $target.TargetPath
        $flipSw.Stop()
        Write-RollbackStep "Flipped IIS site '$($target.SiteName)' physicalPath to $($target.TargetPath) in $([math]::Round($flipSw.Elapsed.TotalMilliseconds, 1)) ms."

        Start-WebAppPool -Name $target.AppPoolName -ErrorAction Continue
        Start-Website -Name $target.SiteName -ErrorAction Continue
    }

    # Update release state so active and previous swap cleanly.
    $newState = [ordered]@{
        environmentName     = [string]$state.environmentName
        mode                = [string]$state.mode
        strategy            = [string]$state.strategy
        siteName            = [string]$state.siteName
        appPoolName         = [string]$state.appPoolName
        activeReleasePath   = $target.TargetPath
        activeSha           = $target.TargetSha
        previousReleasePath = $target.CurrentPath
        previousSha         = $target.CurrentSha
        activeSlot          = $target.TargetSlot
        previousSlot        = $target.CurrentSlot
        activePort          = $target.TargetPort
        previousPort        = $target.CurrentPort
        runJobsEnabled      = $runJobsEnabled
        updatedAtUtc        = (Get-Date).ToUniversalTime().ToString('o')
        releases            = @($state.releases)
    }
    $tmpState = "$statePath.tmp"
    $newState | ConvertTo-Json -Depth 6 | Out-File -FilePath $tmpState -Encoding UTF8 -Force
    Move-Item -LiteralPath $tmpState -Destination $statePath -Force

    # Verify site answers over loopback.
    $deadline = (Get-Date).AddSeconds($HealthCheckTimeoutSeconds)
    $healthy = $false
    while ((Get-Date) -lt $deadline) {
        $probe = Invoke-RollbackProbe -Url 'https://127.0.0.1/' -HostHeader $HostName -TimeoutSeconds 60
        if ($probe.Ok) {
            Write-RollbackStep "Rollback health check passed: https://127.0.0.1/ returned $($probe.StatusCode)."
            $healthy = $true
            break
        }
        Start-Sleep -Seconds 2
    }
    if (-not $healthy) {
        throw "Rollback completed flip to $($target.TargetPath) but https://$HostName/ did not become healthy within $HealthCheckTimeoutSeconds seconds."
    }

    $smoke = Invoke-RollbackProbe -Url 'https://127.0.0.1/Login' -HostHeader $HostName -TimeoutSeconds 60 -ExpectViewState
    if ($smoke.Ok) {
        Write-RollbackStep "Rollback smoke check passed: /Login returned 200 with __VIEWSTATE."
    }
    else {
        Write-RollbackStep "Rollback smoke check did not confirm /Login __VIEWSTATE (status=$($smoke.StatusCode) err=$($smoke.Error))."
    }

    if (-not [string]::IsNullOrWhiteSpace($previousSlotPoolToDrain) -and (Test-Path "IIS:\AppPools\$previousSlotPoolToDrain")) {
        Write-RollbackStep "Draining in-flight connections on rolled-back slot '$previousSlotPoolToDrain' for 15s before stopping it."
        Start-Sleep -Seconds 15
        Stop-RollbackAppPool -Name $previousSlotPoolToDrain
        Set-RollbackSlotAutoStart -SlotName $previousSlotPoolToDrain -Enabled $false
        Write-RollbackStep "Stopped drained rolled-back slot '$previousSlotPoolToDrain' and disabled auto-start on standby slot."
    }

    Write-RollbackStep "Done. Rolled back $EnvironmentName to $($target.TargetPath)."
}
finally {
    if ($HasLock) { $Mutex.ReleaseMutex() }
    $Mutex.Dispose()
}
