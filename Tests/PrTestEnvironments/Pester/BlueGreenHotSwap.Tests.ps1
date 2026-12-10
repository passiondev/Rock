<#
    Unit tests for Tier 1 Atomic Release, Tier 2 IIS ARR Blue/Green Hot-Swap,
    SQL/EF + Plugin Migration Gate, RockJobs isolation, per-slot Lucene
    isolation, junction-safe cleanup, and instant rollback targeting.
#>

BeforeAll {
    Import-Module (Join-Path $PSScriptRoot 'ScriptFunctions.psm1') -Force

    $script:DeployScript = Get-RepositoryPath 'Deployment/PrTestEnvironments/Deploy-RockEnvironment.ps1'
    $script:RollbackScript = Get-RepositoryPath 'Deployment/PrTestEnvironments/Rollback-RockEnvironment.ps1'

    . (Import-ScriptFunction -Path $script:DeployScript -Name @(
        'Ensure-Directory',
        'Remove-DirectoryFast',
        'ConvertTo-NativePath',
        'Test-IsReparseDirectory',
        'Remove-SingleJunctionSafe',
        'New-DirectoryJunction',
        'Remove-DirectoryJunctions',
        'Remove-ReleaseDirectorySafe',
        'Sync-SharedStateJunctions',
        'Resolve-AtomicReleaseLayout',
        'Read-ReleaseState',
        'Write-ReleaseState',
        'Get-WebConfigAppSetting',
        'Set-WebConfigAppSetting',
        'Sync-BlueGreenSlotState',
        'Compare-MigrationSets',
        'Resolve-NextBlueGreenSlot',
        'Get-BlueGreenProxyWebConfig',
        'Write-BlueGreenProxyWebConfig',
        'Ensure-IisProxyAppPool',
        'Set-IisAppPoolRecycleSchedule',
        'Ensure-IisLoopbackSlotSite',
        'Disable-IisStandbySlotAutoStart',
        'Get-VolumeFreeGb',
        'Invoke-PreDeployDiskCleanup'
    ) -Supplied @('Write-DeployStep'))

    . (Import-ScriptFunction -Path $script:RollbackScript -Name @(
        'Resolve-RollbackStatePath',
        'Resolve-RollbackTarget',
        'Write-RollbackProxyWebConfig',
        'Set-RollbackSlotAutoStart'
    ))

    function Write-DeployStep { param([string]$Message) }
}

Describe 'Compare-MigrationSets (automated SQL/EF + plugin migration gate)' {
    It 'approves Blue/Green when all EF and plugin migrations are applied' {
        $result = Compare-MigrationSets `
            -TargetEfIds @('202601010000000_Initial', '202602010000000_AddFeature') `
            -AppliedEfIds @('202601010000000_Initial', '202602010000000_AddFeature') `
            -TargetPluginKeys @('Rock:250', 'com.example.Plugin:1') `
            -AppliedPluginKeys @('rock:250', 'COM.EXAMPLE.PLUGIN:1') `
            -ActiveMinor '19.4' `
            -TargetMinor '19.4'

        $result.HasPendingMigrations | Should -BeFalse
        $result.PendingEfMigrations | Should -BeNullOrEmpty
        $result.PendingPluginMigrations | Should -BeNullOrEmpty
    }

    It 'triggers Tier 1 fallback when an EF migration is pending' {
        $result = Compare-MigrationSets `
            -TargetEfIds @('202601010000000_Initial', '202603010000000_NewColumn') `
            -AppliedEfIds @('202601010000000_Initial') `
            -TargetPluginKeys @() `
            -AppliedPluginKeys @() `
            -ActiveMinor '19.4' `
            -TargetMinor '19.4'

        $result.HasPendingMigrations | Should -BeTrue
        $result.PendingEfMigrations | Should -Be @('202603010000000_NewColumn')
        $result.Reason | Should -Match 'pending EF migration'
    }

    It 'triggers Tier 1 fallback when a plugin migration is pending' {
        $result = Compare-MigrationSets `
            -TargetEfIds @('202601010000000_Initial') `
            -AppliedEfIds @('202601010000000_Initial') `
            -TargetPluginKeys @('Rock:250', 'rocks.pillars.Custom:4') `
            -AppliedPluginKeys @('Rock:250') `
            -ActiveMinor '19.4' `
            -TargetMinor '19.4'

        $result.HasPendingMigrations | Should -BeTrue
        $result.PendingPluginMigrations | Should -Be @('rocks.pillars.Custom:4')
        $result.Reason | Should -Match 'pending plugin migration'
    }

    It 'triggers Tier 1 fallback when App_Data\Run.Migration marker exists' {
        $result = Compare-MigrationSets `
            -HasRunMigrationMarker $true `
            -ActiveMinor '19.4' `
            -TargetMinor '19.4'

        $result.HasPendingMigrations | Should -BeTrue
        $result.Reason | Should -Match 'Run\.Migration'
    }

    It 'triggers Tier 1 fallback on a Rock minor version bump' {
        $result = Compare-MigrationSets `
            -ActiveMinor '19.4' `
            -TargetMinor '19.5'

        $result.HasPendingMigrations | Should -BeTrue
        $result.Reason | Should -Match 'minor version change'
    }

    It 'triggers Tier 1 fallback when ForceFallback is set' {
        $result = Compare-MigrationSets `
            -TargetEfIds @('202601010000000_Initial') `
            -AppliedEfIds @('202601010000000_Initial') `
            -ForceFallback $true

        $result.HasPendingMigrations | Should -BeTrue
        $result.Reason | Should -Match 'ForceTier1Fallback'
    }
}

Describe 'RunJobsInIISContext web.config isolation' {
    It 'reads and flips RunJobsInIISContext without altering sibling keys' {
        $sample = @"
<configuration>
  <appSettings>
    <add key="PasswordKey" value="secret-pw" />
    <add key="RunJobsInIISContext" value="True" />
    <add key="OrgTimeZone" value="Eastern Standard Time" />
  </appSettings>
</configuration>
"@
        Get-WebConfigAppSetting -WebConfig $sample -Key 'RunJobsInIISContext' | Should -Be 'True'

        $updated = Set-WebConfigAppSetting -WebConfig $sample -Key 'RunJobsInIISContext' -Value 'False'
        Get-WebConfigAppSetting -WebConfig $updated -Key 'RunJobsInIISContext' | Should -Be 'False'
        Get-WebConfigAppSetting -WebConfig $updated -Key 'PasswordKey' | Should -Be 'secret-pw'
        Get-WebConfigAppSetting -WebConfig $updated -Key 'OrgTimeZone' | Should -Be 'Eastern Standard Time'
    }

    It 'inserts RunJobsInIISContext when absent from appSettings' {
        $sample = @"
<configuration>
  <appSettings>
    <add key="OrgTimeZone" value="Local" />
  </appSettings>
</configuration>
"@
        $updated = Set-WebConfigAppSetting -WebConfig $sample -Key 'RunJobsInIISContext' -Value 'False'
        Get-WebConfigAppSetting -WebConfig $updated -Key 'RunJobsInIISContext' | Should -Be 'False'
    }
}

Describe 'Resolve-NextBlueGreenSlot' {
    It 'selects blue (18080) when no slot is active yet' {
        $plan = Resolve-NextBlueGreenSlot -CurrentActiveSlot ''
        $plan.NextSlot | Should -Be 'blue'
        $plan.NextPort | Should -Be 18080
        $plan.PreviousSlot | Should -Be ''
    }

    It 'alternates blue -> green (18081) and green -> blue (18080)' {
        $toGreen = Resolve-NextBlueGreenSlot -CurrentActiveSlot 'blue'
        $toGreen.NextSlot | Should -Be 'green'
        $toGreen.NextPort | Should -Be 18081
        $toGreen.PreviousSlot | Should -Be 'blue'
        $toGreen.PreviousPort | Should -Be 18080

        $toBlue = Resolve-NextBlueGreenSlot -CurrentActiveSlot 'green'
        $toBlue.NextSlot | Should -Be 'blue'
        $toBlue.NextPort | Should -Be 18080
        $toBlue.PreviousSlot | Should -Be 'green'
        $toBlue.PreviousPort | Should -Be 18081
    }
}

Describe 'Get-BlueGreenProxyWebConfig (IIS ARR reverse proxy invariants)' {
    It 'sets X-Forwarded-Proto/Host/Port, X-Rock-Slot via customHeaders, and avoids outboundRules' {
        $xmlText = Get-BlueGreenProxyWebConfig -UpstreamPort 18081 -SlotName 'green'

        $xmlText | Should -Match 'url="http://127\.0\.0\.1:18081/\{R:1\}"'
        $xmlText | Should -Match 'name="HTTP_X_FORWARDED_PROTO"\s+value="https"'
        $xmlText | Should -Match 'name="HTTP_X_FORWARDED_HOST"\s+value="\{HTTP_HOST\}"'
        $xmlText | Should -Match 'name="HTTP_X_FORWARDED_PORT"\s+value="443"'
        $xmlText | Should -Match '<add name="X-Rock-Slot" value="green" />'
        $xmlText | Should -Match 'existingResponse="PassThrough"'
        $xmlText | Should -Not -Match '<outboundRules'

        # Must parse as valid XML.
        { [xml]$xmlText } | Should -Not -Throw
    }
}

Describe 'Sync-BlueGreenSlotState & Remove-ReleaseDirectorySafe (Lucene isolation + junction preservation)' {
    BeforeEach {
        $script:Root = Join-Path $TestDrive ('bg-state-' + [guid]::NewGuid().ToString('n'))
        $script:Shared = Join-Path $script:Root 'shared'
        $script:Release = Join-Path $script:Root 'releases/20261208-000001-abc12345'
        New-Item -ItemType Directory -Path (Join-Path $script:Shared 'Content') -Force | Out-Null
        New-Item -ItemType Directory -Path (Join-Path $script:Shared 'App_Data/Files') -Force | Out-Null
        New-Item -ItemType Directory -Path $script:Release -Force | Out-Null
        [System.IO.File]::WriteAllText((Join-Path $script:Shared 'Content/sentinel.txt'), 'keep-me')
        [System.IO.File]::WriteAllText((Join-Path $script:Shared 'App_Data/Files/upload.txt'), 'keep-upload')
    }

    It 'links shared state via junctions while keeping Lucene*, Cache, ChromeEngine, and Logs per-slot isolated' {
        Sync-BlueGreenSlotState -ReleasePath $script:Release -SharedRoot $script:Shared -ActiveSlotPath '' -SharedAssetSourcePath ''

        foreach ($sharedRel in @('Content', 'Uploads', 'App_Data/Files', 'App_Data/Avatar', 'App_Data/Geolocation')) {
            $link = Join-Path $script:Release $sharedRel
            Test-Path -LiteralPath $link | Should -BeTrue
            Test-IsReparseDirectory -Path $link | Should -BeTrue
        }

        foreach ($isolatedRel in @('Logs', 'App_Data/Logs', 'App_Data/Cache', 'App_Data/ChromeEngine', 'App_Data/LuceneSearchIndex', 'App_Data/LuceneContentCollectionIndex')) {
            $dir = Join-Path $script:Release $isolatedRel
            Test-Path -LiteralPath $dir | Should -BeTrue
            Test-IsReparseDirectory -Path $dir | Should -BeFalse
        }
    }

    It 'deletes an old release directory without deleting any files in shared state targets' {
        Sync-BlueGreenSlotState -ReleasePath $script:Release -SharedRoot $script:Shared -ActiveSlotPath '' -SharedAssetSourcePath ''
        [System.IO.File]::WriteAllText((Join-Path $script:Release 'App_Data/LuceneSearchIndex/write.lock'), 'slot-lock')

        Remove-ReleaseDirectorySafe -Path $script:Release

        Test-Path -LiteralPath $script:Release | Should -BeFalse
        Get-Content -Raw -Path (Join-Path $script:Shared 'Content/sentinel.txt') | Should -Be 'keep-me'
        Get-Content -Raw -Path (Join-Path $script:Shared 'App_Data/Files/upload.txt') | Should -Be 'keep-upload'
    }
}

Describe 'Resolve-RollbackTarget (instant Blue/Green & Tier 1 rollback)' {
    BeforeEach {
        $script:Root = Join-Path $TestDrive ('rollback-' + [guid]::NewGuid().ToString('n'))
        $script:PrevRel = Join-Path $script:Root 'releases/20261208-000001-prev0000'
        $script:CurrRel = Join-Path $script:Root 'releases/20261208-000002-curr0000'
        New-Item -ItemType Directory -Path $script:PrevRel -Force | Out-Null
        New-Item -ItemType Directory -Path $script:CurrRel -Force | Out-Null
    }

    It 'targets the previous slot and release from BlueGreen releases-state.json' {
        $state = [pscustomobject]@{
            strategy            = 'BlueGreen'
            siteName            = 'rock-staging'
            appPoolName         = 'rock-staging'
            activeReleasePath   = $script:CurrRel
            activeSha           = 'curr0000'
            previousReleasePath = $script:PrevRel
            previousSha         = 'prev0000'
            activeSlot          = 'green'
            previousSlot        = 'blue'
            activePort          = 18081
            previousPort        = 18080
        }

        $target = Resolve-RollbackTarget -State $state
        $target.TargetPath | Should -Be $script:PrevRel
        $target.TargetSlot | Should -Be 'blue'
        $target.TargetPort | Should -Be 18080
        $target.Strategy | Should -Be 'BlueGreen'
    }

    It 'refuses rollback when previousReleasePath is missing' {
        $state = [pscustomobject]@{
            strategy            = 'BlueGreen'
            siteName            = 'rock-staging'
            appPoolName         = 'rock-staging'
            activeReleasePath   = $script:CurrRel
            previousReleasePath = ''
            activeSlot          = 'blue'
            previousSlot        = ''
            activePort          = 18080
            previousPort        = 0
        }

        { Resolve-RollbackTarget -State $state } | Should -Throw '*No previous release*'
    }
}

Describe 'Write-BlueGreenProxyWebConfig & Write-RollbackProxyWebConfig (atomic cutover)' {
    BeforeEach {
        $script:ProxyDir = Join-Path $TestDrive ('proxy-' + [guid]::NewGuid().ToString('n'))
    }

    It 'creates, atomically replaces on slot flip, leaves no .tmp file, and skips identical rewrites' {
        Write-BlueGreenProxyWebConfig -ProxyRoot $script:ProxyDir -UpstreamPort 18080 -SlotName 'blue'
        $cfgPath = Join-Path $script:ProxyDir 'web.config'
        Test-Path -LiteralPath $cfgPath | Should -BeTrue
        Test-Path -LiteralPath "$cfgPath.tmp" | Should -BeFalse
        (Get-Content -Raw -LiteralPath $cfgPath) | Should -Match 'http://127\.0\.0\.1:18080/\{R:1\}'

        # Backdate timestamp so an unnecessary rewrite would be detectable.
        $sentinelTime = (Get-Date).ToUniversalTime().AddMinutes(-5)
        [System.IO.File]::SetLastWriteTimeUtc($cfgPath, $sentinelTime)
        Write-BlueGreenProxyWebConfig -ProxyRoot $script:ProxyDir -UpstreamPort 18080 -SlotName 'blue'
        [System.IO.File]::GetLastWriteTimeUtc($cfgPath) | Should -Be $sentinelTime

        # Flipping slots atomically replaces the existing web.config.
        Write-BlueGreenProxyWebConfig -ProxyRoot $script:ProxyDir -UpstreamPort 18081 -SlotName 'green'
        Test-Path -LiteralPath "$cfgPath.tmp" | Should -BeFalse
        (Get-Content -Raw -LiteralPath $cfgPath) | Should -Match 'http://127\.0\.0\.1:18081/\{R:1\}'
        (Get-Content -Raw -LiteralPath $cfgPath) | Should -Match '<add name="X-Rock-Slot" value="green" />'

        # Rollback writer also atomically flips back with zero stray .tmp files.
        Write-RollbackProxyWebConfig -ProxyRoot $script:ProxyDir -UpstreamPort 18080 -SlotName 'blue'
        Test-Path -LiteralPath "$cfgPath.tmp" | Should -BeFalse
        (Get-Content -Raw -LiteralPath $cfgPath) | Should -Match 'http://127\.0\.0\.1:18080/\{R:1\}'
        (Get-Content -Raw -LiteralPath $cfgPath) | Should -Match '<add name="X-Rock-Slot" value="blue" />'
    }
}

Describe 'Ensure-IisProxyAppPool (zero-churn idempotent cutover)' {
    BeforeAll {
        if (-not (Get-Command New-WebAppPool -ErrorAction SilentlyContinue)) {
            function script:New-WebAppPool { param([string]$Name) }
        }
    }

    It 'performs zero Set-ItemProperty writes across every IIS return shape when the live proxy pool is already configured' {
        $runtimeShapes = @(Get-IisReturnShape -Kind ApplicationPool -Value '')
        $identityShapes = @(Get-IisReturnShape -Kind ApplicationPool -Value 'ApplicationPoolIdentity')
        $startModeShapes = @(Get-IisReturnShape -Kind ApplicationPool -Value 'AlwaysRunning')

        for ($i = 0; $i -lt $runtimeShapes.Count; $i++) {
            $script:SetCalls = @()
            $script:CurRuntimeShape = $runtimeShapes[$i]
            $script:CurIdentityShape = $identityShapes[$i]
            $script:CurStartModeShape = $startModeShapes[$i]
            Mock Test-Path { return $true } -ParameterFilter { $Path -like 'IIS:\AppPools\*' }
            Mock New-WebAppPool { throw 'Should not recreate existing proxy pool' }
            Mock Get-ItemProperty {
                switch ($Name) {
                    'managedRuntimeVersion'          { return $script:CurRuntimeShape }
                    'processModel.identityType'      { return $script:CurIdentityShape }
                    'processModel.idleTimeout'       { return [TimeSpan]::Zero }
                    'startMode'                      { return $script:CurStartModeShape }
                    'recycling.periodicRestart.time' { return [TimeSpan]::Zero }
                }
            } -ParameterFilter { $Path -like 'IIS:\AppPools\*' }
            Mock Set-ItemProperty { $script:SetCalls += $Name } -ParameterFilter { $Path -like 'IIS:\AppPools\*' }

            Ensure-IisProxyAppPool -ProxyPoolName 'rock-production-proxy'

            $script:SetCalls.Count | Should -Be 0
        }
    }

    It 'treats IIS numeric enum values (identityType=4, startMode=1) as already matching' {
        $script:SetCalls = @()
        $script:NumIdentity = @(Get-IisReturnShape -Kind ApplicationPool -Value '4')[0]
        $script:NumStartMode = @(Get-IisReturnShape -Kind ApplicationPool -Value '1')[0]
        Mock Test-Path { return $true } -ParameterFilter { $Path -like 'IIS:\AppPools\*' }
        Mock Get-ItemProperty {
            switch ($Name) {
                'managedRuntimeVersion'          { return '' }
                'processModel.identityType'      { return $script:NumIdentity }
                'processModel.idleTimeout'       { return [TimeSpan]::Zero }
                'startMode'                      { return $script:NumStartMode }
                'recycling.periodicRestart.time' { return [TimeSpan]::Zero }
            }
        } -ParameterFilter { $Path -like 'IIS:\AppPools\*' }
        Mock Set-ItemProperty { $script:SetCalls += $Name } -ParameterFilter { $Path -like 'IIS:\AppPools\*' }

        Ensure-IisProxyAppPool -ProxyPoolName 'rock-production-proxy'

        $script:SetCalls.Count | Should -Be 0
    }

    It 'updates only drifted properties on the proxy pool' {
        $script:SetCalls = @()
        $script:DriftedRuntime = @(Get-IisReturnShape -Kind ApplicationPool -Value 'v4.0')[0]
        $script:OkIdentity = @(Get-IisReturnShape -Kind ApplicationPool -Value 'ApplicationPoolIdentity')[0]
        $script:OkStartMode = @(Get-IisReturnShape -Kind ApplicationPool -Value 'AlwaysRunning')[0]
        Mock Test-Path { return $true } -ParameterFilter { $Path -like 'IIS:\AppPools\*' }
        Mock Get-ItemProperty {
            switch ($Name) {
                'managedRuntimeVersion'          { return $script:DriftedRuntime }
                'processModel.identityType'      { return $script:OkIdentity }
                'processModel.idleTimeout'       { return [TimeSpan]::FromMinutes(20) }
                'startMode'                      { return $script:OkStartMode }
                'recycling.periodicRestart.time' { return [TimeSpan]::Zero }
            }
        } -ParameterFilter { $Path -like 'IIS:\AppPools\*' }
        Mock Set-ItemProperty { $script:SetCalls += $Name } -ParameterFilter { $Path -like 'IIS:\AppPools\*' }

        Ensure-IisProxyAppPool -ProxyPoolName 'rock-production-proxy'

        $script:SetCalls | Should -Be @('managedRuntimeVersion', 'processModel.idleTimeout')
    }
}

Describe 'Invoke-PreDeployDiskCleanup (online zero-downtime guarantee)' {
    It 'reclaims unverified shared App_Data without stopping the live proxy app pool' {
        $envDir = Join-Path $TestDrive 'bg-cleanup-env'
        $sharedDir = Join-Path $envDir 'shared'
        $sharedAppData = Join-Path $sharedDir 'App_Data'
        New-Item -ItemType Directory -Path $sharedAppData -Force | Out-Null
        Set-Content -LiteralPath (Join-Path $sharedAppData 'stale.tmp') -Value 'old'

        $script:StoppedPools = @()
        function Stop-EnvironmentAppPool { param([string]$Name) $script:StoppedPools += $Name }
        function Stop-WebAppPool { param([string]$Name) $script:StoppedPools += $Name }

        Invoke-PreDeployDiskCleanup `
            -EnvironmentPath $envDir `
            -SharedRoot $sharedDir `
            -AppPoolName 'rock-production-proxy'

        $script:StoppedPools.Count | Should -Be 0
        (Test-Path -LiteralPath $sharedAppData) | Should -BeFalse
    }

    It 'preserves Blue/Green shared App_Data (Files/Avatar/Geolocation) and stamps .atomic-clean-v1' {
        $envDir = Join-Path $TestDrive 'bg-preserve-env'
        $sharedDir = Join-Path $envDir 'shared'
        $filesDir = Join-Path $sharedDir 'App_Data/Files'
        New-Item -ItemType Directory -Path $filesDir -Force | Out-Null
        $userUpload = Join-Path $filesDir 'important-upload.pdf'
        Set-Content -LiteralPath $userUpload -Value 'keep-me'

        Invoke-PreDeployDiskCleanup `
            -EnvironmentPath $envDir `
            -SharedRoot $sharedDir `
            -AppPoolName 'rock-production-proxy'

        (Test-Path -LiteralPath $userUpload) | Should -BeTrue
        (Test-Path -LiteralPath (Join-Path $sharedDir 'App_Data/.atomic-clean-v1')) | Should -BeTrue
    }

    It 'Sync-SharedStateJunctions stamps shared App_Data/.atomic-clean-v1 for Blue/Green App_Data subpaths' {
        $root = Join-Path $TestDrive 'bg-subpath-marker'
        $releaseDir = Join-Path $root 'release'
        $sharedDir = Join-Path $root 'shared'
        New-Item -ItemType Directory -Path (Join-Path $releaseDir 'App_Data') -Force | Out-Null

        Sync-SharedStateJunctions `
            -ReleasePath $releaseDir `
            -SharedRoot $sharedDir `
            -DirectoryNames @('App_Data/Files', 'App_Data/Avatar', 'App_Data/Geolocation')

        (Test-Path -LiteralPath (Join-Path $sharedDir 'App_Data/.atomic-clean-v1')) | Should -BeTrue
    }
}

Describe 'Ensure-IisLoopbackSlotSite and Set-IisAppPoolRecycleSchedule (recycle validation & jobs isolation)' {
    BeforeAll {
        foreach ($cmdName in @('New-WebAppPool', 'New-Website', 'Get-WebBinding', 'New-WebBinding')) {
            if (-not (Get-Command $cmdName -ErrorAction SilentlyContinue)) {
                Set-Item -Path "Function:script:$cmdName" -Value { param() }
            }
        }
    }

    It 'rejects invalid, negative, >=24h, non-canonical, and DST-window RecycleTime BEFORE touching IIS' {
        $script:IisMutated = $false
        Mock Test-Path { return $true }
        Mock New-WebAppPool { $script:IisMutated = $true }
        Mock Set-ItemProperty { $script:IisMutated = $true }
        Mock Clear-ItemProperty { $script:IisMutated = $true }
        Mock New-ItemProperty { $script:IisMutated = $true }

        foreach ($bad in @('', '  ', '-01:00:00', '24:00:00', '25:00:00', '1.00:00:00', '04:00', '4:00:00', '04:00:00.500', '01:00:00', '02:30:00', 'not-a-time')) {
            { Ensure-IisLoopbackSlotSite -SlotSiteName 'rock-prod-jobs' -SlotPoolName 'rock-prod-jobs' -PhysicalPath 'C:\inetpub\jobs-site' -Port 18099 -RecycleTime $bad } | Should -Throw
        }
        $script:IisMutated | Should -BeFalse
    }

    It 'configures 23:30:00 recycle and disallowOverlappingRotation=$true for the jobs pool' {
        $script:Applied = @{}
        $script:NewSchedules = @()
        $script:ClearedSchedules = 0
        Mock Test-Path { return $true }
        Mock Get-ItemProperty { return $null }
        Mock Set-ItemProperty { $script:Applied[$Name] = $Value }
        Mock Clear-ItemProperty { $script:ClearedSchedules++ }
        Mock New-ItemProperty { $script:NewSchedules += $Value.value }
        Mock Get-WebBinding { return @([pscustomobject]@{ bindingInformation = '127.0.0.1:18099:' }) }

        Ensure-IisLoopbackSlotSite -SlotSiteName 'rock-prod-jobs' -SlotPoolName 'rock-prod-jobs' -PhysicalPath 'C:\inetpub\jobs-site' -Port 18099 -RecycleTime '23:30:00' -DisallowOverlappingRotation $true

        $script:Applied['recycling.periodicRestart.time'] | Should -Be ([TimeSpan]::Zero)
        $script:Applied['recycling.disallowOverlappingRotation'] | Should -BeTrue
        $script:ClearedSchedules | Should -Be 1
        $script:NewSchedules | Should -Be @('23:30:00')
    }

    It 'is idempotent (zero IIS mutations) when slot properties and schedule already match' {
        $script:Mutations = @()
        Mock Test-Path { return $true }
        Mock Get-ItemProperty {
            switch ($Name) {
                'managedRuntimeVersion'                 { return 'v4.0' }
                'processModel.identityType'             { return '4' }
                'processModel.idleTimeout'              { return [TimeSpan]::Zero }
                'autoStart'                             { return $true }
                'startMode'                             { return '1' }
                'processModel.startupTimeLimit'         { return [TimeSpan]::FromMinutes(5) }
                'recycling.periodicRestart.time'        { return [TimeSpan]::Zero }
                'recycling.disallowOverlappingRotation' { return $true }
                'recycling.periodicRestart.schedule'    { return [pscustomobject]@{ Collection = @([pscustomobject]@{ value = [TimeSpan]::Parse('23:30:00') }) } }
                'physicalPath'                          { return 'C:\inetpub\jobs-site' }
                'applicationPool'                       { return 'rock-prod-jobs' }
                'serverAutoStart'                       { return $true }
                'applicationDefaults.preloadEnabled'    { return $true }
            }
        }
        Mock Set-ItemProperty { $script:Mutations += "set:$Name" }
        Mock Clear-ItemProperty { $script:Mutations += "clear:$Name" }
        Mock New-ItemProperty { $script:Mutations += "new:$Name" }
        Mock Get-WebBinding { return @([pscustomobject]@{ bindingInformation = '127.0.0.1:18099:' }) }

        Ensure-IisLoopbackSlotSite -SlotSiteName 'rock-prod-jobs' -SlotPoolName 'rock-prod-jobs' -PhysicalPath 'C:\inetpub\jobs-site' -Port 18099 -RecycleTime '23:30:00' -DisallowOverlappingRotation $true

        $script:Mutations.Count | Should -Be 0
    }

    It 'handles null Collection under StrictMode and clears duplicate recycle entries cleanly' {
        $script:Cleared = 0
        $script:Added = @()
        Mock Get-ItemProperty {
            if ($Name -eq 'recycling.periodicRestart.time') { return [TimeSpan]::Zero }
            if ($Name -eq 'recycling.periodicRestart.schedule') { return [pscustomobject]@{ Collection = $null } }
            return $null
        }
        Mock Set-ItemProperty {}
        Mock Clear-ItemProperty { $script:Cleared++ }
        Mock New-ItemProperty { $script:Added += $Value.value }

        Set-IisAppPoolRecycleSchedule -AppPoolName 'rock-prod-jobs' -RecycleTime '23:30:00'
        $script:Cleared | Should -Be 1
        $script:Added | Should -Be @('23:30:00')

        $script:Cleared = 0
        $script:Added = @()
        Mock Get-ItemProperty {
            if ($Name -eq 'recycling.periodicRestart.time') { return [TimeSpan]::Zero }
            if ($Name -eq 'recycling.periodicRestart.schedule') {
                return [pscustomobject]@{ Collection = @([pscustomobject]@{ value = '23:30:00' }, [pscustomobject]@{ value = '23:30:00' }) }
            }
            return $null
        }
        Set-IisAppPoolRecycleSchedule -AppPoolName 'rock-prod-jobs' -RecycleTime '23:30:00'
        $script:Cleared | Should -Be 1
        $script:Added | Should -Be @('23:30:00')
    }
}

Describe 'Standby slot auto-start lifecycle (prevent booting parked slots on OS reboot)' {
    It 'disables autoStart, serverAutoStart, and preloadEnabled on retired standby slot' {
        $script:Applied = @{}
        Mock Test-Path { return $true }
        Mock Get-ItemProperty { return $true }
        Mock Set-ItemProperty { $script:Applied["$Path::$Name"] = $Value }

        Disable-IisStandbySlotAutoStart -SlotName 'rock-production-green'

        $script:Applied['IIS:\AppPools\rock-production-green::autoStart'] | Should -BeFalse
        $script:Applied['IIS:\Sites\rock-production-green::serverAutoStart'] | Should -BeFalse
        $script:Applied['IIS:\Sites\rock-production-green::applicationDefaults.preloadEnabled'] | Should -BeFalse
    }

    It 'is idempotent when retired standby slot already has auto-start disabled' {
        $script:Mutations = @()
        Mock Test-Path { return $true }
        Mock Get-ItemProperty { return $false }
        Mock Set-ItemProperty { $script:Mutations += "$Path::$Name=$Value" }

        Disable-IisStandbySlotAutoStart -SlotName 'rock-production-green'

        $script:Mutations.Count | Should -Be 0
    }

    It 're-enables autoStart, serverAutoStart, and preloadEnabled when Ensure-IisLoopbackSlotSite promotes a parked slot' {
        $script:Applied = @{}
        Mock Test-Path { return $true }
        Mock Get-ItemProperty {
            switch ($Name) {
                'autoStart'                          { return $false }
                'serverAutoStart'                    { return $false }
                'applicationDefaults.preloadEnabled' { return $false }
                default                              { return $null }
            }
        }
        Mock Set-ItemProperty { $script:Applied["$Path::$Name"] = $Value }
        Mock Clear-ItemProperty {}
        Mock New-ItemProperty {}
        Mock Get-WebBinding { return @([pscustomobject]@{ bindingInformation = '127.0.0.1:18081:' }) }

        Ensure-IisLoopbackSlotSite -SlotSiteName 'rock-production-green' -SlotPoolName 'rock-production-green' -PhysicalPath 'C:\inetpub\releases\next' -Port 18081

        $script:Applied['IIS:\AppPools\rock-production-green::autoStart'] | Should -BeTrue
        $script:Applied['IIS:\Sites\rock-production-green::serverAutoStart'] | Should -BeTrue
        $script:Applied['IIS:\Sites\rock-production-green::applicationDefaults.preloadEnabled'] | Should -BeTrue
    }

    It 'toggles rollback target slot on and retired slot off symmetrically via Set-RollbackSlotAutoStart' {
        $script:Applied = @{}
        Mock Test-Path { return $true }
        Mock Get-ItemProperty { return $null }
        Mock Set-ItemProperty { $script:Applied["$Path::$Name"] = $Value }

        Set-RollbackSlotAutoStart -SlotName 'rock-production-green' -Enabled $true
        Set-RollbackSlotAutoStart -SlotName 'rock-production-blue' -Enabled $false

        $script:Applied['IIS:\AppPools\rock-production-green::autoStart'] | Should -BeTrue
        $script:Applied['IIS:\Sites\rock-production-green::serverAutoStart'] | Should -BeTrue
        $script:Applied['IIS:\Sites\rock-production-green::applicationDefaults.preloadEnabled'] | Should -BeTrue
        $script:Applied['IIS:\AppPools\rock-production-blue::autoStart'] | Should -BeFalse
        $script:Applied['IIS:\Sites\rock-production-blue::serverAutoStart'] | Should -BeFalse
        $script:Applied['IIS:\Sites\rock-production-blue::applicationDefaults.preloadEnabled'] | Should -BeFalse
    }
}
