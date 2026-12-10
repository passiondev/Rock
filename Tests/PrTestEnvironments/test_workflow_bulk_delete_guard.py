"""Guard against row-by-row EF delete loops when removing WorkflowActionType or WorkflowActivityType.

Deleting an action or activity type on a persisted WorkflowType with tens of thousands
of historical runs previously loaded every WorkflowAction/WorkflowActivity row into
memory (.ToList()) and called EF SaveChanges() every 100 rows inside WorkflowTypeDetail,
blowing past the 600s executionTimeout and holding an exclusive ASP.NET session lock.
"""

import re
import unittest

import pipeline_harness as harness


REPO_ROOT = harness.REPO_ROOT
WORKFLOW_TYPE_DETAIL = (
    REPO_ROOT / "RockWeb" / "Blocks" / "WorkFlow" / "WorkflowTypeDetail.ascx.cs"
)
WORKFLOW_ACTION_SERVICE = (
    REPO_ROOT / "Rock" / "Model" / "Workflow" / "WorkflowAction" / "WorkflowActionService.cs"
)
WORKFLOW_ACTIVITY_SERVICE = (
    REPO_ROOT / "Rock" / "Model" / "Workflow" / "WorkflowActivity" / "WorkflowActivityService.cs"
)


class WorkflowTypeBulkDeleteGuardTests(unittest.TestCase):
    def test_workflow_type_detail_uses_set_based_bulk_deletes(self):
        src = WORKFLOW_TYPE_DETAIL.read_text(encoding="utf-8")

        self.assertIn(
            "workflowActionService.DeleteByActionTypeId(",
            src,
            "WorkflowTypeDetail must delete historical WorkflowActions via DeleteByActionTypeId.",
        )
        self.assertIn(
            "workflowActivityService.DeleteByActivityTypeId(",
            src,
            "WorkflowTypeDetail must delete historical WorkflowActivities via DeleteByActivityTypeId.",
        )
        self.assertIsNone(
            re.search(r"workflowActionService\.Delete\s*\(", src),
            "WorkflowTypeDetail must not delete WorkflowAction rows one by one via EF.",
        )
        self.assertIsNone(
            re.search(r"workflowActivityService\.Delete\s*\(", src),
            "WorkflowTypeDetail must not delete WorkflowActivity rows one by one via EF.",
        )

    def test_workflow_action_service_deletes_in_bounded_sql_batches(self):
        src = WORKFLOW_ACTION_SERVICE.read_text(encoding="utf-8")
        self.assertIn("DeleteByActionTypeId(", src)
        self.assertIn("DELETE TOP (@p1)", src)
        self.assertIn("FROM [WorkflowAction]", src)
        self.assertIn("WHERE [ActionTypeId] = @p0", src)
        match = re.search(r"DefaultBulkDeleteBatchSize\s*=\s*(\d+)", src)
        self.assertIsNotNone(match, "WorkflowActionService must define DefaultBulkDeleteBatchSize.")
        batch_size = int(match.group(1))
        self.assertGreater(batch_size, 0)
        self.assertLess(
            batch_size,
            5000,
            "Batch size must stay below SQL Server's 5,000-row lock escalation threshold.",
        )

    def test_workflow_activity_service_cleans_children_and_self_fks_in_bounded_batches(self):
        src = WORKFLOW_ACTIVITY_SERVICE.read_text(encoding="utf-8")
        self.assertIn("DeleteByActivityTypeId(", src)
        self.assertIn("DELETE TOP (@p1) wa", src)
        self.assertIn("FROM [WorkflowAction] wa", src)
        self.assertIn("UPDATE TOP (@p1) child", src)
        self.assertIn("SET child.[ActivatedByActivityId] = NULL", src)
        self.assertIn("FROM [WorkflowActivity]", src)
        self.assertIn("WHERE [ActivityTypeId] = @p0", src)
        match = re.search(r"DefaultBulkDeleteBatchSize\s*=\s*(\d+)", src)
        self.assertIsNotNone(match, "WorkflowActivityService must define DefaultBulkDeleteBatchSize.")
        batch_size = int(match.group(1))
        self.assertGreater(batch_size, 0)
        self.assertLess(
            batch_size,
            5000,
            "Batch size must stay below SQL Server's 5,000-row lock escalation threshold.",
        )


if __name__ == "__main__":
    unittest.main()
