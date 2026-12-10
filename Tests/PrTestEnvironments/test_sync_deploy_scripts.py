"""Regression guards for automatic deploy-script sync before VM deploy commands.

Historical failure (2026-12-09 Run 2): PR #55 fixed a 3m42s Blue/Green outage
in Deploy-RockEnvironment.ps1, merged cleanly, and the very next production
deploy still ran the stale script from pr-environments/bootstrap/prod/ because
the bootstrap workflow had not been dispatched manually.

Auto-syncing changed *.ps1 files inside env-deploy-command.yml closes that gap
permanently, while these guards enforce the security and operational invariants:
  - Runs inside env-deploy-command.yml AFTER checkout + GCP auth and BEFORE
    report-script-drift and run-vm-command.
  - Never publishes on InPlace dry runs (apply != true).
  - Enforces queue <-> bootstrap-prefix isolation (commands-prod -> bootstrap/prod/,
    non-prod -> bootstrap/latest/).
  - Reads productionBranch from default_branch over the GitHub API (never from
    the local checkout).
  - Parse-checks every *.ps1 with PowerShell's AST parser before uploading.
  - Sets Content-Type:text/plain; charset=utf-8 on every gsutil upload.
  - Covers every directory that production-bootstrap-command-queue.yml publishes.
"""

import re
import unittest

import pipeline_harness as harness


REPO_ROOT = harness.REPO_ROOT
ENV_DEPLOY_WORKFLOW = REPO_ROOT / ".github" / "workflows" / "env-deploy-command.yml"
PROD_BOOTSTRAP = REPO_ROOT / ".github" / "workflows" / "production-bootstrap-command-queue.yml"
SYNC_ACTION_DIR = REPO_ROOT / ".github" / "actions" / "sync-deploy-scripts"
SYNC_ACTION_YML = SYNC_ACTION_DIR / "action.yml"
SYNC_SCRIPT = SYNC_ACTION_DIR / "Sync-DeployScripts.ps1"


class SyncDeployScriptsWiringTests(unittest.TestCase):
    def setUp(self):
        self.parsed = harness.workflow("env-deploy-command.yml")
        self.steps = self.parsed["jobs"]["deploy"]["steps"]

    def _step_index(self, uses_target):
        for idx, step in enumerate(self.steps):
            if str(step.get("uses", "")) == uses_target:
                return idx
        self.fail(f"Step using '{uses_target}' not found in env-deploy-command.yml")

    def test_sync_step_runs_before_drift_check_and_vm_command(self):
        gcp_idx = self._step_index("./.github/actions/gcp-session")
        sync_idx = self._step_index("./.github/actions/sync-deploy-scripts")
        drift_idx = self._step_index("./.github/actions/report-script-drift")
        run_idx = self._step_index("./.github/actions/run-vm-command")

        self.assertLess(gcp_idx, sync_idx, "sync-deploy-scripts must run after gcp-session")
        self.assertLess(sync_idx, drift_idx, "sync-deploy-scripts must run before report-script-drift")
        self.assertLess(drift_idx, run_idx, "report-script-drift must run before run-vm-command")

    def test_sync_step_passes_queue_scoped_bootstrap_prefix(self):
        sync_idx = self._step_index("./.github/actions/sync-deploy-scripts")
        inputs = self.steps[sync_idx].get("with") or {}
        prefix_expr = str(inputs.get("bootstrap-prefix", ""))

        self.assertIn("commands-prod", prefix_expr)
        self.assertIn("pr-environments/bootstrap/prod/", prefix_expr)
        self.assertIn("pr-environments/bootstrap/latest/", prefix_expr)
        self.assertEqual(str(inputs.get("apply", "")), "${{ env.APPLY }}")
        self.assertEqual(str(inputs.get("mode", "")), "${{ env.DEPLOY_MODE }}")
        self.assertEqual(str(inputs.get("ref-name", "")), "${{ github.ref_name }}")
        self.assertEqual(
            str(inputs.get("default-branch", "")),
            "${{ github.event.repository.default_branch }}",
        )


class SyncDeployScriptsSafetyGuardsTests(unittest.TestCase):
    def setUp(self):
        self.action_text = SYNC_ACTION_YML.read_text(encoding="utf-8")
        self.script_text = SYNC_SCRIPT.read_text(encoding="utf-8")

    def test_script_sets_text_plain_content_type_on_upload(self):
        self.assertIn(
            'gsutil -h "Content-Type:text/plain; charset=utf-8"',
            self.script_text,
            "Sync-DeployScripts.ps1 must set Content-Type:text/plain; charset=utf-8 "
            "so Windows Read-GcsObjectText receives text rather than byte[]",
        )

    def test_script_parses_every_powershell_file_before_uploading(self):
        parse_pos = self.script_text.find("Test-DeployScriptsParse -LocalDirectory")
        upload_pos = self.script_text.find('gsutil -h "Content-Type:text/plain; charset=utf-8"')

        self.assertGreater(parse_pos, 0, "Sync-DeployScripts.ps1 must invoke Test-DeployScriptsParse")
        self.assertGreater(upload_pos, parse_pos, "Parse check must execute before gsutil upload")
        self.assertIn(
            "[System.Management.Automation.Language.Parser]::ParseFile",
            self.script_text,
        )

    def test_script_reads_production_branch_from_default_branch_via_api(self):
        self.assertIn(
            "repos/$Repository/contents/${configPath}?ref=$DefaultBranch",
            self.script_text,
            "productionBranch must be read from default_branch over the GitHub API "
            "using braced ${configPath}?ref=... (PowerShell treats `?` as part of a "
            "variable name in double-quoted strings), never from the local checkout",
        )

    def test_no_unbraced_variable_before_query_string_in_powershell_scripts(self):
        """Prevent the PowerShell `$var?query` interpolation bug class across all
        workflow/deployment scripts: in double-quoted PowerShell strings, `?` is
        valid inside a variable name, so `"$path?ref=x"` looks up `$path?ref` and
        throws under Set-StrictMode instead of interpolating `$path`."""
        unbraced_query = re.compile(r'"[^"\n]*\$[A-Za-z_][A-Za-z0-9_]*\?[A-Za-z_][^"\n]*"')
        offenders = []
        for root_dir in (REPO_ROOT / ".github", REPO_ROOT / "Deployment"):
            for path in sorted(root_dir.rglob("*.ps1")):
                for lineno, line in enumerate(path.read_text(encoding="utf-8", errors="ignore").splitlines(), 1):
                    if line.lstrip().startswith("#"):
                        continue
                    if unbraced_query.search(line):
                        offenders.append(f"{path.relative_to(REPO_ROOT)}:{lineno}: {line.strip()}")
        self.assertEqual(
            offenders,
            [],
            "Found unbraced $var?query interpolation in PowerShell double-quoted string(s); "
            "use ${var}?query or backtick-escape ``? instead:\n" + "\n".join(offenders),
        )

    def test_script_enforces_dry_run_and_queue_prefix_isolation(self):
        self.assertIn("$Mode -eq 'InPlace' -and $Apply -ne 'true'", self.script_text)
        self.assertIn("Queue 'commands-prod' may only publish to 'pr-environments/bootstrap/prod/'", self.script_text)
        self.assertIn("Non-production queue", self.script_text)

    def test_script_covers_every_directory_published_by_production_bootstrap(self):
        published_dirs = sorted(
            set(re.findall(r"(Deployment/[A-Za-z]+)/\*\.ps1", PROD_BOOTSTRAP.read_text(encoding="utf-8")))
        )
        self.assertGreater(len(published_dirs), 0)
        for directory in published_dirs:
            with self.subTest(directory=directory):
                self.assertIn(
                    directory,
                    self.script_text,
                    f"Sync-DeployScripts.ps1 is missing published directory '{directory}'",
                )

    def test_action_uses_env_var_for_action_path_and_early_return_guard(self):
        self.assertIn('& "$env:GITHUB_ACTION_PATH/Sync-DeployScripts.ps1"', self.action_text)
        self.assertNotIn("${{ github.action_path }}", self.action_text)
        self.assertIn('SYNC_SCRIPTS_INVOKED: "1"', self.action_text)


if __name__ == "__main__":
    unittest.main()
