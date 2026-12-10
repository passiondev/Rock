BeforeAll {
    Import-Module (Join-Path $PSScriptRoot 'ScriptFunctions.psm1') -Force

    $script:ActionScript = Get-RepositoryPath '.github/actions/sync-deploy-scripts/Sync-DeployScripts.ps1'
    . (Import-ScriptFunction -Path $script:ActionScript -Name 'Resolve-SyncBootstrapPrefix', 'Get-SyncNormalizedHash', 'Test-SyncAllowed', 'Test-DeployScriptsParse', 'Get-ScriptsToUpload', 'Get-ProductionBranchFromApi')
}

Describe 'Get-ProductionBranchFromApi' {
    It 'constructs the braced query-string endpoint under StrictMode and decodes productionBranch' {
        Set-StrictMode -Version Latest
        $script:CapturedEndpoint = $null
        $encoded = [System.Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes('{"productionBranch":"passion-19.4.4"}'))

        $branch = Get-ProductionBranchFromApi -Repository 'passiondev/Rock' -DefaultBranch 'passion-19.4.4' -InvokeApi {
            param($Endpoint)
            $script:CapturedEndpoint = $Endpoint
            return $encoded
        }

        $script:CapturedEndpoint | Should -Be 'repos/passiondev/Rock/contents/.github/pr-test-environments.json?ref=passion-19.4.4'
        $branch | Should -Be 'passion-19.4.4'
    }
}

Describe 'Resolve-SyncBootstrapPrefix' {
    It 'accepts prod and latest prefixes with or without trailing slash' {
        Resolve-SyncBootstrapPrefix -BootstrapPrefix 'pr-environments/bootstrap/prod' |
            Should -Be 'pr-environments/bootstrap/prod/'
        Resolve-SyncBootstrapPrefix -BootstrapPrefix 'pr-environments/bootstrap/prod/' |
            Should -Be 'pr-environments/bootstrap/prod/'
        Resolve-SyncBootstrapPrefix -BootstrapPrefix 'pr-environments/bootstrap/latest' |
            Should -Be 'pr-environments/bootstrap/latest/'
    }

    It 'rejects unexpected or sibling prefixes' {
        { Resolve-SyncBootstrapPrefix -BootstrapPrefix 'pr-environments/bootstrap/other/' } | Should -Throw
        { Resolve-SyncBootstrapPrefix -BootstrapPrefix 'pr-environments/' } | Should -Throw
    }
}

Describe 'Test-SyncAllowed' {
    It 'skips InPlace dry runs even on productionBranch' {
        $result = Test-SyncAllowed `
            -QueueName 'commands-prod' `
            -BootstrapPrefix 'pr-environments/bootstrap/prod/' `
            -Mode 'InPlace' `
            -Apply 'false' `
            -RefName 'passion-19.4.4' `
            -ProductionBranch 'passion-19.4.4' `
            -DefaultBranch 'passion-19.4.4'

        $result.Allowed | Should -BeFalse
        $result.Reason | Should -BeLike '*dry run*'
    }

    It 'allows live production apply when ref matches productionBranch' {
        $result = Test-SyncAllowed `
            -QueueName 'commands-prod' `
            -BootstrapPrefix 'pr-environments/bootstrap/prod/' `
            -Mode 'InPlace' `
            -Apply 'true' `
            -RefName 'passion-19.4.4' `
            -ProductionBranch 'passion-19.4.4' `
            -DefaultBranch 'passion-19.4.4'

        $result.Allowed | Should -BeTrue
        $result.BootstrapPrefix | Should -Be 'pr-environments/bootstrap/prod/'
    }

    It 'refuses production publish from a non-production feature branch' {
        $result = Test-SyncAllowed `
            -QueueName 'commands-prod' `
            -BootstrapPrefix 'pr-environments/bootstrap/prod/' `
            -Mode 'InPlace' `
            -Apply 'true' `
            -RefName 'feat/unmerged-script' `
            -ProductionBranch 'passion-19.4.4' `
            -DefaultBranch 'passion-19.4.4'

        $result.Allowed | Should -BeFalse
        $result.Reason | Should -BeLike '*does not match productionBranch*'
    }

    It 'throws on queue/prefix isolation violations' {
        {
            Test-SyncAllowed `
                -QueueName 'commands' `
                -BootstrapPrefix 'pr-environments/bootstrap/prod/' `
                -Mode 'DedicatedSite' `
                -Apply 'false' `
                -RefName 'passion-19.4.4' `
                -ProductionBranch 'passion-19.4.4' `
                -DefaultBranch 'passion-19.4.4'
        } | Should -Throw '*forbidden from publishing*'

        {
            Test-SyncAllowed `
                -QueueName 'commands-prod' `
                -BootstrapPrefix 'pr-environments/bootstrap/latest/' `
                -Mode 'InPlace' `
                -Apply 'true' `
                -RefName 'passion-19.4.4' `
                -ProductionBranch 'passion-19.4.4' `
                -DefaultBranch 'passion-19.4.4'
        } | Should -Throw '*may only publish to*'
    }

    It 'allows staging DedicatedSite deploy on productionBranch or defaultBranch and skips feature branches' {
        $allowed = Test-SyncAllowed `
            -QueueName 'commands' `
            -BootstrapPrefix 'pr-environments/bootstrap/latest/' `
            -Mode 'DedicatedSite' `
            -Apply 'false' `
            -RefName 'passion-19.4.4' `
            -ProductionBranch 'passion-19.4.4' `
            -DefaultBranch 'main'
        $allowed.Allowed | Should -BeTrue

        $skipped = Test-SyncAllowed `
            -QueueName 'commands' `
            -BootstrapPrefix 'pr-environments/bootstrap/latest/' `
            -Mode 'DedicatedSite' `
            -Apply 'false' `
            -RefName 'feat/staging-experiment' `
            -ProductionBranch 'passion-19.4.4' `
            -DefaultBranch 'main'
        $skipped.Allowed | Should -BeFalse
    }

    It 'refuses publish when productionBranch could not be resolved' {
        $result = Test-SyncAllowed `
            -QueueName 'commands-prod' `
            -BootstrapPrefix 'pr-environments/bootstrap/prod/' `
            -Mode 'InPlace' `
            -Apply 'true' `
            -RefName 'passion-19.4.4' `
            -ProductionBranch '' `
            -DefaultBranch 'passion-19.4.4'

        $result.Allowed | Should -BeFalse
    }
}

Describe 'Test-DeployScriptsParse' {
    It 'passes when all scripts are syntactically valid and fails on any parse error' {
        $tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('sync-parse-' + [guid]::NewGuid().ToString('N'))
        $ext = '.ps' + '1'
        New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null
        try {
            Set-Content -Path (Join-Path $tempRoot "Good$ext") -Value 'param([string]$Name) Write-Host $Name'
            $ok = Test-DeployScriptsParse -LocalDirectory @($tempRoot)
            $ok.Passed | Should -BeTrue
            $ok.Checked | Should -Be 1
            $ok.Errors.Count | Should -Be 0

            Set-Content -Path (Join-Path $tempRoot "Broken$ext") -Value 'function Bad { if ($true { Write-Host "oops" }'
            $bad = Test-DeployScriptsParse -LocalDirectory @($tempRoot)
            $bad.Passed | Should -BeFalse
            $bad.Errors.Count | Should -BeGreaterThan 0
        }
        finally {
            Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

Describe 'Get-ScriptsToUpload' {
    It 'ignores CRLF-only differences and returns only drifted or missing scripts' {
        $tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('sync-diff-' + [guid]::NewGuid().ToString('N'))
        $localDir = Join-Path $tempRoot 'local'
        $pubDir = Join-Path $tempRoot 'published'
        $ext = '.ps' + '1'
        New-Item -ItemType Directory -Path $localDir, $pubDir -Force | Out-Null
        try {
            [System.IO.File]::WriteAllText((Join-Path $localDir "Same$ext"), "line1`r`nline2`r`n")
            [System.IO.File]::WriteAllText((Join-Path $pubDir "Same$ext"), "line1`nline2`n")

            [System.IO.File]::WriteAllText((Join-Path $localDir "Changed$ext"), "Write-Host 'v2'`n")
            [System.IO.File]::WriteAllText((Join-Path $pubDir "Changed$ext"), "Write-Host 'v1'`n")

            [System.IO.File]::WriteAllText((Join-Path $localDir "BrandNew$ext"), "Write-Host 'new'`n")

            $diff = Get-ScriptsToUpload -LocalDirectory @($localDir) -PublishedDirectory $pubDir
            $diff.Checked | Should -Be 3
            @($diff.ToUpload | ForEach-Object { $_.Name }) | Should -Be @("BrandNew$ext", "Changed$ext")
        }
        finally {
            Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}
