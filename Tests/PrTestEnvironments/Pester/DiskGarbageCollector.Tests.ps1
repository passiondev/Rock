<#
    Unit tests for automated daily host disk garbage collection in
    Invoke-PrEnvironmentCleanup.ps1 and Invoke-PrEnvironmentCommandQueue.ps1.
#>

BeforeAll {
    Import-Module (Join-Path $PSScriptRoot 'ScriptFunctions.psm1') -Force

    $script:CleanupScript = Get-RepositoryPath 'Deployment/PrTestEnvironments/Invoke-PrEnvironmentCleanup.ps1'
    $script:QueueScript = Get-RepositoryPath 'Deployment/PrTestEnvironments/Invoke-PrEnvironmentCommandQueue.ps1'

    . (Import-ScriptFunction -Path $script:CleanupScript -Name @('Invoke-HostDiskGarbageCollection'))
    . (Import-ScriptFunction -Path $script:QueueScript -Name @('Test-DiskGarbageCollectionDue', 'Invoke-ScheduledDiskGarbageCollection'))
}

Describe 'Invoke-HostDiskGarbageCollection' {
    BeforeEach {
        $script:Root = Join-Path $TestDrive ('gc-' + [guid]::NewGuid().ToString('n'))
        $script:EnvRoot = Join-Path $script:Root 'RockTestEnvs'
        $script:LogsRoot = Join-Path $script:Root 'LogFiles/W3SVC1'
        $script:TempRoot = Join-Path $script:Root 'Temp'
        foreach ($d in @($script:EnvRoot, $script:LogsRoot, $script:TempRoot)) {
            New-Item -ItemType Directory -Path $d -Force | Out-Null
        }
        $script:NowUtc = [DateTime]::new(2026, 12, 8, 19, 0, 0, [DateTimeKind]::Utc)
    }

    It 'prunes aged IIS logs and stale temp files while keeping recent files intact' {
        $oldLog = Join-Path $script:LogsRoot 'u_ex261101.log'
        $newLog = Join-Path $script:LogsRoot 'u_ex261208.log'
        [System.IO.File]::WriteAllText($oldLog, 'old')
        [System.IO.File]::WriteAllText($newLog, 'new')
        (Get-Item $oldLog).LastWriteTimeUtc = $script:NowUtc.AddDays(-10)
        (Get-Item $newLog).LastWriteTimeUtc = $script:NowUtc.AddDays(-1)

        $rockTmp = Join-Path $script:TempRoot 'rock-mig-inspect-abc.tmp'
        $keepTmp = Join-Path $script:TempRoot 'recent-other.txt'
        [System.IO.File]::WriteAllText($rockTmp, 'tmp')
        [System.IO.File]::WriteAllText($keepTmp, 'keep')
        (Get-Item $keepTmp).LastWriteTimeUtc = $script:NowUtc.AddHours(-2)

        $res = Invoke-HostDiskGarbageCollection `
            -EnvironmentRoot $script:EnvRoot `
            -IisLogsPath $script:LogsRoot `
            -TempPath $script:TempRoot `
            -LogRetentionDays 7 `
            -NowUtc $script:NowUtc

        $res.PrunedLogs | Should -Be 1
        $res.PrunedTemp | Should -Be 1
        Test-Path -LiteralPath $oldLog | Should -BeFalse
        Test-Path -LiteralPath $newLog | Should -BeTrue
        Test-Path -LiteralPath $rockTmp | Should -BeFalse
        Test-Path -LiteralPath $keepTmp | Should -BeTrue
    }

    It 'removes orphaned pr-<N> directories and stale extracts without touching staging or SharedStorage' {
        $stagingDir = Join-Path $script:EnvRoot 'staging'
        $stagingExtract = Join-Path $stagingDir 'extract'
        $sharedStorage = Join-Path $script:EnvRoot 'SharedStorage'
        $orphanPr = Join-Path $script:EnvRoot 'pr-99'
        $activePr = Join-Path $script:EnvRoot 'pr-100'
        foreach ($d in @($stagingExtract, $sharedStorage, $orphanPr, $activePr)) {
            New-Item -ItemType Directory -Path $d -Force | Out-Null
        }
        [System.IO.File]::WriteAllText((Join-Path $stagingDir 'releases-state.json'), '{}')
        [System.IO.File]::WriteAllText((Join-Path $activePr 'env.json'), '{"prNumber":100}')
        (Get-Item $orphanPr).LastWriteTimeUtc = $script:NowUtc.AddDays(-3)
        (Get-Item $stagingDir).LastWriteTimeUtc = $script:NowUtc.AddDays(-10)
        (Get-Item $sharedStorage).LastWriteTimeUtc = $script:NowUtc.AddDays(-10)

        $res = Invoke-HostDiskGarbageCollection `
            -EnvironmentRoot $script:EnvRoot `
            -IisLogsPath $script:LogsRoot `
            -TempPath $script:TempRoot `
            -NowUtc $script:NowUtc

        $res.PrunedStagingTmp | Should -Be 1
        $res.PrunedOrphanPrs | Should -Be 1
        Test-Path -LiteralPath $orphanPr | Should -BeFalse
        Test-Path -LiteralPath $stagingExtract | Should -BeFalse
        Test-Path -LiteralPath $stagingDir | Should -BeTrue
        Test-Path -LiteralPath $sharedStorage | Should -BeTrue
        Test-Path -LiteralPath $activePr | Should -BeTrue
    }

    It 'never touches EnvironmentRoot when -SkipPrEnvironments is set (production safety)' {
        $orphanPr = Join-Path $script:EnvRoot 'pr-99'
        New-Item -ItemType Directory -Path $orphanPr -Force | Out-Null
        (Get-Item $orphanPr).LastWriteTimeUtc = $script:NowUtc.AddDays(-10)

        $res = Invoke-HostDiskGarbageCollection `
            -EnvironmentRoot $script:EnvRoot `
            -IisLogsPath $script:LogsRoot `
            -TempPath $script:TempRoot `
            -SkipPrEnvironments `
            -NowUtc $script:NowUtc

        $res.PrunedOrphanPrs | Should -Be 0
        Test-Path -LiteralPath $orphanPr | Should -BeTrue
    }
}

Describe 'Test-DiskGarbageCollectionDue (24h self-throttle)' {
    BeforeEach {
        $script:Stamp = Join-Path $TestDrive ('last-gc-' + [guid]::NewGuid().ToString('n') + '.txt')
        $script:NowUtc = [DateTime]::new(2026, 12, 8, 19, 0, 0, [DateTimeKind]::Utc)
    }

    It 'returns true when no stamp exists or more than 24h have elapsed' {
        Test-DiskGarbageCollectionDue -StampPath $script:Stamp -IntervalHours 24 -NowUtc $script:NowUtc | Should -BeTrue

        [System.IO.File]::WriteAllText($script:Stamp, $script:NowUtc.AddHours(-25).ToString('o'))
        Test-DiskGarbageCollectionDue -StampPath $script:Stamp -IntervalHours 24 -NowUtc $script:NowUtc | Should -BeTrue
    }

    It 'returns false when a run occurred within the last 24h' {
        [System.IO.File]::WriteAllText($script:Stamp, $script:NowUtc.AddHours(-3).ToString('o'))
        Test-DiskGarbageCollectionDue -StampPath $script:Stamp -IntervalHours 24 -NowUtc $script:NowUtc | Should -BeFalse
    }
}
