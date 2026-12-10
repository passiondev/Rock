"""Static and structural guard tests for Rock RMS zero-downtime hot-swap invariants.

Each test blocks an entire category of regression discovered during Staging
rollout and hill-climbing (CLIXML progress hang, PowerShell 5.1 Add-Type
parameter sets, IIS 500.52 gzip outboundRules conflicts, double-firing
RockJobs, shared Lucene locks, unsafe junction deletion, and bootstrap tool
parity).
"""

import re
import unittest
from pathlib import Path

import pipeline_harness as harness

REPO_ROOT = harness.REPO_ROOT
DEPLOY_SCRIPT = REPO_ROOT / "Deployment/PrTestEnvironments/Deploy-RockEnvironment.ps1"
ROLLBACK_SCRIPT = REPO_ROOT / "Deployment/PrTestEnvironments/Rollback-RockEnvironment.ps1"
QUEUE_SCRIPT = REPO_ROOT / "Deployment/PrTestEnvironments/Invoke-PrEnvironmentCommandQueue.ps1"
DRIFT_SCRIPT = REPO_ROOT / ".github/actions/report-script-drift/Get-ScriptDrift.ps1"
PR_BOOTSTRAP = REPO_ROOT / ".github/workflows/pr-test-bootstrap-command-queue.yml"
PROD_BOOTSTRAP = REPO_ROOT / ".github/workflows/production-bootstrap-command-queue.yml"


class HotSwapGuardTests(unittest.TestCase):
    def test_command_queue_silences_and_clears_clixml_progress_before_receive_job(self):
        """Prevents the 521-second post-'Done.' Receive-Job hang caused by
        unbounded CLIXML progress records accumulated by Invoke-WebRequest /
        Expand-Archive inside Start-Job."""
        text = QUEUE_SCRIPT.read_text()
        self.assertIn('$ProgressPreference = "SilentlyContinue"', text)
        self.assertIn(".Progress.Clear()", text)

    def test_no_script_combines_add_type_path_and_language_parameters(self):
        """Windows PowerShell 5.1 rejects `Add-Type -Path ... -Language ...`
        because -Language belongs only to the -TypeDefinition parameter set."""
        pattern = re.compile(r"Add-Type\b[^\r\n]*-Path\b[^\r\n]*-Language\b|Add-Type\b[^\r\n]*-Language\b[^\r\n]*-Path\b", re.IGNORECASE)
        offenders = []
        for ps1 in (REPO_ROOT / "Deployment").rglob("*.ps1"):
            for lineno, line in enumerate(ps1.read_text().splitlines(), start=1):
                if pattern.search(line):
                    offenders.append(f"{ps1.relative_to(REPO_ROOT)}:{lineno}: {line.strip()}")
        self.assertEqual([], offenders, "Add-Type -Path cannot be combined with -Language in Windows PowerShell 5.1")

    def test_proxy_web_config_never_uses_outbound_rules(self):
        """IIS URL Rewrite <outboundRules> triggers HTTP 500.52 when proxying
        gzip-compressed responses from Rock. Custom headers like X-Rock-Slot
        must be emitted via <httpProtocol><customHeaders> instead."""
        for script in (DEPLOY_SCRIPT, ROLLBACK_SCRIPT):
            text = harness.strip_powershell_comments(script.read_text())
            self.assertNotIn("<outboundRules", text, f"{script.name} must not emit <outboundRules> in proxy web.config")
            self.assertIn("<customHeaders>", text, f"{script.name} must set X-Rock-Slot via <customHeaders>")
            self.assertIn("HTTP_X_FORWARDED_PROTO", text, f"{script.name} must forward X-Forwarded-Proto=https")
            self.assertIn("HTTP_X_FORWARDED_HOST", text, f"{script.name} must forward X-Forwarded-Host")

    def test_blue_green_enforces_zero_double_firing_rock_jobs(self):
        """Standby and active Blue/Green web slots must always have
        RunJobsInIISContext=False; only the single-instance jobs slot (stopped
        before cutover) or non-proxy Tier 1 fallback may run jobs."""
        text = DEPLOY_SCRIPT.read_text()
        self.assertIn("-DisableJobsInWebConfig $true", text)
        self.assertIn("Stop-EnvironmentAppPool -Name $jobsPoolName", text)
        self.assertIn("Sync-JobsSlotDirectory", text)

    def test_blue_green_never_junctions_lucene_or_cache_directories(self):
        """Two active pools sharing a writable Lucene index directory deadlock
        on write.lock. Sync-BlueGreenSlotState must keep Lucene* and Cache as
        per-slot real directories."""
        text = DEPLOY_SCRIPT.read_text()
        match = re.search(r"function Sync-BlueGreenSlotState\s*\{.*?\n\}", text, re.DOTALL)
        self.assertIsNotNone(match, "Sync-BlueGreenSlotState function not found")
        body = match.group(0)
        for isolated in ("LuceneSearchIndex", "LuceneContentCollectionIndex", "Cache", "ChromeEngine"):
            self.assertIn(isolated, body, f"Sync-BlueGreenSlotState must explicitly create per-slot {isolated}")
        self.assertNotRegex(body, r"New-DirectoryJunction[^\r\n]*Lucene", "Lucene directories must never be junctioned")

    def test_release_cleanup_uses_junction_safe_removal(self):
        """Deleting a release folder without unlinking NTFS junctions first
        risks wiping shared Content/Uploads/Files data."""
        text = DEPLOY_SCRIPT.read_text()
        for fn in ("Remove-OldReleases", "Invoke-PreDeployDiskCleanup"):
            match = re.search(rf"function {fn}\s*\{{.*?\n\}}", text, re.DOTALL)
            self.assertIsNotNone(match, f"{fn} not found")
            self.assertIn("Remove-ReleaseDirectorySafe", match.group(0))

    def test_migration_inspector_reads_rock_version_dll_and_guards_assembly_resolve(self):
        """Rock.Version.dll FileVersion matches VersionInfo.GetRockProductVersionNumber()
        (e.g., 1.19.4.4), and OnResolve must guard re-entrancy and skip .resources
        satellite assemblies to prevent STATUS_STACK_OVERFLOW (0xC00000FD)."""
        text = DEPLOY_SCRIPT.read_text()
        self.assertIn('Rock.Version.dll', text)
        self.assertIn('.EndsWith(".resources"', text)
        self.assertIn('_resolving.Add(shortName)', text)
        self.assertIn('dbo.__MigrationHistory', text)
        self.assertIn('dbo.PluginMigration', text)

    def test_bootstrap_workflows_install_7z_and_iis_arr_modules(self):
        """Both test/staging and production bootstrap workflows must install
        7-Zip and IIS URL Rewrite 2.1 + ARR 3.0."""
        for wf in (PR_BOOTSTRAP, PROD_BOOTSTRAP):
            text = wf.read_text()
            self.assertIn("7z", text, f"{wf.name} must install 7-Zip")
            self.assertIn("rewrite_amd64_en-US.msi", text, f"{wf.name} must install IIS URL Rewrite 2.1")
            self.assertIn("requestRouter_amd64.msi", text, f"{wf.name} must install IIS ARR 3.0")

    def test_script_drift_scopes_bootstrap_prefix_for_prod_vs_staging(self):
        """Staging deploys check pr-environments/bootstrap/latest/ while
        production deploys check pr-environments/bootstrap/prod/."""
        text = DRIFT_SCRIPT.read_text()
        self.assertIn("Resolve-DriftBootstrapPrefix", text)
        env_deploy = (REPO_ROOT / ".github/workflows/env-deploy-command.yml").read_text()
        self.assertIn("pr-environments/bootstrap/prod/", env_deploy)
        self.assertIn("pr-environments/bootstrap/latest/", env_deploy)

    def test_production_deploy_exposes_blue_green_strategy_and_fallback_toggle(self):
        """Production workflow exposes deploy_strategy and force_tier1_fallback
        inputs and forwards them to env-deploy-command.yml."""
        prod_deploy = (REPO_ROOT / ".github/workflows/production-deploy.yml").read_text()
        self.assertIn("deploy_strategy:", prod_deploy)
        self.assertIn("force_tier1_fallback:", prod_deploy)
        self.assertIn("deploy_strategy: ${{ inputs.deploy_strategy }}", prod_deploy)
        self.assertIn("force_tier1_fallback: ${{ inputs.force_tier1_fallback }}", prod_deploy)

    def test_rollback_keeps_jobs_slot_isolated_and_preserves_run_jobs_flag(self):
        """Rollback must never point rock-<env>-jobs directly at the web slot
        release path (which has RunJobsInIISContext=False and shares Lucene
        locks) and must preserve runJobsEnabled in releases-state.json."""
        text = ROLLBACK_SCRIPT.read_text()
        self.assertIn("Sync-RollbackJobsSlotDirectory", text)
        self.assertIn("runJobsEnabled      = $runJobsEnabled", text)
        self.assertNotIn('Set-ItemProperty "IIS:\\Sites\\$jobsSite" -Name physicalPath -Value $target.TargetPath', text)

    def test_scheduled_disk_gc_runs_daily_and_skips_pr_cleanup_on_production(self):
        """Command queue agent runs self-throttled daily GC and strictly passes
        -SkipPrEnvironments on commands-prod; GCS GC workflow only touches pr-<digits>/."""
        queue_text = QUEUE_SCRIPT.read_text()
        self.assertIn("Invoke-ScheduledDiskGarbageCollection", queue_text)
        self.assertIn("-SkipPrEnvironments", queue_text)
        self.assertIn("commands-prod", queue_text)

        gc_workflow = (REPO_ROOT / ".github/workflows/pr-test-cleanup.yml").read_text()
        gc_script = (REPO_ROOT / ".github/scripts/prune-pr-gcs-artifacts.sh").read_text()
        self.assertIn("schedule:", gc_workflow)
        self.assertIn("prune-pr-gcs-artifacts.sh", gc_workflow)
        self.assertIn("^pr-([0-9]+)$", gc_script)

    def test_proxy_web_config_uses_atomic_file_replace_not_move_item(self):
        """Windows PowerShell 5.1's Move-Item -Force deletes the target before
        moving, leaving a brief gap where IIS returns HTTP 500.19 on the live
        ARR proxy web.config. Both deploy and rollback writers must use
        [System.IO.File]::Replace instead."""
        for script, fn_name in (
            (DEPLOY_SCRIPT, "Write-BlueGreenProxyWebConfig"),
            (ROLLBACK_SCRIPT, "Write-RollbackProxyWebConfig"),
        ):
            text = harness.strip_powershell_comments(script.read_text())
            match = re.search(rf"function {fn_name}\s*\{{.*?\n\}}", text, re.DOTALL)
            self.assertIsNotNone(match, f"{fn_name} not found in {script.name}")
            body = match.group(0)
            self.assertIn("[System.IO.File]::Replace(", body, f"{fn_name} must use atomic File.Replace")
            self.assertIn("[NullString]::Value", body, f"{fn_name} must pass [NullString]::Value (not $null) to File.Replace")
            self.assertNotIn("Move-Item", body, f"{fn_name} must not use non-atomic Move-Item on proxy web.config")

    def test_live_proxy_config_helpers_guard_writes_with_read_first_checks(self):
        """Unconditional Set-ItemProperty / Set-WebConfigurationProperty calls
        on the live ARR proxy AppPool or MACHINE/WEBROOT/APPHOST flush
        applicationHost.config and recycle the live proxy right at cutover."""
        text = harness.strip_powershell_comments(DEPLOY_SCRIPT.read_text())

        pool_fn = re.search(r"function Ensure-IisProxyAppPool\s*\{.*?\n\}", text, re.DOTALL)
        self.assertIsNotNone(pool_fn, "Ensure-IisProxyAppPool not found")
        pool_body = pool_fn.group(0)
        self.assertIn("Get-ItemProperty", pool_body)
        for line in pool_body.splitlines():
            if "Set-ItemProperty" in line:
                # Every Set-ItemProperty must be nested inside an if-guard (indented >= 8 spaces).
                self.assertGreaterEqual(
                    len(line) - len(line.lstrip(" ")),
                    8,
                    f"Unguarded Set-ItemProperty in Ensure-IisProxyAppPool: {line.strip()}",
                )

        arr_fn = re.search(r"function Enable-IisArrProxyConfiguration\s*\{.*?\n\}", text, re.DOTALL)
        self.assertIsNotNone(arr_fn, "Enable-IisArrProxyConfiguration not found")
        arr_body = arr_fn.group(0)
        self.assertIn("Get-WebConfigurationProperty", arr_body)
        for line in arr_body.splitlines():
            if "Set-WebConfigurationProperty" in line:
                self.assertGreaterEqual(
                    len(line) - len(line.lstrip(" ")),
                    8,
                    f"Unguarded Set-WebConfigurationProperty in Enable-IisArrProxyConfiguration: {line.strip()}",
                )

    def test_no_workflow_step_appends_orphan_table_row_to_step_summary(self):
        """GitHub Actions inserts a blank line between steps appending to
        GITHUB_STEP_SUMMARY, which breaks any Markdown table split across steps.
        Every step that writes a pipe table row to GITHUB_STEP_SUMMARY must
        include its own table separator row (|---|---|)."""
        import yaml

        offenders = []
        for wf_path in sorted((REPO_ROOT / ".github" / "workflows").glob("*.yml")):
            data = yaml.safe_load(wf_path.read_text()) or {}
            for job_name, job in (data.get("jobs") or {}).items():
                for step in (job.get("steps") or []):
                    run = step.get("run") or ""
                    if "GITHUB_STEP_SUMMARY" not in run:
                        continue
                    has_row = bool(
                        re.search(r'^\s*["\']\|[^|\n]+\|', run, re.M)
                        or re.search(r'echo\s+["\']\|[^|\n]+\|', run)
                    )
                    has_sep = bool(re.search(r'\|\s*---+\s*\|', run))
                    if has_row and not has_sep:
                        offenders.append(f"{wf_path.name}::{job_name}::{step.get('name')}")
        self.assertEqual([], offenders, "Steps writing orphan table rows to GITHUB_STEP_SUMMARY break Markdown rendering")

    def test_pre_deploy_cleanup_never_stops_any_app_pool(self):
        """Invoke-PreDeployDiskCleanup runs before artifact download and standby
        warmup. In Blue/Green mode $AppPoolName is the live front-door ARR proxy
        pool (rock-<env>-proxy); stopping it during cleanup caused a 221.6s prod
        HTTP 503 outage on 2026-12-09. Cleanup must stay strictly online."""
        text = harness.strip_powershell_comments(DEPLOY_SCRIPT.read_text())
        match = re.search(r"function Invoke-PreDeployDiskCleanup\s*\{.*?\n\}", text, re.DOTALL)
        self.assertIsNotNone(match, "Invoke-PreDeployDiskCleanup not found")
        body = match.group(0)
        self.assertNotIn(
            "Stop-EnvironmentAppPool",
            body,
            "Invoke-PreDeployDiskCleanup must never stop an app pool before cutover",
        )
        self.assertNotIn(
            "Stop-WebAppPool",
            body,
            "Invoke-PreDeployDiskCleanup must never call Stop-WebAppPool directly",
        )

    def test_blue_green_hot_swap_path_never_stops_live_proxy_pool(self):
        """On the zero-downtime Blue/Green hot-swap path (PATH A), neither
        $AppPoolName nor $proxyPoolName may ever be stopped."""
        text = harness.strip_powershell_comments(DEPLOY_SCRIPT.read_text())
        path_a_idx = text.index("Enable-IisArrProxyConfiguration")
        cutover_idx = text.index("Ensure-IisProxyAppPool -ProxyPoolName $proxyPoolName", path_a_idx)
        path_a = text[path_a_idx:cutover_idx]
        self.assertNotRegex(
            path_a,
            r"Stop-(Environment|Web)AppPool\s+-Name\s+\$(AppPoolName|proxyPoolName)\b",
            "Blue/Green hot-swap PATH A must never stop the live proxy app pool",
        )

    def test_sync_shared_state_stamps_clean_marker_for_blue_green_app_data_subpaths(self):
        """Blue/Green passes App_Data/Files, App_Data/Avatar, and App_Data/Geolocation
        rather than bare App_Data. Sync-SharedStateJunctions must stamp
        $SharedRoot/App_Data/.atomic-clean-v1 for App_Data/* subpaths so
        Invoke-PreDeployDiskCleanup never wipes shared uploads on the next deploy."""
        text = harness.strip_powershell_comments(DEPLOY_SCRIPT.read_text())
        match = re.search(r"function Sync-SharedStateJunctions\s*\{.*?\n\}", text, re.DOTALL)
        self.assertIsNotNone(match, "Sync-SharedStateJunctions not found")
        body = match.group(0)
        self.assertIn("App_Data/*", body)
        self.assertIn("App_Data\\*", body)

    def test_blue_green_disables_autostart_on_retired_standby_slot_and_reenables_on_active(self):
        """Stopping a drained Blue/Green pool leaves IIS autoStart/serverAutoStart/preloadEnabled
        set to True, causing Windows reboots to cold-boot both Blue and Green alongside the jobs
        slot. Deploy and rollback must both disable auto-start on the retired standby slot and
        re-enable it when promoting a slot."""
        deploy_text = harness.strip_powershell_comments(DEPLOY_SCRIPT.read_text())
        self.assertIn("function Disable-IisStandbySlotAutoStart", deploy_text)
        self.assertIn("Disable-IisStandbySlotAutoStart -SlotName $oldPoolToDrain", deploy_text)

        disable_fn = re.search(r"function Disable-IisStandbySlotAutoStart\s*\{.*?\n\}", deploy_text, re.DOTALL)
        self.assertIsNotNone(disable_fn, "Disable-IisStandbySlotAutoStart not found")
        for prop in ("autoStart", "serverAutoStart", "applicationDefaults.preloadEnabled"):
            self.assertIn(prop, disable_fn.group(0), f"Disable-IisStandbySlotAutoStart must disable {prop}")

        slot_fn = re.search(r"function Ensure-IisLoopbackSlotSite\s*\{.*?\n\}", deploy_text, re.DOTALL)
        self.assertIsNotNone(slot_fn, "Ensure-IisLoopbackSlotSite not found")
        for prop in ("autoStart", "serverAutoStart", "applicationDefaults.preloadEnabled"):
            self.assertIn(prop, slot_fn.group(0), f"Ensure-IisLoopbackSlotSite must re-enable {prop}")

        rollback_text = harness.strip_powershell_comments(ROLLBACK_SCRIPT.read_text())
        self.assertIn("function Set-RollbackSlotAutoStart", rollback_text)
        self.assertIn("Set-RollbackSlotAutoStart -SlotName $slotSiteName -Enabled $true", rollback_text)
        self.assertIn("Set-RollbackSlotAutoStart -SlotName $previousSlotPoolToDrain -Enabled $false", rollback_text)


if __name__ == "__main__":
    unittest.main()
