"""Static guard tests for M-F 8a-5p staging auto-wake and cron alignment."""

import unittest

import yaml

import pipeline_harness as harness

REPO_ROOT = harness.REPO_ROOT
WAKE_ACTION = "./.github/actions/wake-staging-environment"
QUEUE_ACTION = "./.github/actions/queue-vm-command"


class StagingAutoWakeGuardTests(unittest.TestCase):
    def test_run_vm_command_wakes_staging_before_queueing_and_skips_production(self):
        steps = harness.action_steps(harness.composite_action("run-vm-command"))
        uses = [step.get("uses") or "" for step in steps]
        self.assertIn(WAKE_ACTION, uses, "run-vm-command must call wake-staging-environment")
        self.assertLess(
            uses.index(WAKE_ACTION),
            uses.index(QUEUE_ACTION),
            "wake-staging-environment must run before queue-vm-command",
        )
        wake_step = steps[uses.index(WAKE_ACTION)]
        cond = str(wake_step.get("if") or "")
        self.assertIn(
            "commands-prod",
            cond,
            "wake-staging-environment step must guard against running on commands-prod",
        )

    def test_wake_script_refuses_production_targets(self):
        script = (REPO_ROOT / ".github/actions/wake-staging-environment/Wake-StagingEnvironment.ps1").read_text()
        self.assertIn("commands-prod", script)
        self.assertIn("--activation-policy=ALWAYS", script)
        self.assertIn("compute', 'instances', 'start'", script)

    def test_wake_script_guards_cloud_sql_patch_against_concurrent_operations(self):
        script = (REPO_ROOT / ".github/actions/wake-staging-environment/Wake-StagingEnvironment.ps1").read_text()
        self.assertIn("Wait-CloudSqlOperationsClear", script)
        self.assertIn("Invoke-CloudSqlPatchWithRetry", script)
        self.assertIn("Test-CloudSqlOperationConflictError", script)
        self.assertIn("--filter=status!=DONE", script)
        self.assertIn("HTTPError", script)

    def test_certificate_renewal_cron_runs_during_mf_business_hours(self):
        wf = yaml.safe_load((harness.WORKFLOWS_DIR / "pr-test-renew-certificates.yml").read_text())
        on_block = wf.get("on") or wf.get(True) or {}
        schedules = on_block.get("schedule") or []
        self.assertTrue(schedules, "pr-test-renew-certificates.yml must keep a weekly schedule")
        for entry in schedules:
            parts = str(entry.get("cron", "")).split()
            self.assertEqual(5, len(parts))
            hour_utc = int(parts[1])
            self.assertGreaterEqual(
                hour_utc,
                13,
                f"Cert renewal cron hour {hour_utc} UTC falls outside M-F 8a-5p ET staging window",
            )
            self.assertLessEqual(
                hour_utc,
                21,
                f"Cert renewal cron hour {hour_utc} UTC falls outside M-F 8a-5p ET staging window",
            )


if __name__ == "__main__":
    unittest.main()
