"""Prevent Windows Pester Clear-TestDrive races from unwaited async directory deletes.

On Windows, `Remove-DirectoryFast -Async` launches a detached background
`cmd.exe /c rmdir /s /q` process. When a Pester suite imports the real
`Remove-DirectoryFast` alongside a function that calls it with `-Async`
against `$TestDrive` (such as `Invoke-DedicatedSiteReplace` or
`Remove-OldReleases`), that background process can still be deleting files
when Pester runs `Clear-TestDrive` at the end of a `Describe` block, throwing:

    Remove-Item: The system cannot find the file specified.
    at Clear-TestDrive, Pester.psm1

which aborts the container and fails unrun tests even though every assertion
passed (seen on runs #157 and #158 in `DeployBranch.Tests.ps1`).

Suites that test higher-level deploy behavior must stub `Remove-DirectoryFast`
via `-Supplied` to delete synchronously inside `$TestDrive`. Direct tests of
`Remove-DirectoryFast -Async` (in `DeploySpeedHelpers.Tests.ps1`) must poll
until the deleted path is gone before returning.
"""

import re
import unittest

import pipeline_harness as harness


DEPLOY_ROCK_SCRIPT = (
    harness.REPO_ROOT / "Deployment" / "PrTestEnvironments" / "Deploy-RockEnvironment.ps1"
)
DEPLOY_PR_SCRIPT = (
    harness.REPO_ROOT / "Deployment" / "PrTestEnvironments" / "Deploy-PrEnvironment.ps1"
)
PESTER_DIR = harness.REPO_ROOT / "Tests" / "PrTestEnvironments" / "Pester"
DEPLOY_BRANCH_TESTS = PESTER_DIR / "DeployBranch.Tests.ps1"


def _extract_functions(script_text: str) -> dict[str, str]:
    """Return {function_name: body_text} for top-level PowerShell functions."""
    cleaned = harness.strip_powershell_comments(script_text)
    functions: dict[str, str] = {}
    pattern = re.compile(r"(?m)^\s*function\s+([A-Za-z0-9_-]+)\s*\{")
    for match in pattern.finditer(cleaned):
        name = match.group(1)
        depth = 0
        start = match.end() - 1
        end = start
        for idx in range(start, len(cleaned)):
            ch = cleaned[idx]
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    end = idx + 1
                    break
        functions[name] = cleaned[start:end]
    return functions


def _find_unconditional_async_delete_functions(script_text: str) -> set[str]:
    """Find functions that pass literal `-Async` to `Remove-DirectoryFast`
    (directly or transitively) without gating on their own `-Async` switch."""
    functions = _extract_functions(script_text)
    async_callers: set[str] = set()

    # Direct callers: invoke Remove-DirectoryFast ... -Async and do NOT declare
    # an `$Async` switch parameter that gates the call.
    direct_re = re.compile(r"\bRemove-DirectoryFast\b[^\r\n]*-Async\b", re.IGNORECASE)
    async_param_re = re.compile(r"\[switch\]\s*\$Async\b", re.IGNORECASE)

    for name, body in functions.items():
        if name == "Remove-DirectoryFast":
            continue
        if direct_re.search(body) and not async_param_re.search(body):
            async_callers.add(name)

    # Also catch functions that pass literal `-Async` to another wrapper like
    # `Remove-ReleaseDirectorySafe -Path ... -Async`.
    wrapper_async_re = re.compile(
        r"\b([A-Za-z0-9_-]+)\b[^\r\n]*-Async\b", re.IGNORECASE
    )
    wrapper_names = {
        name
        for name, body in functions.items()
        if name != "Remove-DirectoryFast" and direct_re.search(body)
    }

    changed = True
    while changed:
        changed = False
        for name, body in functions.items():
            if name in async_callers or name == "Remove-DirectoryFast":
                continue
            if async_param_re.search(body):
                continue
            for m in wrapper_async_re.finditer(body):
                if m.group(1) in wrapper_names:
                    async_callers.add(name)
                    changed = True
                    break
            if name in async_callers:
                continue
            for caller in list(async_callers):
                if re.search(rf"\b{re.escape(caller)}\b", body):
                    async_callers.add(name)
                    changed = True
                    break

    return async_callers


def _imported_script_functions(pester_text: str) -> set[str]:
    """Return function names passed to `Import-ScriptFunction ... -Name ...`
    (excluding names under `-Supplied`)."""
    cleaned = harness.strip_powershell_comments(pester_text)
    imported: set[str] = set()
    # Find each Import-ScriptFunction(...) call up to its closing ')'
    for m in re.finditer(r"Import-ScriptFunction\b", cleaned):
        start = m.start()
        # Walk backwards to opening '(' if present, otherwise scan to line end
        paren_depth = 0
        pos = start
        while pos > 0 and cleaned[pos - 1] in " \t":
            pos -= 1
        if pos > 0 and cleaned[pos - 1] == "(":
            pos -= 1
            end = pos
            for idx in range(pos, len(cleaned)):
                if cleaned[idx] == "(":
                    paren_depth += 1
                elif cleaned[idx] == ")":
                    paren_depth -= 1
                    if paren_depth == 0:
                        end = idx + 1
                        break
            call_text = cleaned[pos:end]
        else:
            end = cleaned.find("\n", start)
            call_text = cleaned[start : end if end != -1 else len(cleaned)]

        name_section = re.search(
            r"-Name\b(.*?)(?:-(?:Supplied|Path|AllowMissing)\b|\)$)",
            call_text,
            re.DOTALL | re.IGNORECASE,
        )
        if not name_section:
            continue
        for fn in re.findall(r"['\"]([A-Za-z0-9_-]+)['\"]", name_section.group(1)):
            imported.add(fn)
    return imported


class PesterAsyncDeleteGuardTests(harness.HarnessAssertions, unittest.TestCase):
    def test_discovers_known_unconditional_async_delete_callers(self):
        """Non-vacuousness check: make sure the static scanner still detects
        the real async-delete callers in Deploy-RockEnvironment.ps1."""
        callers = _find_unconditional_async_delete_functions(
            DEPLOY_ROCK_SCRIPT.read_text(encoding="utf-8")
        )
        self.assertIn("Invoke-DedicatedSiteReplace", callers)
        self.assertIn("Remove-OldReleases", callers)

    def test_no_pester_suite_imports_real_remove_directory_fast_with_async_callers(self):
        """Importing the real Remove-DirectoryFast alongside an unconditional
        `-Async` caller spawns detached cmd.exe /c rmdir processes inside
        $TestDrive that race Pester's Clear-TestDrive on Windows."""
        async_callers = _find_unconditional_async_delete_functions(
            DEPLOY_ROCK_SCRIPT.read_text(encoding="utf-8")
        ) | _find_unconditional_async_delete_functions(
            DEPLOY_PR_SCRIPT.read_text(encoding="utf-8")
        )
        self.assertNotVacuous(async_callers, "no unconditional async-delete callers found")

        suites = sorted(PESTER_DIR.glob("*.Tests.ps1"))
        self.assertNotVacuous(suites, "no Pester test suites found")

        offenders = []
        for suite in suites:
            imported = _imported_script_functions(suite.read_text(encoding="utf-8"))
            if "Remove-DirectoryFast" not in imported:
                continue
            overlap = sorted(imported & async_callers)
            if overlap:
                offenders.append(f"{suite.name} imports Remove-DirectoryFast with {', '.join(overlap)}")

        self.assertEqual(
            [],
            offenders,
            "Pester suites importing real Remove-DirectoryFast with async-delete callers "
            "race Clear-TestDrive on Windows (move Remove-DirectoryFast to -Supplied and "
            "stub synchronously): " + "; ".join(offenders),
        )

    def test_deploy_branch_tests_stubs_remove_directory_fast_synchronously(self):
        text = DEPLOY_BRANCH_TESTS.read_text(encoding="utf-8")
        imported = _imported_script_functions(text)
        self.assertIn("Invoke-DedicatedSiteReplace", imported)
        self.assertNotIn("Remove-DirectoryFast", imported)
        self.assertRegex(
            text,
            r"function\s+Script:Remove-DirectoryFast\b",
            "DeployBranch.Tests.ps1 must provide a synchronous Script:Remove-DirectoryFast stub",
        )


if __name__ == "__main__":
    unittest.main()
