<#
    Guards against the UTC-runner -> Eastern-Time-VM zip timestamp shift that
    froze Rock's Obsidian cache-busting fingerprint on production (2026-12-08):

    CI builds the RockWeb zip on UTC GitHub runners whose ZIP DOS headers carry
    no timezone. When an extractor unpacks that archive on a Windows Server in
    Eastern Time (UTC-5 / UTC-4), every extracted file lands 4 to 5 hours in the
    future. Rock's ObsidianFingerprintManager filters out future timestamps
    (`.Where( d => d < now )`), so Rock keeps emitting the previous deploy's
    `?v=...` fingerprint while Web.config's 365-day static cache header keeps
    returning browsers on stale Obsidian JS bundles.
#>

BeforeAll {
    Import-Module (Join-Path $PSScriptRoot 'ScriptFunctions.psm1') -Force
    Add-Type -AssemblyName System.IO.Compression.FileSystem

    $script:DeployRockScript = Get-RepositoryPath 'Deployment/PrTestEnvironments/Deploy-RockEnvironment.ps1'
    $script:DeployPrScript = Get-RepositoryPath 'Deployment/PrTestEnvironments/Deploy-PrEnvironment.ps1'

    . (Import-ScriptFunction -Path $script:DeployRockScript -Name 'Repair-ExtractedArtifactTimestamps')

    function New-TestZipWithDosTimestamp {
        param(
            [Parameter(Mandatory = $true)][string]$ZipPath,
            [Parameter(Mandatory = $true)][string]$EntryName,
            [Parameter(Mandatory = $true)][DateTime]$DosWallClock,
            [Parameter(Mandatory = $false)][string]$Content = 'console.log("ok");'
        )

        if (Test-Path -LiteralPath $ZipPath) { Remove-Item -LiteralPath $ZipPath -Force }
        $stream = [System.IO.File]::Open($ZipPath, [System.IO.FileMode]::CreateNew)
        $archive = New-Object System.IO.Compression.ZipArchive($stream, [System.IO.Compression.ZipArchiveMode]::Create)
        try {
            $entry = $archive.CreateEntry($EntryName, [System.IO.Compression.CompressionLevel]::Fastest)
            $entry.LastWriteTime = New-Object DateTimeOffset($DosWallClock, [TimeSpan]::Zero)
            $writer = New-Object System.IO.StreamWriter($entry.Open())
            try {
                $writer.Write($Content)
            }
            finally {
                $writer.Dispose()
            }
        }
        finally {
            $archive.Dispose()
            $stream.Dispose()
        }
    }
}

Describe 'Repair-ExtractedArtifactTimestamps' {

    BeforeEach {
        $script:WorkDir = Join-Path $TestDrive ('ts-' + [guid]::NewGuid().ToString('n'))
        $script:ExtractDir = Join-Path $script:WorkDir 'extracted'
        $script:ZipPath = Join-Path $script:WorkDir 'artifact.zip'
        New-Item -ItemType Directory -Path (Join-Path $script:ExtractDir 'Obsidian/Blocks/Communication') -Force | Out-Null
        $script:WizardFile = Join-Path $script:ExtractDir 'Obsidian/Blocks/Communication/communicationEntryWizard.obs.js'
        Set-Content -Path $script:WizardFile -Value 'console.log("smsCostEstimate");' -NoNewline
    }

    It 'restores true UTC build time when an EST (UTC-5) host expanded naive DOS timestamps 5 hours into the future' {
        $buildUtc = New-Object DateTime(2026, 12, 8, 14, 8, 52, [DateTimeKind]::Utc)
        $nowUtc = New-Object DateTime(2026, 12, 8, 14, 15, 0, [DateTimeKind]::Utc)
        New-TestZipWithDosTimestamp -ZipPath $script:ZipPath `
            -EntryName 'Obsidian/Blocks/Communication/communicationEntryWizard.obs.js' `
            -DosWallClock (New-Object DateTime(2026, 12, 8, 14, 8, 52, [DateTimeKind]::Unspecified))

        # Simulate what Expand-Archive / ZipFile writes on an EST (UTC-5) VM:
        # 14:08:52 EST = 19:08:52 UTC (5 hours in the future).
        (Get-Item -LiteralPath $script:WizardFile).LastWriteTimeUtc = New-Object DateTime(2026, 12, 8, 19, 8, 52, [DateTimeKind]::Utc)

        $result = Repair-ExtractedArtifactTimestamps -Path $script:ExtractDir -ArtifactPath $script:ZipPath -NowUtc $nowUtc

        $result.Adjusted | Should -Be 1
        $result.Clamped | Should -Be 0
        (Get-Item -LiteralPath $script:WizardFile).LastWriteTimeUtc | Should -Be $buildUtc
    }

    It 'does not double-shift files whose extractor already honoured a UTC extra field' {
        $buildUtc = New-Object DateTime(2026, 12, 8, 14, 8, 52, [DateTimeKind]::Utc)
        $nowUtc = New-Object DateTime(2026, 12, 8, 14, 15, 0, [DateTimeKind]::Utc)
        New-TestZipWithDosTimestamp -ZipPath $script:ZipPath `
            -EntryName 'Obsidian/Blocks/Communication/communicationEntryWizard.obs.js' `
            -DosWallClock (New-Object DateTime(2026, 12, 8, 14, 8, 52, [DateTimeKind]::Unspecified))

        # Simulate 7z honouring an Info-ZIP UT extra field: file already has true UTC.
        (Get-Item -LiteralPath $script:WizardFile).LastWriteTimeUtc = $buildUtc

        $result = Repair-ExtractedArtifactTimestamps -Path $script:ExtractDir -ArtifactPath $script:ZipPath -NowUtc $nowUtc

        $result.Adjusted | Should -Be 0
        $result.Clamped | Should -Be 0
        (Get-Item -LiteralPath $script:WizardFile).LastWriteTimeUtc | Should -Be $buildUtc
    }

    It 'clamps clock-skewed future timestamps to strictly before NowUtc so ObsidianFingerprintManager accepts them' {
        $nowUtc = New-Object DateTime(2026, 12, 8, 14, 15, 0, [DateTimeKind]::Utc)
        # Runner clock 90 seconds ahead of the VM clock.
        New-TestZipWithDosTimestamp -ZipPath $script:ZipPath `
            -EntryName 'Obsidian/Blocks/Communication/communicationEntryWizard.obs.js' `
            -DosWallClock (New-Object DateTime(2026, 12, 8, 14, 16, 30, [DateTimeKind]::Unspecified))

        (Get-Item -LiteralPath $script:WizardFile).LastWriteTimeUtc = New-Object DateTime(2026, 12, 8, 19, 16, 30, [DateTimeKind]::Utc)

        $result = Repair-ExtractedArtifactTimestamps -Path $script:ExtractDir -ArtifactPath $script:ZipPath -NowUtc $nowUtc

        $result.Adjusted | Should -Be 1
        $result.Clamped | Should -Be 1
        $fixedUtc = (Get-Item -LiteralPath $script:WizardFile).LastWriteTimeUtc
        $fixedUtc | Should -Be ($nowUtc.AddSeconds(-1))
        $fixedUtc | Should -BeLessThan $nowUtc
    }

    It 'falls back to reinterpreting host-local wall-clock time as UTC when ArtifactPath is omitted' {
        $est = [System.TimeZoneInfo]::CreateCustomTimeZone('TestEST', [TimeSpan]::FromHours(-5), 'TestEST', 'TestEST')
        $edt = [System.TimeZoneInfo]::CreateCustomTimeZone('TestEDT', [TimeSpan]::FromHours(-4), 'TestEDT', 'TestEDT')
        $nowUtc = New-Object DateTime(2026, 12, 8, 14, 15, 0, [DateTimeKind]::Utc)

        # EST: 14:08:52 local == 19:08:52 UTC -> restores 14:08:52 UTC.
        (Get-Item -LiteralPath $script:WizardFile).LastWriteTimeUtc = New-Object DateTime(2026, 12, 8, 19, 8, 52, [DateTimeKind]::Utc)
        $resEst = Repair-ExtractedArtifactTimestamps -Path $script:ExtractDir -NowUtc $nowUtc -HostTimeZone $est
        $resEst.Adjusted | Should -Be 1
        (Get-Item -LiteralPath $script:WizardFile).LastWriteTimeUtc | Should -Be (New-Object DateTime(2026, 12, 8, 14, 8, 52, [DateTimeKind]::Utc))

        # EDT: 14:08:52 local == 18:08:52 UTC -> restores 14:08:52 UTC.
        (Get-Item -LiteralPath $script:WizardFile).LastWriteTimeUtc = New-Object DateTime(2026, 12, 8, 18, 8, 52, [DateTimeKind]::Utc)
        $resEdt = Repair-ExtractedArtifactTimestamps -Path $script:ExtractDir -NowUtc $nowUtc -HostTimeZone $edt
        $resEdt.Adjusted | Should -Be 1
        (Get-Item -LiteralPath $script:WizardFile).LastWriteTimeUtc | Should -Be (New-Object DateTime(2026, 12, 8, 14, 8, 52, [DateTimeKind]::Utc))
    }

    It 'is a no-op on a UTC host when timestamps are already in the past' {
        $utc = [System.TimeZoneInfo]::Utc
        $buildUtc = New-Object DateTime(2026, 12, 8, 14, 8, 52, [DateTimeKind]::Utc)
        $nowUtc = New-Object DateTime(2026, 12, 8, 14, 15, 0, [DateTimeKind]::Utc)

        (Get-Item -LiteralPath $script:WizardFile).LastWriteTimeUtc = $buildUtc

        $result = Repair-ExtractedArtifactTimestamps -Path $script:ExtractDir -NowUtc $nowUtc -HostTimeZone $utc

        $result.Adjusted | Should -Be 0
        $result.Clamped | Should -Be 0
        (Get-Item -LiteralPath $script:WizardFile).LastWriteTimeUtc | Should -Be $buildUtc
    }

    It 'adjusts read-only files and preserves their read-only attribute' {
        $buildUtc = New-Object DateTime(2026, 12, 8, 14, 8, 52, [DateTimeKind]::Utc)
        $nowUtc = New-Object DateTime(2026, 12, 8, 14, 15, 0, [DateTimeKind]::Utc)
        New-TestZipWithDosTimestamp -ZipPath $script:ZipPath `
            -EntryName 'Obsidian/Blocks/Communication/communicationEntryWizard.obs.js' `
            -DosWallClock (New-Object DateTime(2026, 12, 8, 14, 8, 52, [DateTimeKind]::Unspecified))

        $item = Get-Item -LiteralPath $script:WizardFile
        $item.LastWriteTimeUtc = New-Object DateTime(2026, 12, 8, 19, 8, 52, [DateTimeKind]::Utc)
        $item.IsReadOnly = $true

        try {
            $result = Repair-ExtractedArtifactTimestamps -Path $script:ExtractDir -ArtifactPath $script:ZipPath -NowUtc $nowUtc

            $result.Adjusted | Should -Be 1
            $updated = Get-Item -LiteralPath $script:WizardFile
            $updated.LastWriteTimeUtc | Should -Be $buildUtc
            $updated.IsReadOnly | Should -BeTrue
        }
        finally {
            (Get-Item -LiteralPath $script:WizardFile).IsReadOnly = $false
        }
    }

    It 'is called right after Expand-ArtifactArchive and before stopping the app pool in both deploy scripts' {
        foreach ($scriptPath in @($script:DeployRockScript, $script:DeployPrScript)) {
            $text = Get-Content -Raw -Path $scriptPath
            $unpack = $text.IndexOf('Expand-ArtifactArchive -Path $ArtifactPath -DestinationPath $ExtractPath')
            $repair = $text.IndexOf('Repair-ExtractedArtifactTimestamps -Path $ExtractPath -ArtifactPath $ArtifactPath')
            $stopPool = $text.IndexOf('AppPool -Name $AppPoolName', $unpack)

            $unpack | Should -BeGreaterThan -1 -Because "$scriptPath must unpack the artifact"
            $repair | Should -BeGreaterThan $unpack -Because "$scriptPath must repair timestamps immediately after unpacking"
            $stopPool | Should -BeGreaterThan $repair -Because "$scriptPath should repair timestamps before taking the site offline"
        }
    }
}
