"""Guard RockCleanup workflow purging, WorkflowService parity, and jobs AppPool recycle schedule.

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
WORKFLOW_SERVICE = REPO_ROOT / "Rock" / "Model" / "Workflow" / "Workflow" / "WorkflowService.cs"
WORKFLOW_SERVICE_GENERATED = (
    REPO_ROOT / "Rock" / "Model" / "CodeGenerated" / "WorkflowService.CodeGenerated.cs"
)
DEPLOY_SCRIPT = REPO_ROOT / "Deployment" / "PrTestEnvironments" / "Deploy-RockEnvironment.ps1"


def _extract_csharp_method_body(src: str, signature_regex: str) -> str:
    """Extract a brace-balanced C# method body after comment stripping."""
    clean = harness.strip_csharp_comments(src)
    match = re.search(signature_regex, clean, re.DOTALL)
    if not match:
        raise AssertionError(f"Could not find method matching {signature_regex!r}")
    brace_start = clean.find("{", match.end() - 1)
    if brace_start == -1:
        raise AssertionError(f"No opening brace for {signature_regex!r}")
    depth = 0
    for idx in range(brace_start, len(clean)):
        ch = clean[idx]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return clean[brace_start : idx + 1]
    raise AssertionError(f"Unbalanced braces for {signature_regex!r}")


def _extract_can_delete_referenced_entities(src: str, method_name: str) -> set[str]:
    """Return every Service<Entity> type checked by WorkflowService CanDelete / IsEligibleForDelete."""
    body = _extract_csharp_method_body(src, rf"\bpublic\s+bool\s+{re.escape(method_name)}\s*\(")
    return set(re.findall(r"new\s+Service<\s*([A-Za-z_][A-Za-z0-9_]*)\s*>", body))


def _extract_ps_calls(src: str, function_name: str) -> list[str]:
    """Extract full (including backtick-continued) PowerShell invocations after stripping comments."""
    clean = harness.strip_powershell_comments(src)
    # Collapse PowerShell line continuations (` followed by newline) into single logical lines.
    logical = re.sub(r"`[ \t]*\r?\n", " ", clean)
    calls = []
    for line in logical.splitlines():
        if re.search(rf"\b{re.escape(function_name)}\b", line) and not re.match(
            rf"^\s*function\s+{re.escape(function_name)}\b", line, re.IGNORECASE
        ):
            calls.append(line.strip())
    return calls


class RockCleanupGuardsTests(unittest.TestCase):
    def test_cleanup_workflows_is_bounded_round_robin_atomic_and_disposes_context(self):
        src = ROCK_CLEANUP.read_text(encoding="utf-8")
        body = _extract_csharp_method_body(src, r"\bprivate\s+int\s+CleanUpWorkflows\s*\(")

        self.assertIn("using ( var workflowContext = CreateRockContext()", body)
        self.assertIn("WorkflowService.TryGetSqlRetentionCutoff(", body)
        self.assertIn("WorkflowService.GetExpiredDeletableWorkflowIdsQuery(", body)
        self.assertIn("ExecuteRoundRobinWorkflowCleanup(", body)
        self.assertIn("DeleteExpiredWorkflowBatchAtomically(", body)
        self.assertIn("MaxWorkflowDeleteLimit", body)
        self.assertNotIn("IsEligibleForDelete(", body)
        self.assertNotIn("CanDelete(", body)
        self.assertNotIn("DateTime.MinValue", body)

        atomic_body = _extract_csharp_method_body(
            src, r"\bprivate\s+int\s+DeleteExpiredWorkflowBatchAtomically\s*\("
        )
        self.assertIn("WrapTransaction(", atomic_body)
        self.assertIn("using ( var deleteContext = CreateRockContext()", atomic_body)
        self.assertIn("DELETE crw", atomic_body)
        self.assertIn("DELETE w", atomic_body)

        batch_match = re.search(r"internal\s+const\s+int\s+MaxWorkflowDeleteBatchSize\s*=\s*(\d+)", src)
        self.assertIsNotNone(batch_match)
        self.assertGreater(int(batch_match.group(1)), 0)
        self.assertLessEqual(
            int(batch_match.group(1)),
            1000,
            "Workflow delete batch size must stay <= 1000 to avoid SQL IN exhaustion and cascade lock escalation.",
        )

    def test_workflow_service_set_based_query_matches_can_delete_and_is_eligible_for_delete(self):
        wf_src = WORKFLOW_SERVICE.read_text(encoding="utf-8")
        gen_src = WORKFLOW_SERVICE_GENERATED.read_text(encoding="utf-8")
        rc_src = ROCK_CLEANUP.read_text(encoding="utf-8")

        can_delete_entities = _extract_can_delete_referenced_entities(gen_src, "CanDelete")
        eligible_entities = _extract_can_delete_referenced_entities(wf_src, "IsEligibleForDelete")
        expected_entities = can_delete_entities | eligible_entities
        self.assertTrue(
            expected_entities,
            "Expected WorkflowService CanDelete/IsEligibleForDelete to reference dependent entities.",
        )

        query_sig_and_body_match = re.search(
            r"\binternal\s+static\s+IQueryable<int>\s+GetExpiredDeletableWorkflowIdsQuery\s*\([^)]*\)",
            harness.strip_csharp_comments(wf_src),
            re.DOTALL,
        )
        self.assertIsNotNone(query_sig_and_body_match)
        query_body = _extract_csharp_method_body(
            wf_src, r"\binternal\s+static\s+IQueryable<int>\s+GetExpiredDeletableWorkflowIdsQuery\s*\("
        )
        query_full = query_sig_and_body_match.group(0) + "\n" + query_body
        atomic_body = _extract_csharp_method_body(
            rc_src, r"\bprivate\s+int\s+DeleteExpiredWorkflowBatchAtomically\s*\("
        )
        for entity in sorted(expected_entities):
            self.assertIn(
                entity,
                query_full,
                f"WorkflowService.GetExpiredDeletableWorkflowIdsQuery must cover {entity}.",
            )
            self.assertIn(
                f"[{entity}]",
                atomic_body,
                f"DeleteExpiredWorkflowBatchAtomically must re-assert {entity} dependency check in SQL.",
            )

        # Ensure GroupMemberRequirement anti-semi-joins are split (no OR inhibiting FK index seeks)
        self.assertNotIn("|| gmr.WarningWorkflowId", query_body)
        self.assertIn("DoesNotMeetWorkflowId == w.Id", query_body)
        self.assertIn("WarningWorkflowId == w.Id", query_body)

        # Ensure SQL datetime lower bound is SqlDateTime.MinValue, not DateTime.MinValue
        cutoff_body = _extract_csharp_method_body(
            wf_src, r"\binternal\s+static\s+bool\s+TryGetSqlRetentionCutoff\s*\("
        )
        self.assertIn("SqlDateTime.MinValue.Value", cutoff_body)
        self.assertIsNone(re.search(r"(?<!Sql)DateTime\.MinValue", cutoff_body))

    def test_jobs_slot_and_tier1_fallback_recycle_safely_outside_rock_cleanup(self):
        src = DEPLOY_SCRIPT.read_text(encoding="utf-8")
        calls = _extract_ps_calls(src, "Ensure-IisLoopbackSlotSite")
        jobs_calls = [c for c in calls if re.search(r"jobs", c, re.IGNORECASE)]
        self.assertGreaterEqual(
            len(jobs_calls),
            2,
            "Expected both immediate and deferred jobs-slot Ensure-IisLoopbackSlotSite calls.",
        )
        for call in jobs_calls:
            self.assertIn("-RecycleTime '23:30:00'", call)
            self.assertIn("-DisallowOverlappingRotation $true", call)

        # Shared helper must validate RecycleTime and disallow overlapping rotation.
        clean_ps = harness.strip_powershell_comments(src)
        self.assertIn("function Set-IisAppPoolRecycleSchedule", clean_ps)
        self.assertIn("ValidatePattern('^([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d$')", clean_ps)
        self.assertIn("recycling.disallowOverlappingRotation", clean_ps)
        # Tier-1 fallback must not apply jobs recycle settings to a web slot when a deferred jobs slot is pending.
        self.assertIn("-not $hasDeferredJobsSlot", clean_ps)

    def test_negative_self_tests_prove_guards_catch_regressions(self):
        # 1. Commented-out call must NOT fool _extract_csharp_method_body
        fake_cs = """
        private int CleanUpWorkflows() {
            // ExecuteRoundRobinWorkflowCleanup();
            foreach (var w in list) { workflowService.IsEligibleForDelete(w, out _); }
        }
        """
        body = _extract_csharp_method_body(fake_cs, r"\bprivate\s+int\s+CleanUpWorkflows\s*\(")
        self.assertNotIn("ExecuteRoundRobinWorkflowCleanup", body)
        self.assertIn("IsEligibleForDelete(", body)

        # 2. Multiline backtick-continued PowerShell call without -RecycleTime is caught
        fake_ps = """
        # Ensure-IisLoopbackSlotSite -SlotSiteName $jobsSiteName -RecycleTime '23:30:00'
        Ensure-IisLoopbackSlotSite `
            -SlotSiteName $jobsSiteName `
            -Port 18099
        """
        ps_calls = _extract_ps_calls(fake_ps, "Ensure-IisLoopbackSlotSite")
        self.assertEqual(len(ps_calls), 1)
        self.assertNotIn("-RecycleTime '23:30:00'", ps_calls[0])

        # 3. New entity added to CanDelete is detected by entity extractor
        fake_can_delete = """
        public bool CanDelete( Workflow item, out string errorMessage ) {
            if ( new Service<NewFutureWorkflowLink>( Context ).Queryable().Any( a => a.WorkflowId == item.Id ) ) { return false; }
            return true;
        }
        """
        entities = _extract_can_delete_referenced_entities(fake_can_delete, "CanDelete")
        self.assertEqual(entities, {"NewFutureWorkflowLink"})


if __name__ == "__main__":
    unittest.main()
