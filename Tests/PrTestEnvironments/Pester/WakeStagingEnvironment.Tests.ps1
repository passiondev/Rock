<#
    Unit tests and static bug-class guard for
    .github/actions/wake-staging-environment/Wake-StagingEnvironment.ps1.
#>

BeforeAll {
    Import-Module (Join-Path $PSScriptRoot 'ScriptFunctions.psm1') -Force

    $script:ActionScript = Get-RepositoryPath '.github/actions/wake-staging-environment/Wake-StagingEnvironment.ps1'
    $script:GithubRoot = Get-RepositoryPath '.github'
    $env:WSE_INVOKED = '0'
    . $script:ActionScript

    function script:Get-UnguardedCloudSqlPatchCalls {
        <#
            .SYNOPSIS
                Scans .ps1, .yml, and .yaml files for unguarded `gcloud sql instances patch`
                invocations outside Invoke-CloudSqlPatchWithRetry.
        #>
        param(
            [Parameter(Mandatory = $true)][string]$RootPath,
            [Parameter(Mandatory = $true)][string]$SafeHelperPath,
            [string]$SafeHelperName = 'Invoke-CloudSqlPatchWithRetry'
        )

        $psExt = '.ps' + '1'
        $resolvedSafePath = (Resolve-Path -LiteralPath $SafeHelperPath).Path
        $files = @(Get-ChildItem -Path $RootPath -Recurse -File | Where-Object {
            $_.Extension -in @($psExt, '.yml', '.yaml')
        } | Sort-Object FullName)

        $offenders = New-Object 'System.Collections.Generic.List[string]'

        foreach ($file in $files) {
            $raw = [System.IO.File]::ReadAllText($file.FullName)

            if ($file.Extension -eq $psExt) {
                $tokens = $null
                $errors = $null
                $ast = [System.Management.Automation.Language.Parser]::ParseInput($raw, [ref]$tokens, [ref]$errors)

                $safeStart = -1
                $safeEnd = -1
                if ($file.FullName -eq $resolvedSafePath -and $null -ne $ast) {
                    $safeFn = $ast.Find({
                        param($node)
                        $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
                        $node.Name -eq $SafeHelperName
                    }, $true)
                    if ($null -ne $safeFn) {
                        $safeStart = $safeFn.Extent.StartOffset
                        $safeEnd = $safeFn.Extent.EndOffset
                    }
                }

                $significant = @($tokens | Where-Object {
                    if ($_.Kind -in @(
                        [System.Management.Automation.Language.TokenKind]::Comment,
                        [System.Management.Automation.Language.TokenKind]::NewLine,
                        [System.Management.Automation.Language.TokenKind]::LineContinuation,
                        [System.Management.Automation.Language.TokenKind]::Comma,
                        [System.Management.Automation.Language.TokenKind]::AtParen,
                        [System.Management.Automation.Language.TokenKind]::LParen,
                        [System.Management.Automation.Language.TokenKind]::RParen,
                        [System.Management.Automation.Language.TokenKind]::EndOfInput
                    )) {
                        return $false
                    }
                    if ($safeStart -ge 0 -and $_.Extent.StartOffset -ge $safeStart -and $_.Extent.EndOffset -le $safeEnd) {
                        return $false
                    }
                    return $true
                })

                for ($i = 0; $i -lt $significant.Count; $i++) {
                    $tok = $significant[$i]
                    $val = if ($tok -is [System.Management.Automation.Language.StringToken]) { $tok.Value } else { $tok.Text }

                    if ($val -match '(?is)\bgcloud\s+sql\s+instances\s+patch\b') {
                        $offenders.Add("$($file.FullName):$($tok.Extent.StartLineNumber): embedded gcloud sql instances patch string")
                        continue
                    }

                    if ($i + 2 -lt $significant.Count) {
                        $t1 = $significant[$i + 1]
                        $t2 = $significant[$i + 2]
                        $v1 = if ($t1 -is [System.Management.Automation.Language.StringToken]) { $t1.Value } else { $t1.Text }
                        $v2 = if ($t2 -is [System.Management.Automation.Language.StringToken]) { $t2.Value } else { $t2.Text }
                        if ($val -eq 'sql' -and $v1 -eq 'instances' -and $v2 -eq 'patch') {
                            $offenders.Add("$($file.FullName):$($tok.Extent.StartLineNumber): unguarded sql instances patch invocation")
                        }
                    }
                }
            }
            else {
                $lines = $raw -split "`r?`n"
                $stripped = ($lines | ForEach-Object {
                    if ($_ -match '^\s*#') { '' } else { $_ }
                }) -join "`n"

                $patterns = @(
                    '(?is)\bgcloud(?:\s|\\|`)+sql(?:\s|\\|`)+instances(?:\s|\\|`)+patch\b',
                    '(?is)[''"]sql[''"][\s,]+[''"]instances[''"][\s,]+[''"]patch[''"]'
                )
                foreach ($pattern in $patterns) {
                    foreach ($match in [regex]::Matches($stripped, $pattern)) {
                        $lineNo = ($stripped.Substring(0, $match.Index) -split "`n").Count
                        $offenders.Add("$($file.FullName):${lineNo}: unguarded gcloud sql instances patch in YAML")
                    }
                }
            }
        }

        return @($offenders)
    }
}

Describe 'Invoke-GcloudCommand' {
    BeforeAll {
        function gcloud { }
    }

    It 'returns trimmed stdout and ignores stderr status chatter on exit 0' {
        Mock gcloud {
            Write-Output 'ALWAYS	RUNNABLE'
            Write-Error 'Listed 0 items.' -ErrorAction Continue
            $global:LASTEXITCODE = 0
        }

        $res = Invoke-GcloudCommand -Arguments @('sql', 'instances', 'describe', 'connect-restore-test')

        $res | Should -Be 'ALWAYS	RUNNABLE'
    }

    It 'throws with exit code and captured stderr when gcloud exits non-zero' {
        Mock gcloud {
            Write-Error 'ERROR: (gcloud.sql.instances.patch) HTTPError 409: Operation failed because another operation was already in progress.' -ErrorAction Continue
            $global:LASTEXITCODE = 1
        }

        { Invoke-GcloudCommand -Arguments @('sql', 'instances', 'patch', 'connect-restore-test') } |
            Should -Throw '*failed (exit 1)*HTTPError 409*'
    }
}

Describe 'Test-CloudSqlOperationConflictError' {
    It 'detects HTTPError 409 and operation-in-progress errors' {
        $exact409 = 'gcloud sql instances patch connect-restore-test --activation-policy=ALWAYS --quiet failed (exit 1): ERROR: (gcloud.sql.instances.patch) HTTPError 409: Operation failed because another operation was already in progress. Try your request after the current operation is complete.'
        Test-CloudSqlOperationConflictError -ErrorMessage $exact409 | Should -BeTrue
        Test-CloudSqlOperationConflictError -ErrorMessage 'OPERATION_IN_PROGRESS: another operation is already in progress' | Should -BeTrue
        Test-CloudSqlOperationConflictError -ErrorMessage 'Operation in progress on instance' | Should -BeTrue
    }

    It 'does not misclassify auth, permission, not-found, or instance-name 409 errors' {
        Test-CloudSqlOperationConflictError -ErrorMessage 'ERROR: HTTPError 403: PERMISSION_DENIED' | Should -BeFalse
        Test-CloudSqlOperationConflictError -ErrorMessage 'ERROR: HTTPError 404: Instance sql-409 not found' | Should -BeFalse
        Test-CloudSqlOperationConflictError -ErrorMessage 'Could not fetch credentials' | Should -BeFalse
        Test-CloudSqlOperationConflictError -ErrorMessage '' | Should -BeFalse
    }
}

Describe 'Wait-CloudSqlOperationsClear' {
    It 'returns false immediately when no operations are active' {
        Mock Invoke-GcloudCommand { return '' }
        Mock Start-Sleep {}

        $waited = Wait-CloudSqlOperationsClear -SqlInstance 'connect-restore-test' -TimeoutSeconds 60 -PollIntervalSeconds 1

        $waited | Should -BeFalse
        Should -Invoke Start-Sleep -Times 0 -Exactly
    }

    It 'ignores Listed 0 items output if returned on stdout' {
        Mock Invoke-GcloudCommand { return 'Listed 0 items.' }
        Mock Start-Sleep {}

        $waited = Wait-CloudSqlOperationsClear -SqlInstance 'connect-restore-test' -TimeoutSeconds 60 -PollIntervalSeconds 1

        $waited | Should -BeFalse
        Should -Invoke Start-Sleep -Times 0 -Exactly
    }

    It 'polls until in-flight operations finish and returns true' {
        $script:OpPoll = 0
        Mock Invoke-GcloudCommand {
            $script:OpPoll++
            if ($script:OpPoll -le 2) {
                return "op-123`tUPDATE`tRUNNING"
            }
            return ''
        }
        Mock Start-Sleep {}

        $waited = Wait-CloudSqlOperationsClear -SqlInstance 'connect-restore-test' -TimeoutSeconds 60 -PollIntervalSeconds 5

        $waited | Should -BeTrue
        $script:OpPoll | Should -Be 3
        Should -Invoke Start-Sleep -Times 2 -Exactly
    }

    It 'throws a clear timeout error when an operation remains in-flight past the deadline' {
        Mock Invoke-GcloudCommand { return "op-999`tBACKUP_VOLUME`tRUNNING" }
        Mock Start-Sleep {}

        { Wait-CloudSqlOperationsClear -SqlInstance 'connect-restore-test' -TimeoutSeconds 0 -PollIntervalSeconds 0 } |
            Should -Throw "*Timed out waiting for in-flight Cloud SQL operation(s) on 'connect-restore-test'*op-999*"
    }
}

Describe 'Invoke-CloudSqlPatchWithRetry' {
    It 'succeeds immediately when no operations are active and patch exits 0' {
        $script:Calls = @()
        Mock Invoke-GcloudCommand {
            $joined = $Arguments -join ' '
            $script:Calls += $joined
            if ($joined -like 'sql operations list*') { return '' }
            if ($joined -like 'sql instances patch*') { return '' }
            throw "Unexpected gcloud call: $joined"
        }
        Mock Start-Sleep {}

        $res = Invoke-CloudSqlPatchWithRetry `
            -SqlInstance 'connect-restore-test' `
            -PatchArguments @('--activation-policy=ALWAYS', '--quiet') `
            -DesiredActivationPolicy 'ALWAYS' `
            -PollIntervalSeconds 1 `
            -InitialBackoffSeconds 1

        $res.Patched | Should -BeTrue
        $res.ShortCircuited | Should -BeFalse
        $res.Attempts | Should -Be 1
        @($script:Calls | Where-Object { $_ -like 'sql instances patch*' }).Count | Should -Be 1
        Should -Invoke Start-Sleep -Times 0 -Exactly
    }

    It 'waits for active operations before patching and patches if still asleep' {
        $script:OpCalls = 0
        $script:Sequence = @()
        Mock Invoke-GcloudCommand {
            $joined = $Arguments -join ' '
            if ($joined -like 'sql operations list*') {
                $script:OpCalls++
                $script:Sequence += "ops-$($script:OpCalls)"
                if ($script:OpCalls -eq 1) { return "op-stop`tUPDATE`tRUNNING" }
                return ''
            }
            if ($joined -like 'sql instances describe*') {
                $script:Sequence += 'describe'
                return "NEVER`tSTOPPED"
            }
            if ($joined -like 'sql instances patch*') {
                $script:Sequence += 'patch'
                return ''
            }
            throw "Unexpected gcloud call: $joined"
        }
        Mock Start-Sleep {}

        $res = Invoke-CloudSqlPatchWithRetry `
            -SqlInstance 'connect-restore-test' `
            -PatchArguments @('--activation-policy=ALWAYS', '--quiet') `
            -DesiredActivationPolicy 'ALWAYS' `
            -PollIntervalSeconds 1 `
            -InitialBackoffSeconds 1

        $res.Patched | Should -BeTrue
        $res.Attempts | Should -Be 1
        $script:Sequence | Should -Be @('ops-1', 'ops-2', 'describe', 'patch')
        Should -Invoke Start-Sleep -Times 1 -Exactly
    }

    It 'short-circuits without patching if active operation already brought policy to ALWAYS' {
        $script:OpCalls = 0
        Mock Invoke-GcloudCommand {
            $joined = $Arguments -join ' '
            if ($joined -like 'sql operations list*') {
                $script:OpCalls++
                if ($script:OpCalls -eq 1) { return "op-wake`tUPDATE`tRUNNING" }
                return ''
            }
            if ($joined -like 'sql instances describe*') {
                return "ALWAYS`tRUNNABLE"
            }
            if ($joined -like 'sql instances patch*') {
                throw 'Patch should not have been called when target activationPolicy was already reached.'
            }
            return ''
        }
        Mock Start-Sleep {}

        $res = Invoke-CloudSqlPatchWithRetry `
            -SqlInstance 'connect-restore-test' `
            -PatchArguments @('--activation-policy=ALWAYS', '--quiet') `
            -DesiredActivationPolicy 'ALWAYS' `
            -PollIntervalSeconds 1 `
            -InitialBackoffSeconds 1

        $res.Patched | Should -BeFalse
        $res.ShortCircuited | Should -BeTrue
        $res.Attempts | Should -Be 0
    }

    It 'retries transient HTTPError 409 with backoff and succeeds on retry' {
        $script:PatchCalls = 0
        Mock Invoke-GcloudCommand {
            $joined = $Arguments -join ' '
            if ($joined -like 'sql operations list*') { return '' }
            if ($joined -like 'sql instances describe*') { return "NEVER`tSTOPPED" }
            if ($joined -like 'sql instances patch*') {
                $script:PatchCalls++
                if ($script:PatchCalls -lt 3) {
                    throw 'gcloud sql instances patch connect-restore-test failed (exit 1): ERROR: (gcloud.sql.instances.patch) HTTPError 409: Operation failed because another operation was already in progress.'
                }
                return ''
            }
            return ''
        }
        Mock Start-Sleep {}

        $res = Invoke-CloudSqlPatchWithRetry `
            -SqlInstance 'connect-restore-test' `
            -PatchArguments @('--activation-policy=ALWAYS', '--quiet') `
            -DesiredActivationPolicy 'ALWAYS' `
            -MaxAttempts 5 `
            -PollIntervalSeconds 1 `
            -InitialBackoffSeconds 2 `
            -WarningAction SilentlyContinue

        $res.Patched | Should -BeTrue
        $res.ShortCircuited | Should -BeFalse
        $res.Attempts | Should -Be 3
        $script:PatchCalls | Should -Be 3
        Should -Invoke Start-Sleep -Times 2 -Exactly
    }

    It 'short-circuits after 409 if re-check shows another actor already set ALWAYS' {
        $script:PatchCalls = 0
        Mock Invoke-GcloudCommand {
            $joined = $Arguments -join ' '
            if ($joined -like 'sql operations list*') { return '' }
            if ($joined -like 'sql instances describe*') { return "ALWAYS`tPENDING_CREATE" }
            if ($joined -like 'sql instances patch*') {
                $script:PatchCalls++
                throw 'gcloud sql instances patch connect-restore-test failed (exit 1): ERROR: (gcloud.sql.instances.patch) HTTPError 409: Operation failed because another operation was already in progress.'
            }
            return ''
        }
        Mock Start-Sleep {}

        $res = Invoke-CloudSqlPatchWithRetry `
            -SqlInstance 'connect-restore-test' `
            -PatchArguments @('--activation-policy=ALWAYS', '--quiet') `
            -DesiredActivationPolicy 'ALWAYS' `
            -MaxAttempts 5 `
            -PollIntervalSeconds 1 `
            -InitialBackoffSeconds 2 `
            -WarningAction SilentlyContinue

        $res.Patched | Should -BeFalse
        $res.ShortCircuited | Should -BeTrue
        $script:PatchCalls | Should -Be 1
    }

    It 'throws after exhausting MaxAttempts on persistent 409 conflicts' {
        $script:PatchCalls = 0
        Mock Invoke-GcloudCommand {
            $joined = $Arguments -join ' '
            if ($joined -like 'sql operations list*') { return '' }
            if ($joined -like 'sql instances describe*') { return "NEVER`tSTOPPED" }
            if ($joined -like 'sql instances patch*') {
                $script:PatchCalls++
                throw 'gcloud sql instances patch connect-restore-test failed (exit 1): ERROR: (gcloud.sql.instances.patch) HTTPError 409: Operation failed because another operation was already in progress.'
            }
            return ''
        }
        Mock Start-Sleep {}

        {
            Invoke-CloudSqlPatchWithRetry `
                -SqlInstance 'connect-restore-test' `
                -PatchArguments @('--activation-policy=ALWAYS', '--quiet') `
                -DesiredActivationPolicy 'ALWAYS' `
                -MaxAttempts 3 `
                -PollIntervalSeconds 1 `
                -InitialBackoffSeconds 1 `
                -WarningAction SilentlyContinue
        } | Should -Throw '*failed after 3 attempt(s)*HTTPError 409*'

        $script:PatchCalls | Should -Be 3
        Should -Invoke Start-Sleep -Times 2 -Exactly
    }

    It 'fails fast without retrying on non-409 errors such as 403 or 404' {
        $script:PatchCalls = 0
        Mock Invoke-GcloudCommand {
            $joined = $Arguments -join ' '
            if ($joined -like 'sql operations list*') { return '' }
            if ($joined -like 'sql instances patch*') {
                $script:PatchCalls++
                throw 'gcloud sql instances patch connect-restore-test failed (exit 1): ERROR: (gcloud.sql.instances.patch) HTTPError 403: PERMISSION_DENIED'
            }
            throw "Unexpected call after non-409 failure: $joined"
        }
        Mock Start-Sleep {}

        {
            Invoke-CloudSqlPatchWithRetry `
                -SqlInstance 'connect-restore-test' `
                -PatchArguments @('--activation-policy=ALWAYS', '--quiet') `
                -DesiredActivationPolicy 'ALWAYS' `
                -MaxAttempts 5 `
                -PollIntervalSeconds 1 `
                -InitialBackoffSeconds 2
        } | Should -Throw '*HTTPError 403*PERMISSION_DENIED*'

        $script:PatchCalls | Should -Be 1
        Should -Invoke Start-Sleep -Times 0 -Exactly
    }
}

Describe 'Invoke-WakeStagingEnvironment' {
    It 'refuses production targets fail-closed' {
        { Invoke-WakeStagingEnvironment -VmName 'connect-srv-test' -VmZone 'us-east1-d' -SqlInstance 'connect-restore-test' -QueueName 'commands-prod' } | Should -Throw '*production*'
        { Invoke-WakeStagingEnvironment -VmName 'connect-srv-prod' -VmZone 'us-east1-d' -SqlInstance 'connect-restore-test' } | Should -Throw '*production*'
        { Invoke-WakeStagingEnvironment -VmName 'connect-srv-test' -VmZone 'us-east1-d' -SqlInstance 'connect-prod' } | Should -Throw '*production*'
    }

    It 'is a fast no-op when both staging SQL and VM are already running' {
        $script:Calls = @()
        Mock Invoke-GcloudCommand {
            $script:Calls += ($Arguments -join ' ')
            if ($Arguments[0] -eq 'sql') { return "ALWAYS`tRUNNABLE" }
            if ($Arguments[0] -eq 'compute') { return 'RUNNING' }
        }
        Mock Start-Sleep {}

        $res = Invoke-WakeStagingEnvironment -VmName 'connect-srv-test' -VmZone 'us-east1-d' -SqlInstance 'connect-restore-test' -PollIntervalSeconds 0 -PostBootSettleSeconds 0 -SqlPatchInitialBackoffSeconds 0

        $res.WokeSql | Should -BeFalse
        $res.WokeVm | Should -BeFalse
        @($script:Calls | Where-Object { $_ -like '*operations*' -or $_ -like '*patch*' -or $_ -like '*start*' }).Count | Should -Be 0
    }

    It 'wakes staging Cloud SQL before starting the stopped staging VM' {
        $script:Order = @()
        $script:SqlDescribeCount = 0
        $script:VmDescribeCount = 0

        Mock Invoke-GcloudCommand {
            $joined = $Arguments -join ' '
            if ($joined -like 'sql instances describe*') {
                $script:SqlDescribeCount++
                if ($script:SqlDescribeCount -eq 1) { return "NEVER`tSTOPPED" }
                return 'RUNNABLE'
            }
            if ($joined -like 'sql operations list*') {
                $script:Order += 'sql-ops-check'
                return ''
            }
            if ($joined -like 'sql instances patch*') {
                $script:Order += 'sql-patch'
                return ''
            }
            if ($joined -like 'compute instances describe*') {
                $script:VmDescribeCount++
                if ($script:VmDescribeCount -eq 1) { return 'TERMINATED' }
                return 'RUNNING'
            }
            if ($joined -like 'compute instances start*') {
                $script:Order += 'vm-start'
                return ''
            }
            return ''
        }
        Mock Start-Sleep {}

        $res = Invoke-WakeStagingEnvironment -VmName 'connect-srv-test' -VmZone 'us-east1-d' -SqlInstance 'connect-restore-test' -PollIntervalSeconds 0 -PostBootSettleSeconds 0 -SqlPatchInitialBackoffSeconds 0

        $res.WokeSql | Should -BeTrue
        $res.WokeVm | Should -BeTrue
        $script:Order | Should -Be @('sql-ops-check', 'sql-patch', 'vm-start')
    }

    It 'recovers from transient 409 during Cloud SQL wake and proceeds to start the VM' {
        $script:PatchAttempts = 0
        $script:OpChecks = 0
        $script:VmStarts = 0

        Mock Invoke-GcloudCommand {
            $joined = $Arguments -join ' '
            if ($joined -like 'sql instances describe*' -and $joined -like '*activationPolicy*') {
                return "NEVER`tSTOPPED"
            }
            if ($joined -like 'sql operations list*') {
                $script:OpChecks++
                if ($script:OpChecks -eq 2) { return "op-concurrent`tUPDATE`tRUNNING" }
                return ''
            }
            if ($joined -like 'sql instances patch*') {
                $script:PatchAttempts++
                if ($script:PatchAttempts -eq 1) {
                    throw 'gcloud sql instances patch connect-restore-test --activation-policy=ALWAYS --quiet failed (exit 1): ERROR: (gcloud.sql.instances.patch) HTTPError 409: Operation failed because another operation was already in progress.'
                }
                return ''
            }
            if ($joined -like 'sql instances describe*') {
                return 'RUNNABLE'
            }
            if ($joined -like 'compute instances describe*') {
                return 'RUNNING'
            }
            if ($joined -like 'compute instances start*') {
                $script:VmStarts++
                return ''
            }
            return ''
        }
        Mock Start-Sleep {}

        $res = Invoke-WakeStagingEnvironment `
            -VmName 'connect-srv-test' `
            -VmZone 'us-east1-d' `
            -SqlInstance 'connect-restore-test' `
            -PollIntervalSeconds 0 `
            -PostBootSettleSeconds 0 `
            -SqlPatchInitialBackoffSeconds 0 `
            -WarningAction SilentlyContinue

        $res.WokeSql | Should -BeTrue
        $res.WokeVm | Should -BeFalse
        $script:PatchAttempts | Should -Be 2
        $script:VmStarts | Should -Be 0
    }

    It 'short-circuits SQL patch in Invoke-WakeStagingEnvironment when a concurrent wake reaches ALWAYS during wait' {
        $script:InitialDescribe = $true
        $script:OpChecks = 0
        $script:PatchCalls = 0
        $script:VmDescribeCount = 0
        $script:Order = @()

        Mock Invoke-GcloudCommand {
            $joined = $Arguments -join ' '
            if ($joined -like 'sql instances describe*' -and $joined -like '*activationPolicy*') {
                if ($script:InitialDescribe) {
                    $script:InitialDescribe = $false
                    return "NEVER`tSTOPPED"
                }
                return "ALWAYS`tPENDING_CREATE"
            }
            if ($joined -like 'sql operations list*') {
                $script:OpChecks++
                if ($script:OpChecks -eq 1) { return "op-other-wake`tUPDATE`tRUNNING" }
                return ''
            }
            if ($joined -like 'sql instances patch*') {
                $script:PatchCalls++
                return ''
            }
            if ($joined -like 'sql instances describe*') {
                $script:Order += 'sql-runnable'
                return 'RUNNABLE'
            }
            if ($joined -like 'compute instances describe*') {
                $script:VmDescribeCount++
                if ($script:VmDescribeCount -eq 1) { return 'TERMINATED' }
                return 'RUNNING'
            }
            if ($joined -like 'compute instances start*') {
                $script:Order += 'vm-start'
                return ''
            }
            return ''
        }
        Mock Start-Sleep {}

        $res = Invoke-WakeStagingEnvironment `
            -VmName 'connect-srv-test' `
            -VmZone 'us-east1-d' `
            -SqlInstance 'connect-restore-test' `
            -PollIntervalSeconds 0 `
            -PostBootSettleSeconds 0 `
            -SqlPatchInitialBackoffSeconds 0

        $res.WokeSql | Should -BeTrue
        $res.WokeVm | Should -BeTrue
        $script:PatchCalls | Should -Be 0
        $script:Order | Should -Be @('sql-runnable', 'vm-start')
    }

    It 'does not start the VM if Cloud SQL patch fails with a non-409 error' {
        $script:VmStarted = $false
        Mock Invoke-GcloudCommand {
            $joined = $Arguments -join ' '
            if ($joined -like 'sql instances describe*') { return "NEVER`tSTOPPED" }
            if ($joined -like 'sql operations list*') { return '' }
            if ($joined -like 'sql instances patch*') {
                throw 'gcloud sql instances patch connect-restore-test failed (exit 1): ERROR: (gcloud.sql.instances.patch) HTTPError 403: Forbidden'
            }
            if ($joined -like 'compute instances start*') {
                $script:VmStarted = $true
            }
            return ''
        }
        Mock Start-Sleep {}

        {
            Invoke-WakeStagingEnvironment `
                -VmName 'connect-srv-test' `
                -VmZone 'us-east1-d' `
                -SqlInstance 'connect-restore-test' `
                -PollIntervalSeconds 0 `
                -PostBootSettleSeconds 0 `
                -SqlPatchInitialBackoffSeconds 0
        } | Should -Throw '*HTTPError 403*'

        $script:VmStarted | Should -BeFalse
    }
}

Describe 'Cloud SQL patch concurrency static guard' {
    It 'verifies Invoke-CloudSqlPatchWithRetry retains operation-wait and 409 conflict handling' {
        $helperText = Get-ScriptFunctionText -Path $script:ActionScript -Name 'Invoke-CloudSqlPatchWithRetry'
        $helperText | Should -Match 'Wait-CloudSqlOperationsClear'
        $helperText | Should -Match 'Test-CloudSqlOperationConflictError'
        $helperText | Should -Match 'Get-CloudSqlInstanceState'
    }

    It 'rejects any unguarded gcloud sql instances patch call across all .github scripts and workflows' {
        $psExt = '.ps' + '1'
        $scanned = @(Get-ChildItem -Path $script:GithubRoot -Recurse -File | Where-Object {
            $_.Extension -in @($psExt, '.yml', '.yaml')
        })
        $scanned.Count | Should -BeGreaterThan 10 -Because 'non-vacuousness: .github must contain real scripts and workflows to guard'

        $offenders = @(Get-UnguardedCloudSqlPatchCalls -RootPath $script:GithubRoot -SafeHelperPath $script:ActionScript)
        $offenders | Should -BeNullOrEmpty -Because 'every Cloud SQL instance patch under .github/ must route through Invoke-CloudSqlPatchWithRetry so HTTPError 409 races cannot recur'
    }

    It 'catches unguarded gcloud sql instances patch calls in PowerShell and YAML fixtures while ignoring comments' {
        $psExt = '.ps' + '1'
        $fixtureDir = Join-Path $TestDrive ('sql-guard-' + [guid]::NewGuid().ToString('n'))
        New-Item -ItemType Directory -Path $fixtureDir -Force | Out-Null

        Set-Content -Path (Join-Path $fixtureDir ("bare$psExt")) -Value "gcloud sql instances patch connect-restore-test --activation-policy=ALWAYS`n"
        Set-Content -Path (Join-Path $fixtureDir ("splat$psExt")) -Value "& gcloud @('sql', 'instances', 'patch', 'connect-restore-test')`n"
        Set-Content -Path (Join-Path $fixtureDir ("commented$psExt")) -Value "# gcloud sql instances patch connect-restore-test`nWrite-Host 'clean'`n"
        Set-Content -Path (Join-Path $fixtureDir 'workflow.yml') -Value "steps:`n  - run: |`n      # gcloud sql instances patch comment-only`n      gcloud ```n        sql instances patch connect-restore-test --activation-policy=ALWAYS`n"

        $hits = @(Get-UnguardedCloudSqlPatchCalls -RootPath $fixtureDir -SafeHelperPath $script:ActionScript)

        $hits.Count | Should -Be 3
        ($hits -join "`n") | Should -Match "bare$psExt"
        ($hits -join "`n") | Should -Match "splat$psExt"
        ($hits -join "`n") | Should -Match 'workflow\.yml'
        ($hits -join "`n") | Should -Not -Match "commented$psExt"
    }
}
