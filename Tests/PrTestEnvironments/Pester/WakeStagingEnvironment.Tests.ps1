<#
    Unit tests for .github/actions/wake-staging-environment/Wake-StagingEnvironment.ps1.
#>

BeforeAll {
    $script:ActionScript = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path '.github/actions/wake-staging-environment/Wake-StagingEnvironment.ps1'
    $env:WSE_INVOKED = '0'
    . $script:ActionScript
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

        $res = Invoke-WakeStagingEnvironment -VmName 'connect-srv-test' -VmZone 'us-east1-d' -SqlInstance 'connect-restore-test' -PollIntervalSeconds 0 -PostBootSettleSeconds 0

        $res.WokeSql | Should -BeFalse
        $res.WokeVm | Should -BeFalse
        @($script:Calls | Where-Object { $_ -like '*patch*' -or $_ -like '*start*' }).Count | Should -Be 0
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

        $res = Invoke-WakeStagingEnvironment -VmName 'connect-srv-test' -VmZone 'us-east1-d' -SqlInstance 'connect-restore-test' -PollIntervalSeconds 0 -PostBootSettleSeconds 0

        $res.WokeSql | Should -BeTrue
        $res.WokeVm | Should -BeTrue
        $script:Order | Should -Be @('sql-patch', 'vm-start')
    }
}
