#!/usr/bin/env python3
"""Permanent Tier-2 static/AST class-level guards for Passion OS Phase 1 (Hearth).

Blocks every confirmed bug class discovered during `/fuzz hearth` (Rounds 1 & 2) across:
  - Rock.Rest/Controllers/HearthController.cs
  - RockWeb/Scripts/Hearth/hearth-driver.js
  - RockWeb/Scripts/Hearth/hearth-drawer.js
  - RockWeb/Scripts/Hearth/hearth-loader.lava.html

All method extractors fail closed (`else:` emits an error) so signature changes can
never silently disable a guard. Exits 0 only when ALL invariants AND ALL negative
self-tests pass. Zero external dependencies.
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

    # 8. Approve must verify peek ownership BEFORE TryRemove (no cross-user token destruction) — fail-closed extractor
    approve_m = re.search(r"public IHttpActionResult Approve\([\s\S]*?\n        #region", src)
    if not approve_m:
        errs.append("CS:Approve [extractor-missing] Could not locate Approve() method for security inspection")
    else:
        ap_src = approve_m.group(0)
        pos_remove = ap_src.find("_approvals.TryRemove")
        pos_owner = ap_src.find("peek.PersonId != person.Id")
        if pos_remove != -1 and (pos_owner == -1 or pos_remove < pos_owner):
            errs.append("CS:Approve [token-burn-before-authz] Must check peek.PersonId != person.Id before _approvals.TryRemove")

    # 9. ValidateCsrfRequest must fail closed when Origin and Referer are missing or null — fail-closed extractor
    csrf_m = re.search(r"private bool ValidateCsrfRequest\([\s\S]*?\n        private ", src)
    if not csrf_m:
        errs.append("CS:ValidateCsrfRequest [extractor-missing] Could not locate ValidateCsrfRequest() method")
    else:
        c_src = csrf_m.group(0)
        if "string.IsNullOrWhiteSpace( originOrReferer )" not in c_src or "return false;" not in c_src:
            errs.append("CS:ValidateCsrfRequest [csrf-fail-open] Must fail closed when Origin and Referer are missing/null")
        if "Uri.TryCreate" in c_src and "!Uri.TryCreate" not in c_src:
            errs.append("CS:ValidateCsrfRequest [csrf-fail-open] Must fail closed when Origin/Referer fails Uri.TryCreate (e.g. Origin: null)")
        if "expectedUri.Port" in c_src or "RequestUri.Port" in c_src:
            errs.append("CS:ValidateCsrfRequest [reverse-proxy-port-mismatch] Never compare internal IIS BlueGreen slot RequestUri.Port against browser Origin.Port; use ResolveExternalHost + HTTPS scheme check")

    # 10. SanitizeHtml must decode FIRST, strip ALL Lava ({%...%} and {{...}}), catch timeouts, and fail closed
    san_m = re.search(r"private static string SanitizeHtml\([\s\S]*?\n        private ", src)
    if not san_m:
        errs.append("CS:SanitizeHtml [extractor-missing] Could not locate SanitizeHtml() method")
    else:
        s_src = san_m.group(0)
        for must_call in ("_dangerousBlockTagsRegex", "_eventHandlerRegex", "_dangerousLavaRegex", "_dangerousUriSchemeRegex"):
            if must_call not in s_src:
                errs.append(f"CS:SanitizeHtml [xss-lava-injection] SanitizeHtml must invoke '{must_call}'")
        pos_decode = s_src.find("WebUtility.HtmlDecode")
        pos_block = s_src.find("_dangerousBlockTagsRegex")
        if pos_decode == -1 or pos_block == -1 or pos_decode > pos_block:
            errs.append("CS:SanitizeHtml [strict-lava-strip] Must HtmlDecode BEFORE tag/event/Lava stripping (blocks multi-encoded XSS)")
        if "RegexMatchTimeoutException" not in s_src or 'lower.Contains( "{%" )' not in s_src or 'collapsed.Contains( "javascript:" )' not in s_src:
            errs.append("CS:SanitizeHtml [strict-lava-strip] Must catch RegexMatchTimeoutException and fail closed on residual {%/{{/<script and whitespace-split javascript:")
    if r'\{%[\s\S]*?(?:%\}|$)|\{\{[\s\S]*?(?:\}\}|$)' not in src:
        errs.append("CS [strict-lava-strip] _dangerousLavaRegex must strip full {%...%} and {{...}} directives to closing delimiter or end-of-string (no lazy optional delimiter)")
    if r'j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t' not in src:
        errs.append("CS [strict-lava-strip] _dangerousUriSchemeRegex must block whitespace/tab/newline-split javascript: URIs")
    if '"$1=[REDACTED]"' in src:
        errs.append("CS [rckipid-double-equals] _sensitiveQueryParamRegex $1 already captures '=', so replacement must be '$1[REDACTED]'")
    for token in ("iframe", "svg", "srcdoc"):
        if token not in src.lower():
            errs.append(f"CS [xss-lava-injection] Missing sanitizer defense pattern for '{token}'")

    # 11. Infinite sensitive-fence brick loop prevention
    if re.search(r"History\.Any\([^)]*IsSensitiveText", src):
        errs.append("CS:Chat [no-sensitive-history-brick] Never block current clean prompt because prior fenced history contains sensitive keywords; strip sensitive turns in NormalizeAnthropicMessages instead")
    norm_m = re.search(r"private static JArray NormalizeAnthropicMessages\([\s\S]*?\n        private ", src)
    if not norm_m:
        errs.append("CS:NormalizeAnthropicMessages [extractor-missing] Could not locate NormalizeAnthropicMessages()")
    elif "IsSensitiveText(" not in norm_m.group(0):
        errs.append("CS:NormalizeAnthropicMessages [no-sensitive-history-brick] Must omit sensitive/fenced history turns instead of bricking clean prompts")

    # 12. Encoded route-fence bypass prevention (/%67iving)
    fence_m = re.search(r"private static bool IsFencedRoute\([\s\S]*?\n        private ", src)
    if not fence_m:
        errs.append("CS:IsFencedRoute [extractor-missing] Could not locate IsFencedRoute()")
    else:
        f_src = fence_m.group(0)
        if "Uri.UnescapeDataString" not in f_src or "UriFormatException" not in f_src:
            errs.append("CS:IsFencedRoute [encoded-route-fence] Must iteratively Uri.UnescapeDataString and fail closed on UriFormatException")

    # 13. No all-or-nothing DOM truncation cliff (>12KB wipe)
    if "TruncateDomSnapshot" in src or '["truncated"] = true' in src:
        errs.append("CS [no-dom-truncation-cliff] Never discard entire DOM snapshot via TruncateDomSnapshot; use compact bounded projection in BuildContextualUserMessage")

    # 14. Budget reservation + midnight-safe dayKey reconciliation + enums
    if "TryReserveBudget" not in src or "out var reservedDayKey" not in src or "ReconcileBudget( personId, reservedDayKey" not in src:
        errs.append("CS [budget-race] Must use atomic TryReserveBudget(..., out var reservedDayKey) reconciled inside try/finally")
    if "Enum.IsDefined( typeof( ConnectionState )" not in src:
        errs.append("CS [enum-validation] ConnectionState Enum.TryParse must validate Enum.IsDefined")
    if "SETTING_MODEL" in src or "ResolveModel(" in src:
        errs.append("CS [dead-model-setting] Remove dead SETTING_MODEL / ResolveModel drift; use letter tiers exclusively")
    if '"S-"' in src:
        errs.append("CS [tier-naming] Tier catalog must use B / A / S / S+ (not S-)")

    # 15. ApprovalExecutionRecord must use ApprovalExecState enum (not illegal-state bool pair)
    if "public volatile bool InProgress" in src or "public volatile bool Completed" in src or "enum ApprovalExecState" not in src:
        errs.append("CS [approval-state-enum] ApprovalExecutionRecord must use immutable ApprovalExecState enum, not loose InProgress/Completed bools")

    # 16. Indexed cold-start Interaction hydration + SQL-side HtmlContent GroupBy
    hyd_m = re.search(r"private static void HydrateAuditFromInteractionsIfEmpty\([\s\S]*?\n        private ", src)
    if not hyd_m:
        errs.append("CS:HydrateAuditFromInteractionsIfEmpty [extractor-missing] Could not locate HydrateAuditFromInteractionsIfEmpty()")
    else:
        h_src = hyd_m.group(0)
        if "Interlocked.CompareExchange" not in h_src or "InteractionComponentId" not in h_src or "InteractionChannel.Guid == _hearthChannelGuid" in h_src:
            errs.append("CS:HydrateAuditFromInteractionsIfEmpty [indexed-interaction-hydration] Must use one-shot Interlocked latch and indexed InteractionComponentId filter (never scan Interaction via InteractionChannel.Guid)")
    if re.search(r"\.ToList\(\)\s*\.GroupBy\(\s*h\s*=>\s*h\.BlockId", src):
        errs.append("CS:RunGetPageAndBlocks [sql-side-html-groupby] Must push HtmlContent GroupBy into SQL before ToList() so full version history is never loaded into IIS memory")

    # 17. Shortlink URL validator, unlisted phones, fail-closed decrypt, HttpClient resilience
    if "uri.UserInfo" not in src:
        errs.append("CS:TryValidateShortlinkUrl [url-userinfo-spoof] Must reject non-empty uri.UserInfo")
    if "IsUnlisted" not in src:
        errs.append("CS:RunGetPersonBrief [unlisted-phone-leak] Must filter out PhoneNumbers where IsUnlisted == true")
    if re.search(r"return\s+!string\.IsNullOrWhiteSpace\(\s*decrypted\s*\)\s*\?\s*decrypted\.Trim\(\)\s*:\s*stored\.Trim\(\)", src):
        errs.append("CS:ResolveAnthropicApiKey [decrypt-fallback] Must fail closed instead of returning raw ciphertext")
    if "HttpRequestException" not in src or "CancellationToken" not in src:
        errs.append("CS:CallAnthropicAsync [httpclient-resilience] Must pass CancellationToken and catch HttpRequestException/OperationCanceledException")

    # 18. /garden prompt-bloat budget, stable system prompt, single-source typed tool schema enums, no dead DOM tool anywhere
    sys_m = re.search(r"private string BuildSystemPrompt\([\s\S]*?\n        \}", src)
    if not sys_m:
        errs.append("CS:BuildSystemPrompt [extractor-missing] Could not locate BuildSystemPrompt()")
    else:
        if len(sys_m.group(0).encode("utf-8")) > 1750:
            errs.append(f"CS:BuildSystemPrompt [prompt-bloat-budget] System prompt grew to {len(sys_m.group(0).encode('utf-8'))}B (max 1750B); keep mechanical rules in code/schemas")
        if "safeRoute" in sys_m.group(0):
            errs.append("CS:BuildSystemPrompt [prompt-cache-stability] Keep per-route context out of BuildSystemPrompt so Anthropic ephemeral prompt cache hits across navigations")
    if '"inspect_current_page_dom"' in src:
        errs.append("CS [no-dead-dom-tool-anywhere] Remove all references to dead inspect_current_page_dom tool (deterministic PageIndex is auto-attached every turn)")
    tools_m = re.search(r"private JArray BuildAnthropicToolSchemas\([\s\S]*?\n        \}", src)
    if not tools_m:
        errs.append("CS:BuildAnthropicToolSchemas [extractor-missing] Could not locate BuildAnthropicToolSchemas()")
    else:
        t_src = tools_m.group(0)
        if '["enum"]' not in t_src or "_domStepTypeList" not in t_src or "Enum.GetNames( typeof( ConnectionState ) )" not in t_src:
            errs.append("CS:BuildAnthropicToolSchemas [tool-schema-enums] Must enforce single-source typed JSON Schema enum constraints via _domStepTypeList, _windowActionList, _feedbackCategoryList, and Enum.GetNames(typeof(ConnectionState))")

    # 19. Terminal browser nav short-circuit, approval idempotency, persistent telemetry, feedback endpoint
    if "HasTerminalNavigationStep" not in src:
        errs.append("CS:Chat [nav-roundtrip-shortcircuit] Must short-circuit tool loop via HasTerminalNavigationStep when navigate/back is queued")
    if "_approvalExecutions" not in src or "idempotentReplay" not in src:
        errs.append("CS:Approve [approval-idempotency] Must enforce server-side approval-bound idempotency via _approvalExecutions")
    if "PersistHearthInteraction" not in src or "HydrateAuditFromInteractionsIfEmpty" not in src:
        errs.append("CS [persistent-interaction-telemetry] Must persist turns/approvals/feedback to Rock Interaction and hydrate cold-start audit")
    if '"submit_feedback"' not in src or 'api/Hearth/Feedback' not in src:
        errs.append("CS [submit-feedback] Must expose submit_feedback tool and POST api/Hearth/Feedback endpoint")
    if "IsSameNormalizedRoute" not in src:
        errs.append("CS [no-same-page-renav] TryValidateDomPlanSteps & TryDeterministicPersonNavigation must prevent redundant same-page reloads")
    if re.search(r"\.Queryable\(\)[\s\S]{0,220}StringComparison\.", src):
        errs.append("CS [ef6-no-stringcomparison] Never pass StringComparison inside EF6 Queryable() LINQ-to-Entities predicates (throws NotSupportedException at runtime)")
    if "DisplayInNavWhen.Never" not in src or "RunProposeCreatePage" not in src or "RunProposeAddPageBlock" not in src or "RunProposeCreateReport" not in src:
        errs.append("CS [cms-report-tools] Must expose approval-gated RunProposeCreatePage (default DisplayInNavWhen.Never), RunProposeAddPageBlock, and RunProposeCreateReport")
    if re.search(r"\btypeof\s*\(\s*(?:Group|Workflow)\s*\)", src):
        errs.append("CS [ambiguous-rock-model-typeof] Qualify typeof(Rock.Model.Group) and typeof(Rock.Model.Workflow) to avoid Regex.Group / Rock.Workflow namespace collisions")
    if '["type"] = "adaptive"' not in src or '["output_config"]' not in src or '["effort"]' not in src:
        errs.append("CS [adaptive-thinking-api] CallAnthropicAsync must use thinking.type='adaptive' + output_config.effort for Claude 4.6+/5.x models (with legacy fallback)")

    return errs


def check_driver(src: str) -> list[str]:
    errs: list[str] = []

    if re.search(r"\\b\(btn\|lb\|lnk\)", src):
        errs.append("DRIVER [webforms-submit-guard-bypass] Regex \\b(btn|lb|lnk) fails on ASP.NET ctl00_main_btnSave; remove leading \\b")
    if "closest(" not in src or ".type" not in src:
        errs.append("DRIVER [submit-guard-ancestor] isSubmitGuarded must inspect closest interactive button/link and native .type === 'submit'")
    if "async function fillField" not in src or "async function runPlan" not in src:
        errs.append("DRIVER [extractor-missing] Could not locate fillField() / runPlan()")
    else:
        fill_body = src.split("async function fillField")[1].split("async function runPlan")[0]
        if "isSensitiveField(el" not in fill_body:
            errs.append("DRIVER:fillField [sensitive-field-write] fillField must block sensitive inputs via isSensitiveField")
    if "setInterval(" in src:
        errs.append("DRIVER [spotlight-interval-leak] Replace setInterval polling in showSpotlight with scroll/resize/ResizeObserver")
    if "isFencedRoute" not in src or "decodeURIComponent" not in src:
        errs.append("DRIVER [encoded-route-fence] isFencedRoute must iteratively decodeURIComponent and block fenced routes (/giving, /finance, /checkin)")
    if "new URL(" not in src:
        errs.append("DRIVER [navigate-open-redirect] navigate step must validate same-origin URL via new URL(..., location.origin)")
    if "function indexPage(" not in src or "function tryDeterministicCommand(" not in src:
        errs.append("DRIVER [deterministic-page-indexer] Must provide indexPage() and tryDeterministicCommand() zero-LLM fast paths")
    if "SENSITIVE_QUERY_PARAM_RE" not in src or "redactUrlString(" not in src:
        errs.append("DRIVER [rckipid-url-redaction] Must redact sensitive query parameters (rckipid/token/key/secret) across url, route, search, hash, and link hrefs via redactUrlString()")
    if "findNearestSubmitControl" not in src or "isPositiveCommitControl(" not in src or "DESTRUCTIVE_SUBMIT_RE" not in src:
        errs.append("DRIVER [positive-commit-auto-stop] findNearestSubmitControl must only auto-spotlight positive commit buttons (Save/Submit/Send) via isPositiveCommitControl, never Delete/Reset")
    if "const BUTTON_SELECTOR =" not in src or "const INPUT_SELECTOR =" not in src or "const FIND_CANDIDATE_SELECTOR =" not in src:
        errs.append("DRIVER [shared-driver-selectors] Must hoist shared BUTTON_SELECTOR, INPUT_SELECTOR, and FIND_CANDIDATE_SELECTOR at module scope")
    if "isContentEditableControl" not in src or "setContentEditableValue" not in src:
        errs.append("DRIVER [contenteditable-support] Must index, locate, and fill contenteditable/role=textbox editors (e.g., Rock Obsidian Notes)")
    if "getVisualTarget" not in src or "fillAntSelect" not in src or "getCodeEditorKind" not in src or "a.picker-label" not in src:
        errs.append("DRIVER [rock-custom-controls] Must support visually-hidden Rock checkboxes/radios/switches, Chosen/Select2, AntSelect, Pickers, and Ace/Monaco/CodeMirror editors")
    if "ti-trash" not in src:
        errs.append("DRIVER [icon-delete-submit-guard] isSubmitGuarded must block icon-only delete/trash buttons (.ti-trash/.fa-trash)")
    if "window.ace?.edit ? window.ace.edit(el)" in src.split("function setCodeEditorValue")[0]:
        errs.append("DRIVER:readCodeEditorValue [readonly-ace-mutation] Never call window.ace.edit(el) inside read-only readCodeEditorValue scan")
    if "isSameCurrentRoute(" not in src:
        errs.append("DRIVER [no-same-page-renav] runPlan navigate step must skip redundant same-page reloads via isSameCurrentRoute()")
    if '"dots-vertical"' not in src or ".note-view-item" not in src:
        errs.append("DRIVER [overflow-menu-indexing] Must label ti-dots-vertical / .btn-overflow menus with contextual note/row labels (filtering sensitive notes)")
    if "buildTargetQueryVariants(" not in src:
        errs.append("DRIVER [descriptive-target-normalization] findElement must normalize parenthetical/clause LLM target labels via buildTargetQueryVariants()")
    if (
        "function isSpotlightTargetAlive(" not in src
        or "function reconcileActiveOverlays(" not in src
        or "function clearFilledHighlights(" not in src
        or "attributeFilter:" not in src
        or 'reason: "clicked off on page"' not in src
    ):
        errs.append("DRIVER [no-ghost-spotlight] Must track target visibility/collapse via isSpotlightTargetAlive + attributeFilter MutationObserver + reconcileActiveOverlays and clear rings/filled borders on outside clicks")
    if (
        "window.self !== window.top" not in src
        or "function getVisibleModalFrames(" not in src
        or "function getViewportRect(" not in src
        or "notifyModalFrameChanged" not in src
    ):
        errs.append("DRIVER [modal-iframe-cobrowse] Must guard subframes via window.self !== window.top and index/drive same-origin Rock modal iframes via getVisibleModalFrames + getViewportRect + notifyModalFrameChanged")
    if re.search(r"instanceof\s+HTML(?:Input|TextArea|Select)Element", src):
        errs.append("DRIVER [cross-realm-iframe-safe] Never use instanceof HTMLInputElement/HTMLTextAreaElement/HTMLSelectElement (fails inside same-origin modal iframes); use tagName + el.ownerDocument.defaultView")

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

    # 4. Link placeholder slots before bold/italic formatting + no double-escape on rejected links
    if "linkSlots" not in src:
        errs.append("DRAWER:renderInlineMd [md-link-corruption] Must protect <a> links in linkSlots before bold/italic regexes")
    if "out += esc(label);" in src:
        errs.append("DRAWER:extractMarkdownLinks [no-rejected-link-double-escape] Rejected link labels must append raw `label` (step 3 esc() runs once over work)")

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

    # 10. Drawer must check deterministic zero-LLM fast path, gate coBrowse, and exclude fenced history
    if "tryDeterministicCommand" not in src:
        errs.append("DRAWER [zero-llm-fast-path] sendPrompt must check tryDeterministicCommand() before calling /api/Hearth/Chat")
    if "state.flags?.coBrowse !== false" not in src:
        errs.append("DRAWER [cobrowse-flag-gate] Must gate tryDeterministicCommand, DOM indexing, and runPlan on state.flags?.coBrowse !== false")
    if "if (m.isWelcome || m.fenced) continue;" not in src:
        errs.append("DRAWER [fenced-history-exclude] sendPrompt must omit fenced replies and their triggering user prompt from historyPayload")

    if "STATUS_RETRY_DELAYS_MS" not in src or "res.status === 404" not in src:
        errs.append("DRAWER:fetchStatus [status-transient-retry] fetchStatus must retry transient 5xx/timeout warmup blips with backoff while bailing cleanly on 401/403/404")
    if (
        "STORAGE_PENDING_CONTINUE_KEY" not in src
        or "PENDING_CONTINUE_TTL_MS" not in src
        or "MAX_CONTINUE_HOPS" not in src
        or "sessionStorage.removeItem(STORAGE_PENDING_CONTINUE_KEY)" not in src
    ):
        errs.append("DRAWER [cross-page-continuation] Must persist pending cross-page tasks with TTL, max hop cap, fenced-route check, and immediate consume-once removal")
    if "syncHearthPresence(" not in src or "prefersReducedMotion" not in src or "hearth-badge-still.webp" not in src:
        errs.append("DRAWER [living-sprites-reduced-motion] Must drive living Hearth sprites via syncHearthPresence() with prefersReducedMotion static fallback")
    if ':host([data-theme="dark"])' not in src or "detectRockDarkTheme(" not in src:
        errs.append("DRAWER [dark-mode-theme-sync] Must adapt Hearth Shadow DOM to Rock's Light/Dark theme via :host([data-theme='dark']) and detectRockDarkTheme()")
    if "act.dismissedSubmit" not in src:
        errs.append("DRAWER [dismissed-submit-state-sync] hearth:user-action listener must handle act.dismissedSubmit to clear shield mood and sync drawer state when user clicks off or closes a highlighted control")
    if "window.self !== window.top" not in src:
        errs.append("DRAWER [no-duplicate-iframe-drawer] Must bail out when window.self !== window.top so Rock modal iframes never spawn a duplicate Hearth chat")
    if "approvalConfirmed: true" not in src or "[Staff clicked Approve & Apply; server confirmed]" not in src:
        errs.append("DRAWER [approval-confirm-turn-role] Must tag approved commit messages with approvalConfirmed and send them as user role in historyPayload so the LLM never mistakes a server-confirmed write for its own unapproved draft")
    for idx, line in enumerate(src.splitlines(), 1):
        stripped = line.strip()
        if "—" in stripped and not stripped.startswith("//"):
            errs.append(f"DRAWER:L{idx} [no-em-dash-ui] Em-dash found in Hearth UI code/copy; use commas, periods, or parentheses instead")

    return errs


def check_sprite_assets() -> list[str]:
    errs: list[str] = []
    assets_dir = DRAWER_PATH.parent / "assets"
    required = [
        "hearth-badge-idle.webp",
        "hearth-badge-active.webp",
        "hearth-badge-still.webp",
        "hearth-hero-idle.webp",
        "hearth-shield.webp",
    ]
    for name in required:
        p = assets_dir / name
        if not p.exists() or p.stat().st_size < 1000:
            errs.append(f"ASSETS [missing-sprite] Required Hearth sprite asset missing or empty: {p}")
    return errs


def check_loader(src: str) -> list[str]:
    errs: list[str] = []
    if "Rock Admins are always included" in src:
        errs.append("LOADER [doc-drift] Comment claims Rock Admins are always included, contradicting default AllowAdmins=false")
    return errs


def run_negative_self_tests() -> list[str]:
    """Prove every class-level static guard (Rounds 1 & 2) catches its target bad pattern."""
    failures: list[str] = []
    cases = [
        # Round 1 guards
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
        # Round 2 guards (including fail-closed extractors!)
        ("extractor-missing", check_cs, "public class HearthController { /* renamed methods */ }"),
        ("no-sensitive-history-brick", check_cs, "if (request.History.Any(h => IsSensitiveText(h.Text))) return Ok();"),
        ("strict-lava-strip", check_cs, 'private static string SanitizeHtml(string h){ _dangerousBlockTagsRegex.Replace(h,""); WebUtility.HtmlDecode(h); }\n        private void X(){}'),
        ("encoded-route-fence", check_cs, 'private static bool IsFencedRoute(string r){ return r.Contains("/giving"); }\n        private void X(){}'),
        ("no-dom-truncation-cliff", check_cs, 'var x = TruncateDomSnapshot(dom);'),
        ("approval-state-enum", check_cs, 'public volatile bool InProgress; public volatile bool Completed;'),
        ("indexed-interaction-hydration", check_cs, 'private static void HydrateAuditFromInteractionsIfEmpty(RockContext c){ var x = i.InteractionComponent.InteractionChannel.Guid == _hearthChannelGuid; }\n        private void X(){}'),
        ("sql-side-html-groupby", check_cs, 'var y = q.ToList().GroupBy(h => h.BlockId);'),
        ("no-dead-dom-tool-anywhere", check_cs, 'case "inspect_current_page_dom": break;'),
        ("positive-commit-auto-stop", check_driver, "function findNearestSubmitControl(){ return null; }"),
        ("shared-driver-selectors", check_driver, "function indexPage(){}"),
        ("rckipid-url-redaction", check_driver, "function extractRockContext(){ return { url: location.href }; }"),
        ("encoded-route-fence", check_driver, "function isFencedRoute(r){ return r.includes('/giving'); }"),
        ("cobrowse-flag-gate", check_drawer, "async function sendPrompt(){ runPlan(x); }"),
        ("fenced-history-exclude", check_drawer, "const historyPayload = state.messages.filter(m => !m.isWelcome);"),
        ("no-rejected-link-double-escape", check_drawer, "if (ok) {} else { out += esc(label); }"),
        ("rckipid-double-equals", check_cs, 'return _sensitiveQueryParamRegex.Replace( raw, "$1=[REDACTED]" );'),
        ("token-burn-before-authz", check_cs, "public IHttpActionResult Approve() { if (priorExec.PersonId != person.Id) return; _approvals.TryRemove(t, out _); }\n        #region"),
        ("no-same-page-renav", check_cs, "public class HearthController { private static bool TryValidateDomPlanSteps(JArray r) { return true; } }"),
        ("no-same-page-renav", check_driver, "async function runPlan(plan) { location.href = step.route; }"),
        ("overflow-menu-indexing", check_driver, "function elementLabel(el) { return el.textContent; }"),
        ("descriptive-target-normalization", check_driver, "function findElement(q) { return document.querySelector(q); }"),
        ("cross-page-continuation", check_drawer, "async function sendPrompt(t) { runPlan(x); }"),
        ("living-sprites-reduced-motion", check_drawer, "function render() { flame.classList.toggle('busy', state.busy); }"),
        ("dark-mode-theme-sync", check_drawer, ":host { color-scheme: light; }"),
        ("no-em-dash-ui", check_drawer, 'const msg = "Canceled — nothing written.";'),
        ("no-ghost-spotlight", check_driver, "function showSpotlight(el) { if (!document.body.contains(el)) clearSpotlight(); }"),
        ("dismissed-submit-state-sync", check_drawer, "window.addEventListener('hearth:user-action', (e) => { if (!e.detail?.confirmedSubmit) return; });"),
        ("ef6-no-stringcomparison", check_cs, "btService.Queryable().FirstOrDefault(x => x.Name.Equals(n, StringComparison.OrdinalIgnoreCase));"),
        ("cms-report-tools", check_cs, "public class HearthController {}"),
        ("ambiguous-rock-model-typeof", check_cs, "var t = typeof( Group );"),
        ("adaptive-thinking-api", check_cs, 'payload["thinking"] = new JObject { ["type"] = "enabled", ["budget_tokens"] = 1024 };'),
        ("modal-iframe-cobrowse", check_driver, "function indexPage() { return document.querySelectorAll('button'); }"),
        ("cross-realm-iframe-safe", check_driver, "if (el instanceof HTMLInputElement) proto = HTMLInputElement.prototype;"),
        ("no-duplicate-iframe-drawer", check_drawer, "(() => { if (document.getElementById('hearth-root')) return; })();"),
        ("approval-confirm-turn-role", check_drawer, "state.messages.push({ role: 'hearth', text: res.data.message });"),
    ]
    for expected_tag, fn, bad_src in cases:
        try:
            got = fn(bad_src)
        except Exception:
            got = []
        if not any(expected_tag in e for e in got):
            failures.append(f"SELF-TEST FAILED: guard '{expected_tag}' did not catch bad snippet")
    return failures, len(cases)


def main() -> int:
    if "--self-test" in sys.argv:
        sf, total = run_negative_self_tests()
        if sf:
            print("\n".join(sf))
            return 1
        print(f"HEARTH STATIC GUARD NEGATIVE SELF-TESTS PASSED ({total}/{total} bad patterns caught).")
        return 0

    errors: list[str] = []
    errors.extend(check_cs(CS_PATH.read_text(encoding="utf-8")))
    errors.extend(check_driver(DRIVER_PATH.read_text(encoding="utf-8")))
    errors.extend(check_drawer(DRAWER_PATH.read_text(encoding="utf-8")))
    errors.extend(check_loader(LOADER_PATH.read_text(encoding="utf-8")))
    errors.extend(check_sprite_assets())
    sf, total = run_negative_self_tests()
    errors.extend(sf)

    if errors:
        print(f"HEARTH STATIC GUARDS FAILED ({len(errors)} violation(s)):")
        for e in errors:
            print(f"  - {e}")
        return 1

    print(f"HEARTH STATIC GUARDS PASSED (0 violations across CS, driver, drawer, loader + {total}/{total} negative self-tests).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
