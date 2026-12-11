<#
.SYNOPSIS
    Wakes the scheduled M-F 8a-5p staging Cloud SQL instance and GCE VM if
    either is stopped before a non-production CI command is queued.

.DESCRIPTION
    Staging (`connect-srv-test` + `connect-restore-test`) runs on a Mon-Fri
    8:00 AM - 5:00 PM America/New_York Cloud Scheduler window to save Windows
    and Cloud SQL compute costs overnight and on weekends. After-hours PR
    deploys, merges to staging, or manual ops runs still need to succeed
    automatically without human intervention.

    This helper checks Cloud SQL first (waiting for any in-flight Cloud SQL
    operations to clear, retrying transient 409 operation-in-progress conflicts
    with bounded backoff while re-checking activationPolicy, bringing
    activationPolicy=ALWAYS, and waiting for RUNNABLE) and then starts the GCE
    VM if TERMINATED/STOPPED. When both are already awake during business hours,
    it completes as a fast no-op. Production targets are refused fail-closed.

    Separated from action.yml so Pester executes and verifies every branch
    directly -- see ADR-0002 and
    Tests/PrTestEnvironments/Pester/WakeStagingEnvironment.Tests.ps1.
#>

[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Invoke-GcloudCommand {
    [CmdletBinding()]
    param([Parameter(Mandatory = $true)][string[]]$Arguments)

    $previousEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $commandNotFound = $false
    $stdoutLines = New-Object 'System.Collections.Generic.List[string]'
    $allLines = New-Object 'System.Collections.Generic.List[string]'
    try {
        $global:LASTEXITCODE = 0
        $rawOutput = @(& gcloud @Arguments 2>&1)
        $exitCode = $LASTEXITCODE
        foreach ($entry in $rawOutput) {
            if ($null -eq $entry) { continue }
            if ($entry -is [System.Management.Automation.ErrorRecord]) {
                if ($entry.Exception -is [System.Management.Automation.CommandNotFoundException]) {
                    $commandNotFound = $true
                }
                $allLines.Add($entry.ToString())
            }
            else {
                $text = $entry.ToString()
                $stdoutLines.Add($text)
                $allLines.Add($text)
            }
        }
    }
    finally {
        $ErrorActionPreference = $previousEap
    }

    if ($commandNotFound -and $exitCode -eq 0) {
        $exitCode = 1
    }

    if ($exitCode -ne 0) {
        throw "gcloud $($Arguments -join ' ') failed (exit $exitCode): $($allLines -join [Environment]::NewLine)"
    }
    return ($stdoutLines -join [Environment]::NewLine).Trim()
}

function Test-CloudSqlOperationConflictError {
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter(Mandatory = $true)][AllowEmptyString()][AllowNull()][string]$ErrorMessage
    )

    if ([string]::IsNullOrWhiteSpace($ErrorMessage)) {
        return $false
    }

    return (
        $ErrorMessage -match '(?i)\bHTTPError\s+409\b' -or
        $ErrorMessage -match '(?i)another operation (?:was|is) already in progress' -or
        $ErrorMessage -match '(?i)\bOPERATION_IN_PROGRESS\b' -or
        $ErrorMessage -match '(?i)operation (?:already )?in progress'
    )
}

function Get-CloudSqlInstanceState {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$SqlInstance
    )

    $sqlInfo = Invoke-GcloudCommand -Arguments @(
        'sql', 'instances', 'describe', $SqlInstance,
        '--format=value(settings.activationPolicy,state)',
        '--quiet'
    )
    $sqlParts = @($sqlInfo -split '\s+' | Where-Object { $_ -ne '' })
    return [pscustomobject]@{
        ActivationPolicy = if ($sqlParts.Count -ge 1) { $sqlParts[0] } else { '' }
        State            = if ($sqlParts.Count -ge 2) { $sqlParts[1] } else { '' }
    }
}

function Get-CloudSqlActiveOperations {
    [CmdletBinding()]
    [OutputType([string[]])]
    param(
        [Parameter(Mandatory = $true)][string]$SqlInstance
    )

    $rawOps = Invoke-GcloudCommand -Arguments @(
        'sql', 'operations', 'list',
        "--instance=$SqlInstance",
        '--filter=status!=DONE',
        '--format=value(name,operationType,status)',
        '--quiet'
    )

    if ([string]::IsNullOrWhiteSpace($rawOps)) {
        return @()
    }

    return @(
        $rawOps -split "`r?`n" |
        ForEach-Object { $_.Trim() } |
        Where-Object { $_ -ne '' -and $_ -notmatch '^Listed\s+0\s+items\.?$' }
    )
}

function Wait-CloudSqlOperationsClear {
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter(Mandatory = $true)][string]$SqlInstance,
        [Parameter(Mandatory = $false)][int]$TimeoutSeconds = 300,
        [Parameter(Mandatory = $false)][int]$PollIntervalSeconds = 10
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $waited = $false

    while ($true) {
        $activeOps = @(Get-CloudSqlActiveOperations -SqlInstance $SqlInstance)
        if ($activeOps.Count -eq 0) {
            return $waited
        }

        if ((Get-Date) -ge $deadline) {
            throw "Timed out waiting for in-flight Cloud SQL operation(s) on '$SqlInstance' to complete: $($activeOps -join '; ')."
        }

        $waited = $true
        Write-Host "Cloud SQL '$SqlInstance' has in-flight operation(s): $($activeOps -join '; '); waiting ${PollIntervalSeconds}s..."
        if ($PollIntervalSeconds -gt 0) {
            Start-Sleep -Seconds $PollIntervalSeconds
        }
    }
}

function Invoke-CloudSqlPatchWithRetry {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$SqlInstance,
        [Parameter(Mandatory = $true)][string[]]$PatchArguments,
        [Parameter(Mandatory = $false)][string]$DesiredActivationPolicy = '',
        [Parameter(Mandatory = $false)][int]$MaxAttempts = 5,
        [Parameter(Mandatory = $false)][int]$OperationWaitTimeoutSeconds = 300,
        [Parameter(Mandatory = $false)][int]$PollIntervalSeconds = 10,
        [Parameter(Mandatory = $false)][int]$InitialBackoffSeconds = 5,
        [Parameter(Mandatory = $false)][int]$MaxBackoffSeconds = 30
    )

    if ($MaxAttempts -lt 1) {
        throw "MaxAttempts must be at least 1; got $MaxAttempts."
    }

    $waitedBeforePatch = Wait-CloudSqlOperationsClear `
        -SqlInstance $SqlInstance `
        -TimeoutSeconds $OperationWaitTimeoutSeconds `
        -PollIntervalSeconds $PollIntervalSeconds

    if ($waitedBeforePatch -and -not [string]::IsNullOrWhiteSpace($DesiredActivationPolicy)) {
        $postWaitState = Get-CloudSqlInstanceState -SqlInstance $SqlInstance
        if ($postWaitState.ActivationPolicy -eq $DesiredActivationPolicy) {
            Write-Host "Cloud SQL '$SqlInstance' already reached activationPolicy='$DesiredActivationPolicy' (state='$($postWaitState.State)'); skipping patch."
            return [pscustomobject]@{
                Patched        = $false
                ShortCircuited = $true
                Attempts       = 0
            }
        }
    }

    $patchCommandArgs = @('sql', 'instances', 'patch', $SqlInstance) + $PatchArguments

    for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
        try {
            [void](Invoke-GcloudCommand -Arguments $patchCommandArgs)
            return [pscustomobject]@{
                Patched        = $true
                ShortCircuited = $false
                Attempts       = $attempt
            }
        }
        catch {
            $errMsg = $_.Exception.Message
            if (-not (Test-CloudSqlOperationConflictError -ErrorMessage $errMsg)) {
                throw
            }

            if ($attempt -ge $MaxAttempts) {
                throw "Cloud SQL patch on '$SqlInstance' failed after $MaxAttempts attempt(s) due to concurrent operation conflicts: $errMsg"
            }

            $backoffSeconds = 0
            if ($InitialBackoffSeconds -gt 0) {
                $backoffSeconds = [Math]::Min($MaxBackoffSeconds, [int]($InitialBackoffSeconds * [Math]::Pow(2, $attempt - 1)))
            }

            Write-Warning "Cloud SQL patch on '$SqlInstance' hit an operation-in-progress conflict (attempt $attempt/$MaxAttempts); waiting ${backoffSeconds}s and re-checking operations/state before retry..."
            if ($backoffSeconds -gt 0) {
                Start-Sleep -Seconds $backoffSeconds
            }

            [void](Wait-CloudSqlOperationsClear `
                -SqlInstance $SqlInstance `
                -TimeoutSeconds $OperationWaitTimeoutSeconds `
                -PollIntervalSeconds $PollIntervalSeconds)

            if (-not [string]::IsNullOrWhiteSpace($DesiredActivationPolicy)) {
                $rechecked = Get-CloudSqlInstanceState -SqlInstance $SqlInstance
                if ($rechecked.ActivationPolicy -eq $DesiredActivationPolicy) {
                    Write-Host "Cloud SQL '$SqlInstance' already reached activationPolicy='$DesiredActivationPolicy' (state='$($rechecked.State)'); skipping patch retry."
                    return [pscustomobject]@{
                        Patched        = $false
                        ShortCircuited = $true
                        Attempts       = $attempt
                    }
                }
            }
        }
    }
}

function Invoke-WakeStagingEnvironment {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$VmName,
        [Parameter(Mandatory = $true)][string]$VmZone,
        [Parameter(Mandatory = $true)][string]$SqlInstance,
        [Parameter(Mandatory = $false)][string]$QueueName = 'commands',
        [Parameter(Mandatory = $false)][int]$SqlTimeoutSeconds = 300,
        [Parameter(Mandatory = $false)][int]$VmTimeoutSeconds = 180,
        [Parameter(Mandatory = $false)][int]$PollIntervalSeconds = 10,
        [Parameter(Mandatory = $false)][int]$PostBootSettleSeconds = 20,
        [Parameter(Mandatory = $false)][int]$SqlPatchMaxAttempts = 5,
        [Parameter(Mandatory = $false)][int]$SqlPatchInitialBackoffSeconds = 5
    )

    # Fail-closed production guard: this action must never touch production.
    if ($QueueName -eq 'commands-prod' -or $VmName -match 'prod' -or $SqlInstance -match 'prod') {
        throw "Refusing to run wake-staging-environment against production target (queue='$QueueName', vm='$VmName', sql='$SqlInstance')."
    }

    # 1. Wake Staging Cloud SQL first so Rock connects cleanly when the VM boots.
    $sqlInfo = Get-CloudSqlInstanceState -SqlInstance $SqlInstance
    $activationPolicy = $sqlInfo.ActivationPolicy
    $sqlState = $sqlInfo.State

    $wokeSql = $false
    if ($activationPolicy -ne 'ALWAYS' -or $sqlState -ne 'RUNNABLE') {
        Write-Host "Staging SQL '$SqlInstance' is asleep (activationPolicy='$activationPolicy', state='$sqlState'); waking it now..."
        if ($activationPolicy -ne 'ALWAYS') {
            [void](Invoke-CloudSqlPatchWithRetry `
                -SqlInstance $SqlInstance `
                -PatchArguments @('--activation-policy=ALWAYS', '--quiet') `
                -DesiredActivationPolicy 'ALWAYS' `
                -MaxAttempts $SqlPatchMaxAttempts `
                -OperationWaitTimeoutSeconds $SqlTimeoutSeconds `
                -PollIntervalSeconds $PollIntervalSeconds `
                -InitialBackoffSeconds $SqlPatchInitialBackoffSeconds)
        }
        $wokeSql = $true
        $deadline = (Get-Date).AddSeconds($SqlTimeoutSeconds)
        while ($true) {
            $cur = Invoke-GcloudCommand -Arguments @(
                'sql', 'instances', 'describe', $SqlInstance,
                '--format=value(state)',
                '--quiet'
            )
            if ($cur -eq 'RUNNABLE') {
                Write-Host "Staging SQL '$SqlInstance' is now RUNNABLE."
                break
            }
            if ((Get-Date) -ge $deadline) {
                throw "Timed out waiting for Staging SQL '$SqlInstance' to reach RUNNABLE (last state: '$cur')."
            }
            Start-Sleep -Seconds $PollIntervalSeconds
        }
    }
    else {
        Write-Host "Staging SQL '$SqlInstance' is already awake (RUNNABLE)."
    }

    # 2. Wake Staging GCE VM if stopped/terminated.
    $vmStatus = Invoke-GcloudCommand -Arguments @(
        'compute', 'instances', 'describe', $VmName,
        "--zone=$VmZone",
        '--format=value(status)',
        '--quiet'
    )

    $wokeVm = $false
    if ($vmStatus -ne 'RUNNING') {
        Write-Host "Staging VM '$VmName' ($VmZone) is '$vmStatus'; starting it now..."
        [void](Invoke-GcloudCommand -Arguments @(
            'compute', 'instances', 'start', $VmName,
            "--zone=$VmZone",
            '--quiet'
        ))
        $wokeVm = $true
        $deadline = (Get-Date).AddSeconds($VmTimeoutSeconds)
        while ($true) {
            $cur = Invoke-GcloudCommand -Arguments @(
                'compute', 'instances', 'describe', $VmName,
                "--zone=$VmZone",
                '--format=value(status)',
                '--quiet'
            )
            if ($cur -eq 'RUNNING') {
                Write-Host "Staging VM '$VmName' is now RUNNING; waiting ${PostBootSettleSeconds}s for the command-queue agent to start."
                if ($PostBootSettleSeconds -gt 0) {
                    Start-Sleep -Seconds $PostBootSettleSeconds
                }
                break
            }
            if ((Get-Date) -ge $deadline) {
                throw "Timed out waiting for Staging VM '$VmName' to reach RUNNING (last status: '$cur')."
            }
            Start-Sleep -Seconds $PollIntervalSeconds
        }
    }
    else {
        Write-Host "Staging VM '$VmName' is already awake (RUNNING)."
    }

    return [pscustomobject]@{
        WokeSql = $wokeSql
        WokeVm  = $wokeVm
    }
}

if ($env:WSE_INVOKED -eq '1') {
    $vmName = if ([string]::IsNullOrWhiteSpace($env:WSE_VM_NAME)) { 'connect-srv-test' } else { $env:WSE_VM_NAME }
    $vmZone = if ([string]::IsNullOrWhiteSpace($env:WSE_VM_ZONE)) { 'us-east1-d' } else { $env:WSE_VM_ZONE }
    $sqlInstance = if ([string]::IsNullOrWhiteSpace($env:WSE_SQL_INSTANCE)) { 'connect-restore-test' } else { $env:WSE_SQL_INSTANCE }
    $queueName = if ([string]::IsNullOrWhiteSpace($env:WSE_QUEUE_NAME)) { 'commands' } else { $env:WSE_QUEUE_NAME }

    [void](Invoke-WakeStagingEnvironment -VmName $vmName -VmZone $vmZone -SqlInstance $sqlInstance -QueueName $queueName)
}
