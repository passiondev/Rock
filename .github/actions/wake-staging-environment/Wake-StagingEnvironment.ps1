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

    This helper checks Cloud SQL first (bringing activationPolicy=ALWAYS and
    waiting for RUNNABLE) and then starts the GCE VM if TERMINATED/STOPPED.
    When both are already awake during business hours, it completes as a fast
    no-op. Production targets are refused fail-closed.

    Separated from action.yml so Pester executes and verifies every branch
    directly -- see ADR-0002 and
    Tests/PrTestEnvironments/Pester/WakeStagingEnvironment.Tests.ps1.
#>

[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Invoke-GcloudCommand {
    param([Parameter(Mandatory = $true)][string[]]$Arguments)
    $output = & gcloud @Arguments 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "gcloud $($Arguments -join ' ') failed (exit $LASTEXITCODE): $($output -join [Environment]::NewLine)"
    }
    return ($output | Out-String).Trim()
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
        [Parameter(Mandatory = $false)][int]$PostBootSettleSeconds = 20
    )

    # Fail-closed production guard: this action must never touch production.
    if ($QueueName -eq 'commands-prod' -or $VmName -match 'prod' -or $SqlInstance -match 'prod') {
        throw "Refusing to run wake-staging-environment against production target (queue='$QueueName', vm='$VmName', sql='$SqlInstance')."
    }

    # 1. Wake Staging Cloud SQL first so Rock connects cleanly when the VM boots.
    $sqlInfo = Invoke-GcloudCommand -Arguments @(
        'sql', 'instances', 'describe', $SqlInstance,
        '--format=value(settings.activationPolicy,state)',
        '--quiet'
    )
    $sqlParts = @($sqlInfo -split '\s+' | Where-Object { $_ -ne '' })
    $activationPolicy = if ($sqlParts.Count -ge 1) { $sqlParts[0] } else { '' }
    $sqlState = if ($sqlParts.Count -ge 2) { $sqlParts[1] } else { '' }

    $wokeSql = $false
    if ($activationPolicy -ne 'ALWAYS' -or $sqlState -ne 'RUNNABLE') {
        Write-Host "Staging SQL '$SqlInstance' is asleep (activationPolicy='$activationPolicy', state='$sqlState'); waking it now..."
        if ($activationPolicy -ne 'ALWAYS') {
            [void](Invoke-GcloudCommand -Arguments @(
                'sql', 'instances', 'patch', $SqlInstance,
                '--activation-policy=ALWAYS',
                '--quiet'
            ))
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
