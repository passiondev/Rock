"""Guard RockCleanup workflow purging and the jobs AppPool recycle schedule.

On 2026-11-30, enabling CompletedWorkflowRetentionPeriod across 220 persisted
WorkflowTypes caused RockCleanup.CleanUpWorkflows() to materialize all expired
Workflow rows via .ToList() and issue per-row IsEligibleForDelete() queries,
running past 04:00 AM until IIS hard-killed rock-production-jobs on its scheduled
recycle every night for 10 consecutive days.
"""

import re
import unittest

import pipeline_harness as harness


REPO_ROOT = harness.REPO_ROOT
ROCK_CLEANUP = REPO_ROOT / "Rock" / "Jobs" / "RockCleanup.cs"
DEPLOY_SCRIPT = REPO_ROOT / "Deployment" / "PrTestEnvironments" / "Deploy-RockEnvironment.ps1"


class RockCleanupGuardsTests(unittest.TestCase):
    def test_cleanup_workflows_uses_bounded_set_based_batching(self):
        src = ROCK_CLEANUP.read_text(encoding="utf-8")
        match = re.search(
            r"private int CleanUpWorkflows\(\)(?P<body>.*?)private int CleanUpWorkflowLogs\(\)",
            src,
            re.DOTALL,
        )
        self.assertIsNotNone(match, "Could not locate CleanUpWorkflows() in RockCleanup.cs")
        body = match.group("body")

        self.assertIn(
            "GetExpiredDeletableWorkflowIdsQuery(",
            body,
            "CleanUpWorkflows must select deletable workflow IDs set-based via GetExpiredDeletableWorkflowIdsQuery.",
        )
        self.assertIn(
            "MaxWorkflowDeleteLimit",
            body,
            "CleanUpWorkflows must enforce a per-run MaxWorkflowDeleteLimit cap.",
        )
        self.assertNotIn(
            "IsEligibleForDelete(",
            body,
            "CleanUpWorkflows must not call IsEligibleForDelete() in a per-workflow N+1 loop.",
        )
        self.assertIn("internal const int MaxWorkflowDeleteLimit", src)

    def test_jobs_slot_recycles_outside_rock_cleanup_window(self):
        src = DEPLOY_SCRIPT.read_text(encoding="utf-8")
        jobs_calls = re.findall(
            r"Ensure-IisLoopbackSlotSite[^\r\n]*Jobs[^\r\n]*",
            src,
            re.IGNORECASE,
        )
        self.assertGreaterEqual(
            len(jobs_calls),
            2,
            "Expected both immediate and deferred jobs-slot Ensure-IisLoopbackSlotSite calls.",
        )
        for call in jobs_calls:
            self.assertIn(
                "-RecycleTime '23:30:00'",
                call,
                f"Jobs slot must recycle at 23:30:00 (not 04:00:00 during Rock Cleanup): {call}",
            )


if __name__ == "__main__":
    unittest.main()
