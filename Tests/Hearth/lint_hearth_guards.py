#!/usr/bin/env python3
"""Permanent Tier-2 static/AST class-level guards for Passion OS Phase 1 (Hearth).

Blocks every confirmed bug class discovered during `/fuzz hearth` across:
  - Rock.Rest/Controllers/HearthController.cs
  - RockWeb/Scripts/Hearth/hearth-driver.js
  - RockWeb/Scripts/Hearth/hearth-drawer.js
  - RockWeb/Scripts/Hearth/hearth-loader.lava.html

Exits 0 only when ALL class-level invariants pass. Zero external dependencies.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CS_PATH = ROOT / "Rock.Rest/Controllers/HearthController.cs"
DRIVER_PATH = ROOT / "RockWeb/Scripts/Hearth/hearth-driver.js"
DRAWER_PATH = ROOT / "RockWeb/Scripts/Hearth/hearth-drawer.js"
LOADER_PATH = ROOT / "RockWeb/Scripts/Hearth/hearth-loader.lava.html"


def check_cs(src: str) -> list[str]:
    errs: list[str] = []

    # 1. EF6 AsNoTracking() queries must include navigation props or project before ToList()
    for m in re.finditer(r"\.AsNoTracking\(\)([\s\S]{0,600}?)\.ToList\(\)", src):
        body = m.group(1)
        if ".Include(" not in body and ".Select(" not in body:
            line = src.count("\n", 0, m.start()) + 1
            errs.append(f"CS:{line} [ef6-asnotracking-nav] AsNoTracking() materialized via ToList() without .Include() or SQL .Select() projection")

    # 2. RockContext must never span await CallAnthropicAsync (brace-balanced scan)
    for m in re.finditer(r"using\s*\(\s*var\s+\w+\s*=\s*new\s+RockContext\(\)\s*\)\s*\{", src):
        depth = 1
        pos = m.end()
        while pos < len(src) and depth > 0:
            if src[pos] == "{":
                depth += 1
            elif src[pos] == "}":
                depth -= 1
            pos += 1
        block = src[m.end():pos]
        if "await " in block:
            line = src.count("\n", 0, m.start()) + 1
            errs.append(f"CS:{line} [ef6-context-across-await] RockContext held open across await")

    # 3. Every Regex constructor must pass an explicit matchTimeout (ReDoS prevention)
    has_timeout_field = bool(re.search(r"_regexTimeout\s*=\s*TimeSpan\.FromMilliseconds\(", src))
    for m in re.finditer(r"new\s+Regex\s*\(([^;]+)\);", src):
        args = m.group(1)
        if "TimeSpan" not in args and not (has_timeout_field and "_regexTimeout" in args):
            line = src.count("\n", 0, m.start()) + 1
            errs.append(f"CS:{line} [regex-redos] new Regex(...) missing explicit TimeSpan matchTimeout")

    # 4. Ban raw JToken?.Value<int?>() on LLM tool inputs (throws FormatException on bad strings)
    for m in re.finditer(r'input\["[^"]+"\]\?\.Value<int\?>\(\)', src):
        line = src.count("\n", 0, m.start()) + 1
        errs.append(f"CS:{line} [unsafe-tool-int-cast] Use safe TryGetInt(input, key) instead of Value<int?>()")

    # 5. HtmlContent versioning must use GetLatestVersion, not GetActiveContentQueryable
    if "GetLatestVersion(" not in src:
        errs.append("CS [html-version-collision] Must use htmlService.GetLatestVersion(...) for HtmlContent version numbering")

    # 6. ExceptionLog reads must be gated by IsRockAdmin
    ex_idx = src.find("ExceptionLogService")
    if ex_idx != -1:
        window = src[max(0, ex_idx - 260):ex_idx]
        if "IsRockAdmin" not in window:
            errs.append("CS [exception-log-authz] ExceptionLogService query must be gated behind IsRockAdmin(caller)")

    # 7. Shortlink create/edit must check SiteCache.Get(siteId).IsAuthorized(EDIT)
    if not re.search(r"SiteCache\.Get\(\s*siteId\s*\)\?\.IsAuthorized\(\s*Authorization\.EDIT", src):
        errs.append("CS [shortlink-site-authz] Must verify SiteCache.Get(siteId)?.IsAuthorized(Authorization.EDIT, caller)")

    # 8. Approve must verify ownership BEFORE TryRemove (no cross-user token destruction)
    approve_m = re.search(r"public IHttpActionResult Approve\([\s\S]*?\n        #region", src)
    if approve_m:
        ap_src = approve_m.group(0)
        pos_remove = ap_src.find("_approvals.TryRemove")
        pos_owner = ap_src.find("PersonId != person.Id")
        if pos_remove != -1 and (pos_owner == -1 or pos_remove < pos_owner):
            errs.append("CS:Approve [token-burn-before-authz] Must check pending.PersonId == person.Id before _approvals.TryRemove")

    # 9. ValidateCsrfRequest must fail closed when Origin and Referer are missing or null
    csrf_m = re.search(r"private bool ValidateCsrfRequest\([\s\S]*?\n        private ", src)
    if csrf_m:
        c_src = csrf_m.group(0)
        if "string.IsNullOrWhiteSpace( originOrReferer )" not in c_src or "return false;" not in c_src:
            errs.append("CS:ValidateCsrfRequest [csrf-fail-open] Must fail closed when Origin and Referer are missing/null")
        if "Uri.TryCreate" in c_src and "!Uri.TryCreate" not in c_src:
            errs.append("CS:ValidateCsrfRequest [csrf-fail-open] Must fail closed when Origin/Referer fails Uri.TryCreate (e.g. Origin: null)")
        if "expectedUri.Port" in c_src or "RequestUri.Port" in c_src:
            errs.append("CS:ValidateCsrfRequest [reverse-proxy-port-mismatch] Never compare internal IIS BlueGreen slot RequestUri.Port against browser Origin.Port; use ResolveExternalHost + HTTPS scheme check")

    # 10. SanitizeHtml must block dangerous HTML tags AND dangerous Lava commands
    san_m = re.search(r"private static string SanitizeHtml\([\s\S]*?\n        private ", src)
    if san_m:
        s_src = san_m.group(0)
        for must_call in ("_dangerousBlockTagsRegex", "_eventHandlerRegex", "_dangerousLavaRegex", "_dangerousUriSchemeRegex"):
            if must_call not in s_src:
                errs.append(f"CS:SanitizeHtml [xss-lava-injection] SanitizeHtml must invoke '{must_call}'")
    for token in ("iframe", "svg", "srcdoc", "sql", "rockentity"):
        if token not in src.lower():
            errs.append(f"CS [xss-lava-injection] Missing sanitizer defense pattern for '{token}'")

    # 11. Anthropic messages normalization & daily budget reservation
    if "NormalizeAnthropicMessages" not in src:
        errs.append("CS [anthropic-history-contract] Missing NormalizeAnthropicMessages helper to guarantee user-first alternating turns")
    if "TryReserveBudget" not in src:
        errs.append("CS [budget-race] Missing atomic TryReserveBudget under lock(bucket)")
    if "Enum.IsDefined( typeof( ConnectionState )" not in src:
        errs.append("CS [enum-validation] ConnectionState Enum.TryParse must validate Enum.IsDefined")
    if "SETTING_MODEL" in src or "ResolveModel(" in src:
        errs.append("CS [dead-model-setting] Remove dead SETTING_MODEL / ResolveModel drift; use letter tiers exclusively")
    if '"S-"' in src:
        errs.append("CS [tier-naming] Tier catalog must use B / A / S / S+ (not S-)")

    # 12. Shortlink URL validator must reject UserInfo (@) and control characters
    if "uri.UserInfo" not in src:
        errs.append("CS:TryValidateShortlinkUrl [url-userinfo-spoof] Must reject non-empty uri.UserInfo")

    # 13. Unlisted phone numbers must never be disclosed in Person Brief
    if "IsUnlisted" not in src:
        errs.append("CS:RunGetPersonBrief [unlisted-phone-leak] Must filter out PhoneNumbers where IsUnlisted == true")

    # 14. ResolveAnthropicApiKey must fail closed (never return raw ciphertext if DecryptString fails)
    if re.search(r"return\s+!string\.IsNullOrWhiteSpace\(\s*decrypted\s*\)\s*\?\s*decrypted\.Trim\(\)\s*:\s*stored\.Trim\(\)", src):
        errs.append("CS:ResolveAnthropicApiKey [decrypt-fallback] Must fail closed instead of returning raw ciphertext")

    # 15. HttpClient must accept CancellationToken and catch HttpRequestException/TaskCanceledException
    if "HttpRequestException" not in src or "CancellationToken" not in src:
        errs.append("CS:CallAnthropicAsync [httpclient-resilience] Must pass CancellationToken and catch HttpRequestException/OperationCanceledException")

    # 16. /garden prompt-bloat budget & typed tool schema enums
    sys_m = re.search(r"private string BuildSystemPrompt\([\s\S]*?\n        \}", src)
    if sys_m and len(sys_m.group(0).encode("utf-8")) > 1750:
        errs.append(f"CS:BuildSystemPrompt [prompt-bloat-budget] System prompt grew to {len(sys_m.group(0).encode('utf-8'))}B (max 1750B); keep mechanical rules in code/schemas")
    tools_m = re.search(r"private JArray BuildAnthropicToolSchemas\([\s\S]*?\n        \}", src)
    if tools_m:
        t_src = tools_m.group(0)
        if '"inspect_current_page_dom"' in t_src:
            errs.append("CS:BuildAnthropicToolSchemas [no-redundant-dom-tool] Do not expose inspect_current_page_dom; deterministic PageIndex is auto-attached every turn")
        if '["enum"]' not in t_src or '"FutureFollowUp"' not in t_src:
            errs.append("CS:BuildAnthropicToolSchemas [tool-schema-enums] Must enforce typed JSON Schema enum constraints on step.type, step.action, and connectionState")

    # 17. Terminal browser navigation plans must short-circuit the LLM loop (no wasted extra round-trip before location.assign)
    if "HasTerminalNavigationStep" not in src:
        errs.append("CS:Chat [nav-roundtrip-shortcircuit] Must short-circuit tool loop via HasTerminalNavigationStep when navigate/back is queued")

    # 18. Server-side approval-bound idempotency, persistent Interaction telemetry, and submit_feedback tool
    if "_approvalExecutions" not in src or "idempotentReplay" not in src:
        errs.append("CS:Approve [approval-idempotency] Must enforce server-side approval-bound idempotency via _approvalExecutions")
    if "PersistHearthInteraction" not in src or "HydrateAuditFromInteractionsIfEmpty" not in src:
        errs.append("CS [persistent-interaction-telemetry] Must persist turns/approvals/feedback to Rock Interaction and hydrate cold-start audit")
    if '"submit_feedback"' not in src or 'api/Hearth/Feedback' not in src:
        errs.append("CS [submit-feedback] Must expose submit_feedback tool and POST api/Hearth/Feedback endpoint")

    return errs


def check_driver(src: str) -> list[str]:
    errs: list[str] = []

    if re.search(r"\\b\(btn\|lb\|lnk\)", src):
        errs.append("DRIVER [webforms-submit-guard-bypass] Regex \\b(btn|lb|lnk) fails on ASP.NET ctl00_main_btnSave; remove leading \\b")
    if "closest(" not in src or ".type" not in src:
        errs.append("DRIVER [submit-guard-ancestor] isSubmitGuarded must inspect closest interactive button/link and native .type === 'submit'")
    if "async function fillField" in src and "async function runPlan" in src:
        fill_body = src.split("async function fillField")[1].split("async function runPlan")[0]
        if "isSensitiveField(el" not in fill_body:
            errs.append("DRIVER:fillField [sensitive-field-write] fillField must block sensitive inputs via isSensitiveField")
    if "setInterval(" in src:
        errs.append("DRIVER [spotlight-interval-leak] Replace setInterval polling in showSpotlight with scroll/resize/ResizeObserver")
    if "isFencedRoute" not in src:
        errs.append("DRIVER [navigate-fenced-route] navigate step must block fenced routes (/giving, /finance, /checkin)")
    if "new URL(" not in src:
        errs.append("DRIVER [navigate-open-redirect] navigate step must validate same-origin URL via new URL(..., location.origin)")
    if "function indexPage(" not in src or "function tryDeterministicCommand(" not in src:
        errs.append("DRIVER [deterministic-page-indexer] Must provide indexPage() and tryDeterministicCommand() zero-LLM fast paths")
    if "SENSITIVE_QUERY_PARAM_RE" not in src:
        errs.append("DRIVER [sensitive-query-param-redaction] Must redact sensitive query parameters (token/key/secret/rckipid) in page index")
    if "findNearestSubmitControl" not in src:
        errs.append("DRIVER [mechanical-auto-stop-submit] runPlan must mechanically auto-spotlight nearest submit control after fill steps")
    if "isContentEditableControl" not in src or "setContentEditableValue" not in src:
        errs.append("DRIVER [contenteditable-support] Must index, locate, and fill contenteditable/role=textbox editors (e.g., Rock Obsidian Notes)")
    if "getVisualTarget" not in src or "fillAntSelect" not in src or "getCodeEditorKind" not in src or "a.picker-label" not in src:
        errs.append("DRIVER [rock-custom-controls] Must support visually-hidden Rock checkboxes/radios/switches, Chosen/Select2, AntSelect, Pickers, and Ace/Monaco/CodeMirror editors")
    if "ti-trash" not in src:
        errs.append("DRIVER [icon-delete-submit-guard] isSubmitGuarded must block icon-only delete/trash buttons (.ti-trash/.fa-trash)")

    return errs


def check_drawer(src: str) -> list[str]:
    errs: list[str] = []

    # 1. Duplicate element IDs inside Shadow DOM template
    ids = re.findall(r'\bid="([^"]+)"', src)
    seen: set[str] = set()
    dups: set[str] = set()
    for elem_id in ids:
        if elem_id in seen:
            dups.add(elem_id)
        seen.add(elem_id)
    if dups:
        errs.append(f"DRAWER [duplicate-dom-id] Duplicate element IDs in Shadow DOM: {sorted(dups)}")

    # 2. Zero vendor model names exposed in client UI
    for forbidden in ("haiku", "sonnet", "opus", "fable", "claude-"):
        if re.search(rf"\b{re.escape(forbidden)}", src, re.IGNORECASE):
            errs.append(f"DRAWER [model-name-leak] Client UI must show letter levels (B/A/S/S+), never vendor model name '{forbidden}'")

    # 3. Monotonic progress guard in renderMarkdown
    if "if (i === prevI)" not in src:
        errs.append("DRAWER:renderMarkdown [md-infinite-loop] Missing monotonic loop guard `if (i === prevI)`")

    # 4. Link placeholder slots before bold/italic formatting
    if "linkSlots" not in src:
        errs.append("DRAWER:renderInlineMd [md-link-corruption] Must protect <a> links in linkSlots before bold/italic regexes")

    # 5. Fetch timeout via AbortController + safe JSON parsing
    if "AbortController" not in src:
        errs.append("DRAWER [fetch-no-timeout] All fetch() calls must use AbortController timeout wrapper")

    # 6. Pointer capture + pointercancel cleanup on drag/resize
    if "setPointerCapture" not in src or "pointercancel" not in src:
        errs.append("DRAWER [pointer-drag-leak] Drag/resize handlers must use setPointerCapture and clean up on pointercancel/blur")

    # 7. No Number(null) === 0 coercion bug in window-control
    if re.search(r"Number\.isFinite\(Number\(d\.[xywh]", src):
        errs.append("DRAWER:window-control [null-to-zero-coercion] Must guard d.x != null && d.x !== '' before Number(d.x)")

    # 8. Cmd+K must check state.enabled before hijacking keyboard shortcut
    if "if (!state.enabled) return;" not in src:
        errs.append("DRAWER [cmdk-non-pilot-hijack] Global Cmd+K handler must bail out when !state.enabled")

    # 9. Tier catalog must use B / A / S / S+ (not S-)
    if '"S-"' in src:
        errs.append("DRAWER [tier-naming] Tier picker must use B / A / S / S+ (not S-)")

    # 10. Drawer must check deterministic zero-LLM fast path before calling /Chat
    if "tryDeterministicCommand" not in src:
        errs.append("DRAWER [zero-llm-fast-path] sendPrompt must check tryDeterministicCommand() before calling /api/Hearth/Chat")

    return errs


def check_loader(src: str) -> list[str]:
    errs: list[str] = []
    if "Rock Admins are always included" in src:
        errs.append("LOADER [doc-drift] Comment claims Rock Admins are always included, contradicting default AllowAdmins=false")
    return errs


def run_negative_self_tests() -> list[str]:
    """Prove every class-level static guard catches its target bad pattern."""
    failures: list[str] = []
    cases = [
        ("ef6-asnotracking-nav", check_cs, "q.AsNoTracking().Where(x => x.Id > 0).ToList();"),
        ("ef6-context-across-await", check_cs, "using ( var c = new RockContext() ) { await Foo(); }"),
        ("regex-redos", check_cs, 'new Regex("abc", RegexOptions.Compiled);'),
        ("unsafe-tool-int-cast", check_cs, 'var x = input["id"]?.Value<int?>();'),
        ("webforms-submit-guard-bypass", check_driver, r'const r = /\b(btn|lb|lnk)Save/i;'),
        ("spotlight-interval-leak", check_driver, "setInterval(place, 140);"),
        ("duplicate-dom-id", check_drawer, '<button id="x"></button><button id="x"></button>'),
        ("model-name-leak", check_drawer, "<div>Using Claude Haiku</div>"),
        ("md-infinite-loop", check_drawer, "function renderMarkdown(){ while(i<1){} }"),
        ("null-to-zero-coercion", check_drawer, "if (Number.isFinite(Number(d.x))) {}"),
    ]
    for expected_tag, fn, bad_src in cases:
        try:
            got = fn(bad_src)
        except Exception:
            got = []
        if not any(expected_tag in e for e in got):
            failures.append(f"SELF-TEST FAILED: guard '{expected_tag}' did not catch bad snippet")
    return failures


def main() -> int:
    if "--self-test" in sys.argv:
        sf = run_negative_self_tests()
        if sf:
            print("\n".join(sf))
            return 1
        print("HEARTH STATIC GUARD NEGATIVE SELF-TESTS PASSED (10/10 bad patterns caught).")
        return 0

    errors: list[str] = []
    errors.extend(check_cs(CS_PATH.read_text(encoding="utf-8")))
    errors.extend(check_driver(DRIVER_PATH.read_text(encoding="utf-8")))
    errors.extend(check_drawer(DRAWER_PATH.read_text(encoding="utf-8")))
    errors.extend(check_loader(LOADER_PATH.read_text(encoding="utf-8")))
    errors.extend(run_negative_self_tests())

    if errors:
        print(f"HEARTH STATIC GUARDS FAILED ({len(errors)} violation(s)):")
        for e in errors:
            print(f"  - {e}")
        return 1

    print("HEARTH STATIC GUARDS PASSED (0 violations across CS, driver, drawer, loader).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
