"""Prevent GitHub Actions `startup_failure` bug classes across every workflow.

A `startup_failure` kills the run before any job starts -- zero jobs, zero logs,
and `actionlint` often exits 0 on the exact workflow that fails at startup.
This suite checks every `.github/workflows/*.yml` file for the failure modes
that have already cost real debugging cycles or taken down PR automation:

1. `pull_request_target` triggers: GitHub's default public-repository policy
   (enforced 2026-12-02) rejects `pull_request_target` at startup unless an
   explicit repository/organization Actions policy allows it.
2. Bare `inputs.*` context in workflows with non-input triggers (`push`,
   `pull_request`, `schedule`, etc.): `inputs` is only guaranteed for
   `workflow_dispatch` and `workflow_call`; multi-trigger workflows must read
   `github.event.inputs.*` (which evaluates to null on non-dispatch events).
3. Undeclared input names referenced through `inputs.<name>` or
   `github.event.inputs.<name>`.
4. Invalid GitHub Actions expression contexts in restricted scopes
   (workflow-level `concurrency`, job-level `concurrency` / `if`, step `if`,
   and `workflow_call.outputs`).
5. YAML anchors and aliases (`&anchor`, `*alias`), which PyYAML resolves
   silently while GitHub Actions rejects them at startup.
6. Local reusable workflow (`uses: ./.github/workflows/...`) trigger, input,
   and secret mismatches (permissions narrowing is enforced in
   `test_environment_deploy.py`).
"""

import re
import unittest

import yaml

import pipeline_harness as harness


REPO_ROOT = harness.REPO_ROOT
WORKFLOW_DIR = REPO_ROOT / ".github" / "workflows"

# Triggers whose runs natively populate the top-level `inputs` context.
INPUT_NATIVE_TRIGGERS = {"workflow_dispatch", "workflow_call"}

EXPRESSION_BLOCK = re.compile(r"\$\{\{(.*?)\}\}", re.DOTALL)
SINGLE_QUOTED_LITERAL = re.compile(r"'(?:''|[^'])*'")
ROOT_CONTEXT = re.compile(r"(?<![.\w])([A-Za-z_][A-Za-z0-9_-]*)\.")
INPUT_REF = re.compile(r"(?:github\.event\.inputs|(?<![.\w])inputs)\.([A-Za-z0-9_-]+)")


def _triggers(workflow):
    """Return the normalized mapping of trigger_name -> config for a workflow."""
    raw = workflow.get("on", workflow.get(True))
    if raw is None:
        return {}
    if isinstance(raw, str):
        return {raw: {}}
    if isinstance(raw, list):
        return {str(item): {} for item in raw}
    if isinstance(raw, dict):
        return {str(k): (v if v is not None else {}) for k, v in raw.items()}
    return {}


def _expressions_in_value(value, implicit_expression=False):
    """Yield expression strings from a YAML scalar (supporting implicit `if:` expressions)."""
    if not isinstance(value, str):
        return
    blocks = EXPRESSION_BLOCK.findall(value)
    if blocks:
        for block in blocks:
            yield block
    elif implicit_expression and value.strip():
        yield value


def _root_contexts(expr):
    """Return top-level GitHub Actions context names referenced in `expr`."""
    without_strings = SINGLE_QUOTED_LITERAL.sub("''", expr)
    return set(ROOT_CONTEXT.findall(without_strings))


def _walk_strings(node, path=""):
    """Yield `(yaml_path, scalar_string)` for every string in a parsed workflow."""
    if isinstance(node, dict):
        for key, value in node.items():
            subpath = f"{path}.{key}" if path else str(key)
            yield from _walk_strings(value, subpath)
    elif isinstance(node, list):
        for index, value in enumerate(node):
            yield from _walk_strings(value, f"{path}[{index}]")
    elif isinstance(node, str):
        yield path, node


def find_pull_request_target_triggers(workflows):
    """Return workflow names declaring a `pull_request_target` trigger."""
    offenders = []
    for name, (_, parsed) in sorted(workflows.items()):
        if "pull_request_target" in _triggers(parsed):
            offenders.append(name)
    return offenders


def find_bare_inputs_in_mixed_trigger_workflows(workflows):
    """Return `(workflow, yaml_path, expr)` where bare `inputs.*` appears alongside non-input triggers."""
    offenders = []
    for name, (_, parsed) in sorted(workflows.items()):
        triggers = _triggers(parsed)
        non_input = sorted(set(triggers) - INPUT_NATIVE_TRIGGERS)
        if not non_input:
            continue

        for yaml_path, scalar in _walk_strings(parsed):
            implicit = yaml_path.endswith(".if")
            for expr in _expressions_in_value(scalar, implicit_expression=implicit):
                if "inputs" in _root_contexts(expr):
                    offenders.append(
                        f"{name} @ {yaml_path} (triggers={sorted(triggers)}): {expr.strip()}"
                    )
    return offenders


def find_undeclared_input_references(workflows):
    """Return references to `inputs.<name>` or `github.event.inputs.<name>` not declared in `on:`."""
    offenders = []
    for name, (_, parsed) in sorted(workflows.items()):
        triggers = _triggers(parsed)
        declared = set()
        for trigger_name in INPUT_NATIVE_TRIGGERS:
            spec = triggers.get(trigger_name) or {}
            if isinstance(spec, dict):
                declared.update((spec.get("inputs") or {}).keys())

        for yaml_path, scalar in _walk_strings(parsed):
            implicit = yaml_path.endswith(".if")
            for expr in _expressions_in_value(scalar, implicit_expression=implicit):
                without_strings = SINGLE_QUOTED_LITERAL.sub("''", expr)
                for match in INPUT_REF.finditer(without_strings):
                    input_name = match.group(1)
                    if input_name not in declared:
                        offenders.append(
                            f"{name} @ {yaml_path}: `{match.group(0)}` not declared in {sorted(declared)}"
                        )
    return offenders


def find_invalid_context_placements(workflows):
    """Return expressions referencing contexts unavailable in their workflow scope."""
    forbidden_by_scope = {
        "workflow_concurrency": {"secrets", "env", "needs", "steps", "runner", "job", "jobs", "matrix", "strategy"},
        "job_concurrency": {"secrets", "env", "steps", "runner"},
        "job_if": {"secrets", "env", "steps", "runner"},
        "step_if": {"secrets"},
        "workflow_call_output": {"secrets", "env", "needs", "steps", "runner", "matrix", "strategy"},
    }

    def check(offenders, wf_name, location, scope, value, implicit=False):
        forbidden = forbidden_by_scope[scope]
        for expr in _expressions_in_value(value, implicit_expression=implicit):
            bad = sorted(_root_contexts(expr) & forbidden)
            if bad:
                offenders.append(f"{wf_name} @ {location} ({scope}): forbidden context {bad} in `{expr.strip()}`")

    offenders = []
    for name, (_, parsed) in sorted(workflows.items()):
        if "concurrency" in parsed:
            for yaml_path, scalar in _walk_strings(parsed["concurrency"], "concurrency"):
                check(offenders, name, yaml_path, "workflow_concurrency", scalar)

        workflow_call = _triggers(parsed).get("workflow_call")
        if isinstance(workflow_call, dict):
            for out_name, out_spec in (workflow_call.get("outputs") or {}).items():
                if isinstance(out_spec, dict) and "value" in out_spec:
                    check(
                        offenders,
                        name,
                        f"on.workflow_call.outputs.{out_name}.value",
                        "workflow_call_output",
                        out_spec["value"],
                    )

        for job_id, job in (parsed.get("jobs") or {}).items():
            if not isinstance(job, dict):
                continue
            if "if" in job:
                check(offenders, name, f"jobs.{job_id}.if", "job_if", str(job["if"]), implicit=True)
            if "concurrency" in job:
                for yaml_path, scalar in _walk_strings(job["concurrency"], f"jobs.{job_id}.concurrency"):
                    check(offenders, name, yaml_path, "job_concurrency", scalar)
            for idx, step in enumerate(job.get("steps") or []):
                if isinstance(step, dict) and "if" in step:
                    check(offenders, name, f"jobs.{job_id}.steps[{idx}].if", "step_if", str(step["if"]), implicit=True)
    return offenders


def find_yaml_anchors_or_aliases(workflows):
    """Return workflows containing YAML anchors or aliases (unsupported by GitHub Actions)."""
    offenders = []
    for name, (raw_text, _) in sorted(workflows.items()):
        for token in yaml.scan(raw_text, Loader=yaml.SafeLoader):
            if isinstance(token, (yaml.AnchorToken, yaml.AliasToken)):
                offenders.append(f"{name}:{token.start_mark.line + 1}: {type(token).__name__}")
                break
    return offenders


def find_reusable_workflow_contract_errors(workflows):
    """Return input, secret, or trigger contract mismatches across local `workflow_call` edges."""
    offenders = []
    edges = 0
    for caller_name, (_, caller) in sorted(workflows.items()):
        for job_id, job in (caller.get("jobs") or {}).items():
            if not isinstance(job, dict):
                continue
            uses = str(job.get("uses") or "")
            if not uses.startswith("./.github/workflows/"):
                continue
            edges += 1
            callee_name = uses.removeprefix("./.github/workflows/")
            if callee_name not in workflows:
                offenders.append(f"{caller_name}:{job_id} calls missing workflow {uses}")
                continue

            _, callee = workflows[callee_name]
            triggers = _triggers(callee)
            if "workflow_call" not in triggers:
                offenders.append(f"{caller_name}:{job_id} calls {callee_name}, which lacks `workflow_call`")
                continue

            wc = triggers.get("workflow_call") or {}
            declared_inputs = wc.get("inputs") or {}
            passed_inputs = job.get("with") or {}

            unknown_inputs = sorted(set(passed_inputs) - set(declared_inputs))
            if unknown_inputs:
                offenders.append(
                    f"{caller_name}:{job_id} passes undeclared input(s) {unknown_inputs} to {callee_name}"
                )

            missing_required_inputs = sorted(
                k for k, spec in declared_inputs.items()
                if (spec or {}).get("required") and k not in passed_inputs
            )
            if missing_required_inputs:
                offenders.append(
                    f"{caller_name}:{job_id} omits required input(s) {missing_required_inputs} for {callee_name}"
                )

            declared_secrets = wc.get("secrets") or {}
            passed_secrets = job.get("secrets")
            if passed_secrets != "inherit":
                secret_map = passed_secrets if isinstance(passed_secrets, dict) else {}
                unknown_secrets = sorted(set(secret_map) - set(declared_secrets))
                if unknown_secrets:
                    offenders.append(
                        f"{caller_name}:{job_id} passes undeclared secret(s) {unknown_secrets} to {callee_name}"
                    )
                missing_required_secrets = sorted(
                    k for k, spec in declared_secrets.items()
                    if (spec or {}).get("required") and k not in secret_map
                )
                if missing_required_secrets:
                    offenders.append(
                        f"{caller_name}:{job_id} omits required secret(s) {missing_required_secrets} for {callee_name}"
                    )
    return offenders, edges


def _load_repo_workflows():
    workflows = {}
    for path in sorted(WORKFLOW_DIR.glob("*.yml")):
        raw_text = path.read_text(encoding="utf-8")
        workflows[path.name] = (raw_text, yaml.safe_load(raw_text) or {})
    return workflows


class WorkflowStartupGuardsTests(harness.HarnessAssertions, unittest.TestCase):
    """Every workflow in `.github/workflows/*.yml` is clear of known `startup_failure` bug classes."""

    @classmethod
    def setUpClass(cls):
        cls.workflows = _load_repo_workflows()

    def test_there_are_workflows_to_scan(self):
        self.assertNotVacuous(self.workflows, f"no workflows found under {WORKFLOW_DIR}")
        self.assertIn("pr-test-deploy.yml", self.workflows)
        self.assertIn("pr-test-lifecycle.yml", self.workflows)
        self.assertIn("pr-test-cleanup.yml", self.workflows)

    def test_no_workflow_uses_pull_request_target(self):
        """GitHub's default public-repo policy (enforced 2026-12-02) blocks
        `pull_request_target` with a `startup_failure` unless an explicit Actions
        policy opts in. Both PR workflows only serve internal branches and work
        safely on `pull_request`."""
        offenders = find_pull_request_target_triggers(self.workflows)
        self.assertEqual(
            [],
            offenders,
            "workflows declare `pull_request_target`, which hits startup_failure on "
            "public repositories under GitHub's default policy:\n  " + "\n  ".join(offenders),
        )

    def test_no_mixed_trigger_workflow_references_the_bare_inputs_context(self):
        """Non-dispatch triggers (`push`, `pull_request`, `schedule`) do not populate
        `inputs.*`. Unlike `staging-deploy.yml`'s earlier jobs-only check, this scans
        top-level `concurrency`, `env`, and every job across every workflow."""
        offenders = find_bare_inputs_in_mixed_trigger_workflows(self.workflows)
        self.assertEqual(
            [],
            offenders,
            "workflows with non-dispatch triggers reference bare `inputs.*`; use "
            "`github.event.inputs.*` instead:\n  " + "\n  ".join(offenders),
        )

    def test_every_input_reference_names_a_declared_input(self):
        offenders = find_undeclared_input_references(self.workflows)
        self.assertEqual(
            [],
            offenders,
            "workflows reference undeclared workflow inputs:\n  " + "\n  ".join(offenders),
        )

    def test_no_expression_uses_a_context_forbidden_in_its_scope(self):
        offenders = find_invalid_context_placements(self.workflows)
        self.assertEqual(
            [],
            offenders,
            "workflows reference contexts unavailable in their scope (causes startup_failure):\n  "
            + "\n  ".join(offenders),
        )

    def test_no_workflow_uses_yaml_anchors_or_aliases(self):
        offenders = find_yaml_anchors_or_aliases(self.workflows)
        self.assertEqual(
            [],
            offenders,
            "GitHub Actions rejects YAML anchors/aliases at startup:\n  " + "\n  ".join(offenders),
        )

    def test_reusable_workflow_calls_match_callee_contracts(self):
        offenders, edges = find_reusable_workflow_contract_errors(self.workflows)
        self.assertGreaterEqual(edges, 3, "expected local reusable workflow calls, scan stopped matching")
        self.assertEqual(
            [],
            offenders,
            "reusable workflow calls violate callee input/secret/trigger contracts:\n  "
            + "\n  ".join(offenders),
        )


class StartupGuardNegativeTests(unittest.TestCase):
    """Prove every guard fails on the unfixed workflow shapes and bad patterns."""

    @staticmethod
    def _parse(text):
        return {"broken.yml": (text, yaml.safe_load(text) or {})}

    def test_rejects_unfixed_pull_request_target_and_concurrency_inputs(self):
        unfixed_pr_deploy = """
name: PR Test Environment Deploy
"on":
  pull_request_target:
    types: [labeled, synchronize]
  workflow_dispatch:
    inputs:
      pr_number:
        required: true
        type: string
concurrency:
  group: pr-test-deploy-${{ github.event.pull_request.number || inputs.pr_number }}
  cancel-in-progress: true
jobs:
  prepare:
    runs-on: ubuntu-latest
    steps: []
"""
        parsed = self._parse(unfixed_pr_deploy)
        self.assertEqual(["broken.yml"], find_pull_request_target_triggers(parsed))
        self.assertEqual(1, len(find_bare_inputs_in_mixed_trigger_workflows(parsed)))

    def test_rejects_unfixed_schedule_workflow_using_bare_inputs(self):
        unfixed_cleanup = """
name: Cleanup
"on":
  schedule:
    - cron: "0 7 * * *"
  workflow_dispatch:
    inputs:
      apply:
        type: boolean
        default: true
jobs:
  gc:
    runs-on: ubuntu-latest
    steps:
      - env:
          APPLY: ${{ github.event_name == 'schedule' && 'true' || inputs.apply }}
        run: echo "$APPLY"
"""
        hits = find_bare_inputs_in_mixed_trigger_workflows(self._parse(unfixed_cleanup))
        self.assertEqual(1, len(hits))
        self.assertIn("inputs.apply", hits[0])

    def test_rejects_undeclared_input_even_through_github_event_inputs(self):
        typo = """
name: Typo
"on":
  push:
  workflow_dispatch:
    inputs:
      ref:
        type: string
jobs:
  run:
    runs-on: ubuntu-latest
    steps:
      - run: echo "${{ github.event.inputs.reff }}"
"""
        hits = find_undeclared_input_references(self._parse(typo))
        self.assertEqual(1, len(hits))
        self.assertIn("reff", hits[0])

    def test_rejects_forbidden_context_in_concurrency_and_if(self):
        bad_ctx = """
name: BadContext
"on": [push]
concurrency:
  group: test-${{ secrets.TOKEN }}
jobs:
  build:
    if: env.SKIP != 'true'
    runs-on: ubuntu-latest
    steps:
      - if: ${{ secrets.ALLOW == '1' }}
        run: echo hi
"""
        hits = find_invalid_context_placements(self._parse(bad_ctx))
        self.assertEqual(3, len(hits))

    def test_rejects_yaml_anchor_and_alias(self):
        anchored = """
name: Anchored
"on":
  push:
    paths: &shared
      - '.github/**'
  pull_request:
    paths: *shared
jobs:
  t:
    runs-on: ubuntu-latest
    steps: []
"""
        hits = find_yaml_anchors_or_aliases(self._parse(anchored))
        self.assertEqual(1, len(hits))

    def test_rejects_reusable_workflow_input_and_secret_mismatches(self):
        caller = """
"on": [push]
jobs:
  call:
    uses: ./.github/workflows/callee.yml
    with:
      bogus: 1
    secrets:
      WRONG_SECRET: ${{ secrets.X }}
"""
        callee = """
"on":
  workflow_call:
    inputs:
      needed:
        required: true
        type: string
    secrets:
      API_KEY:
        required: true
jobs:
  j:
    runs-on: ubuntu-latest
    steps: []
"""
        wfs = {
            "caller.yml": (caller, yaml.safe_load(caller)),
            "callee.yml": (callee, yaml.safe_load(callee)),
        }
        hits, edges = find_reusable_workflow_contract_errors(wfs)
        self.assertEqual(1, edges)
        joined = "\n".join(hits)
        self.assertIn("undeclared input(s) ['bogus']", joined)
        self.assertIn("omits required input(s) ['needed']", joined)
        self.assertIn("undeclared secret(s) ['WRONG_SECRET']", joined)
        self.assertIn("omits required secret(s) ['API_KEY']", joined)


if __name__ == "__main__":
    unittest.main()
