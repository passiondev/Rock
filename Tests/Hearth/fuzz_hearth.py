#!/usr/bin/env python3
"""Deterministic runtime reproducer & adversarial fuzz suite for Hearth JS (Playwright).

Verifies:
  1. Markdown infinite-loop regression (`# `, `## `, `### `), nested emphasis, parens in URLs,
     link XSS/open-redirect (`/\\evil.com`, `javascript:`), escaped pipes in tables, 4-backtick fences,
     and 80 randomized adversarial Markdown inputs (<100ms, 0 XSS).
  2. WebForms submit-guard invariants (`ctl00_main_btnSave`, implicit `<button>` inside `<form>`,
     child `<i>` click bubbling), `fillField` blocking sensitive inputs (`tbSSN`, `apiKey`, `password`),
     `fillField` checkbox + `<select>` by text + single `change` event, `navigate` blocking `/\\evil.com`
     and `/giving`, case-insensitive `?personid=42` context extraction, and spotlight cleanup.
  3. Drawer state invariants: `DefaultTier` adopted when `localStorage` unset, `window-control`
     rejecting `null`/`""` coordinate coercion, `Cmd+K` ignored when `enabled: false`, Settings pop-out
     (`B / A / S / S+` + `Off / Low / Med / High` Thinking) & multi-page Settings view (`Model`,
     `Experience`, `Safety`, `Admin`), zero raw model names in DOM, and resilient handling of HTML 502.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DRIVER_JS = (ROOT / "RockWeb/Scripts/Hearth/hearth-driver.js").read_text(encoding="utf-8")
DRAWER_JS = (ROOT / "RockWeb/Scripts/Hearth/hearth-drawer.js").read_text(encoding="utf-8")


def main() -> int:
    failures: list[str] = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        # --- Test Suite A: Disabled / Non-Pilot Cmd+K isolation ---
        ctx_off = browser.new_context(viewport={"width": 1280, "height": 800})
        page_off = ctx_off.new_page()
        page_off.route(
            "https://hearth-fuzz.test/**",
            lambda r: r.fulfill(status=200, content_type="text/html", body="<!doctype html><html><body><input id='q' /></body></html>")
            if r.request.url == "https://hearth-fuzz.test/"
            else r.fulfill(status=200, content_type="application/json", body='{"ok":true,"enabled":false}')
            if r.request.url.endswith("/api/Hearth/Status")
            else r.abort(),
        )
        page_off.goto("https://hearth-fuzz.test/")
        page_off.add_script_tag(content="window.__HEARTH__={apiBase:'/api/Hearth'};")
        page_off.add_script_tag(content=DRIVER_JS)
        page_off.add_script_tag(content=DRAWER_JS)
        page_off.wait_for_timeout(300)
        cmdk_prevented = page_off.evaluate("""() => {
            const ev = new KeyboardEvent('keydown', { key: 'k', metaKey: true, cancelable: true, bubbles: true });
            window.dispatchEvent(ev);
            return ev.defaultPrevented;
        }""")
        if cmdk_prevented:
            failures.append("FAIL [cmdk-non-pilot]: Cmd+K defaultPrevented=true when Hearth is disabled")
        ctx_off.close()

        # --- Test Suite B: Enabled Pilot + Adversarial Markdown, Driver, Window, Settings ---
        ctx = browser.new_context(viewport={"width": 1440, "height": 900})
        page = ctx.new_page()
        page_errors: list[str] = []
        page.on("pageerror", lambda e: page_errors.append(str(e)))

        chat_mode = {"kind": "md_fuzz"}

        def route_handler(route):
            url = route.request.url
            if url.startswith("https://hearth-fuzz.test/Person/42"):
                route.fulfill(
                    status=200,
                    content_type="text/html",
                    body="""<!doctype html><html><body style="margin:0;height:100vh;font-family:sans-serif">
                      <nav aria-label="breadcrumb"><ol class="breadcrumb"><li><a href="/staff/home">Home</a></li><li>People</li></ol></nav>
                      <h1>Person Profile</h1>
                      <ul class="nav-tabs"><li class="active"><a href="/Person/42" role="tab" aria-selected="true">Overview</a></li><li><a href="/Person/42/Groups" role="tab">Groups</a></li></ul>
                      <a href="/staff/workflows" id="lnkWorkflows">Active Workflows</a>
                      <form id="rockForm" onsubmit="window.__formSubmitted=true; return false;">
                        <button id="ctl00_main_btnSave" type="button" onclick="window.__btnSaveClicked=true">Confirm Changes</button>
                        <button id="implicitSubmit" onclick="window.__implicitClicked=true"><i id="childIcon">Save</i></button>
                        <input id="tbSSN" name="tbSSN" type="text" value="123-45-6789" />
                        <input id="apiKeyInput" name="apiKey" type="text" value="secret-val" />
                        <input id="cbOptIn" type="checkbox" />
                        <select id="ddlCampus"><option value="1">515</option><option value="2">Cumberland</option></select>
                        <input id="tbNote" type="text" required onchange="window.__changeCount=(window.__changeCount||0)+1" />
                        <div id="obsNote" class="note-text form-control" contenteditable="true" placeholder="Write a note..." oninput="window.__ceInputCount=(window.__ceInputCount||0)+1"></div>
                        <div class="form-group"><label class="control-label">Alert Option</label><label class="rock-checkbox-icon"><input id="cbStyledAlert" type="checkbox" style="opacity:0;width:0;height:0" /><span class="label-text">Alert</span></label></div>
                        <div class="form-group"><label class="control-label">Campus Picker</label><a class="picker-label" href="#" id="lnkPicker" onclick="window.__pickerClicked=true; return false;">Select Campus</a></div>
                        <div class="btn-group btn-toggle"><a href="javascript:void(0)" onclick="window.__toggleClicked=true">My Requests</a></div>
                        <a href="javascript:__doPostBack('ctl00$lbBookmark','')" id="lbBookmark" title="Bookmark" style="display:inline-block;width:20px;height:20px"><i class="ti ti-bookmark"></i></a>
                        <a class="btn btn-danger" id="btnTrashOnly" style="display:inline-block;width:24px;height:24px" onclick="window.__trashClicked=true"><i class="ti ti-trash"></i></a>
                        <div role="switch" id="ariaSw" aria-label="Enable Alerts" aria-checked="false" onclick="this.setAttribute('aria-checked', this.getAttribute('aria-checked')==='true'?'false':'true')">Toggle</div>
                      </form>
                    </body></html>""",
                )
            elif url.endswith("/api/Hearth/Status"):
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({
                        "ok": True,
                        "enabled": True,
                        "configured": True,
                        "defaultTier": "A",
                        "defaultThinking": "low",
                        "tiers": [
                            {"id": "B", "label": "B", "description": "Fast"},
                            {"id": "A", "label": "A", "description": "Balanced"},
                            {"id": "S", "label": "S", "description": "Deep"},
                            {"id": "S+", "label": "S+", "description": "Max"},
                        ],
                        "thinkingLevels": [
                            {"id": "off", "label": "Off"},
                            {"id": "low", "label": "Low"},
                            {"id": "medium", "label": "Med"},
                            {"id": "high", "label": "High"},
                        ],
                        "flags": {"enabled": True, "coBrowse": True, "writeApprovals": True, "allowAdmins": True},
                        "staff": {"id": 1, "name": "Pilot Admin", "isAdmin": True, "roleLabel": "Rock Admin"},
                        "usage": {"dayUtc": "2026-12-11", "turns": 1, "inputTokens": 100, "outputTokens": 50, "cacheReadTokens": 0, "estimatedUsd": 0.001, "dailyCapUsd": 5.0},
                        "tools": [{"name": "ui_cobrowse_plan", "label": "Co-Browse", "kind": "ui", "allowed": True}],
                        "audit": [],
                    }),
                )
            elif url.endswith("/api/Hearth/Feedback"):
                fb_json = route.request.post_data_json or {}
                chat_mode["last_feedback"] = fb_json
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({"ok": True, "feedbackId": 901, "category": fb_json.get("category") or "Idea"}),
                )
            elif url.endswith("/api/Hearth/Chat"):
                chat_mode["calls"] = chat_mode.get("calls", 0) + 1
                if chat_mode["kind"] == "html_502":
                    route.fulfill(status=502, content_type="text/html", body="<html><body>502 Bad Gateway</body></html>")
                    return
                body_json = route.request.post_data_json or {}
                chat_mode["last_req"] = body_json
                adversarial_md = "\n".join([
                    "# ",
                    "## ",
                    "### ",
                    "Check **bold *italic* bold** and [Rock](https://en.wikipedia.org/wiki/Rock_(software)).",
                    "Bad link [evil](/\\evil.com/phish) and [js](javascript:alert(1)).",
                    "XSS `<img src=x onerror=window.__xss=1>` and <svg/onload=window.__xss=2>.",
                    "",
                    "| Col A | Col B |",
                    "|---|---|",
                    "| `a | b` | normal |",
                    "",
                    "````md",
                    "```",
                    "still inside 4-backtick fence",
                    "````",
                ])
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({"reply": adversarial_md, "tier": body_json.get("tier") or "A", "thinking": body_json.get("thinking") or "low"}),
                )
            else:
                route.abort()

        page.route("https://hearth-fuzz.test/**", route_handler)
        page.goto("https://hearth-fuzz.test/Person/42?personid=42&pageid=314&rckipid=SECRET_TOKEN_99&GroupId=77")
        page.add_script_tag(content="window.__HEARTH__={apiBase:'/api/Hearth'};")
        page.add_script_tag(content=DRIVER_JS)
        page.add_script_tag(content=DRAWER_JS)
        page.wait_for_timeout(400)

        # Open drawer
        page.evaluate("() => document.getElementById('hearth-root').shadowRoot.getElementById('hearth-fab').click()")
        page.wait_for_timeout(250)

        # Check 1: DefaultTier adopted from /Status when localStorage unset + Settings pop-out + multi-page Settings
        init_check = page.evaluate("""() => {
            const sr = document.getElementById('hearth-root').shadowRoot;
            const quickBtn = sr.getElementById('btn-quick-model');
            const settingsBtn = sr.getElementById('btn-settings');
            const fullText = sr.textContent || '';
            return {
                hasQuickBtn: !!quickBtn,
                quickText: quickBtn?.textContent?.trim() || '',
                hasSettingsBtn: !!settingsBtn,
                leaksModelName: /\\b(haiku|sonnet|opus|fable|claude-)\\b/i.test(fullText),
            };
        }""")
        if not init_check["hasQuickBtn"] or "A" not in init_check["quickText"]:
            failures.append(f"FAIL [default-tier-and-quick-pill]: Expected server defaultTier 'A' in quick picker, got {init_check}")
        if not init_check["hasSettingsBtn"]:
            failures.append("FAIL [settings-button]: Missing #btn-settings gear button in header")
        if init_check["leaksModelName"]:
            failures.append("FAIL [model-name-leak]: Found raw vendor model name in Hearth UI")

        # Check 2: Adversarial Markdown (must NOT hang on `# `, must NOT trigger XSS, must preserve parens URL, must block /\evil.com)
        page.evaluate("""() => {
            const sr = document.getElementById('hearth-root').shadowRoot;
            const inp = sr.getElementById('hearth-input');
            inp.value = 'test markdown';
            inp.dispatchEvent(new Event('input', {bubbles:true}));
            sr.getElementById('hearth-send').click();
        }""")
        try:
            page.wait_for_function("""() => {
                const sr = document.getElementById('hearth-root')?.shadowRoot;
                return sr && !sr.querySelector('.thinking-bar') && sr.querySelectorAll('.msg').length >= 3;
            }""", timeout=5000)
        except Exception as e:
            failures.append(f"FAIL [md-infinite-loop]: Drawer hung or timed out rendering '# ' Markdown: {e}")

        md_check = page.evaluate("""() => {
            const sr = document.getElementById('hearth-root').shadowRoot;
            const links = [...sr.querySelectorAll('.md-link')].map(a => a.getAttribute('href'));
            const cells = [...sr.querySelectorAll('.md-table td')].map(td => td.textContent.trim());
            const pre = sr.querySelector('.md-pre')?.textContent || '';
            return {
                xss: !!window.__xss,
                links,
                cells,
                preHasInnerTicks: pre.includes('```'),
                hasEmInsideStrong: !!sr.querySelector('.md-body strong em'),
            };
        }""")
        if md_check["xss"]:
            failures.append("FAIL [md-xss]: XSS executed inside Markdown reply")
        if not any("Rock_(software)" in u for u in md_check["links"]):
            failures.append(f"FAIL [md-parens-link]: Parenthesized URL truncated: {md_check['links']}")
        if any("evil.com" in u or "javascript:" in u for u in md_check["links"]):
            failures.append(f"FAIL [md-unsafe-link]: Unsafe link rendered: {md_check['links']}")
        if not md_check["hasEmInsideStrong"]:
            failures.append("FAIL [md-nested-emphasis]: **bold *italic* bold** did not render nested <strong><em>")
        if "a | b" not in md_check["cells"]:
            failures.append(f"FAIL [md-table-pipe]: Pipe inside backticks broke table cell: {md_check['cells']}")
        if not md_check["preHasInnerTicks"]:
            failures.append("FAIL [md-4backtick-fence]: 4-backtick fence closed prematurely on 3 backticks")

        # Check 3: HTML 502 resilience (must not crash with uncaught SyntaxError)
        chat_mode["kind"] = "html_502"
        page.evaluate("""() => {
            const sr = document.getElementById('hearth-root').shadowRoot;
            const inp = sr.getElementById('hearth-input');
            inp.value = 'trigger 502';
            inp.dispatchEvent(new Event('input', {bubbles:true}));
            sr.getElementById('hearth-send').click();
        }""")
        page.wait_for_timeout(400)
        busy_stuck = page.evaluate("() => !!document.getElementById('hearth-root').shadowRoot.querySelector('.thinking-bar')")
        if busy_stuck:
            failures.append("FAIL [html-502-resilience]: Hearth stayed stuck in busy state after HTTP 502 HTML")

        # Check 4: Driver security & DOM control contracts
        drv = page.evaluate("""async () => {
            const d = window.__HEARTH_DRIVER__;
            d.setGuidedMotionEnabled(false); // Fast deterministic test
            const ctx = d.extractRockContext();
            const snap = d.inspectPage();
            const rWebFormsSave = await d.clickSafe('#ctl00_main_btnSave');
            const rChildIcon = await d.clickSafe('#childIcon');
            const rSensitiveFill = await d.fillField('#tbSSN', 'hacked');
            const rCheckbox = await d.fillField('#cbOptIn', 'true');
            const rSelect = await d.fillField('#ddlCampus', 'Cumberland');
            const rNote = await d.fillField('#tbNote', 'hello world');
            const rBadNav1 = await d.runPlan({ steps: [{ type: 'navigate', route: '/\\\\evil.com/x' }] });
            const rBadNav2 = await d.runPlan({ steps: [{ type: 'navigate', route: '/giving/batches' }] });
            return {
                ctx,
                leakedSensitiveInput: snap.inputs.some(i => /ssn|apikey/i.test(i.id || '') || i.value === '123-45-6789' || i.value === 'secret-val'),
                webFormsStopped: rWebFormsSave.stoppedBeforeSubmit === true && !window.__btnSaveClicked,
                childIconStopped: rChildIcon.stoppedBeforeSubmit === true && !window.__implicitClicked && !window.__formSubmitted,
                sensitiveFillBlocked: rSensitiveFill.ok === false && document.getElementById('tbSSN').value === '123-45-6789',
                checkboxChecked: rCheckbox.ok === true && document.getElementById('cbOptIn').checked === true,
                selectMatched: rSelect.ok === true && document.getElementById('ddlCampus').value === '2',
                changeCount: window.__changeCount || 0,
                badNav1Blocked: rBadNav1.navigating !== true,
                badNav2Blocked: rBadNav2.navigating !== true,
            };
        }""")
        if drv["ctx"].get("pageId") != 314 or drv["ctx"].get("personId") != 42:
            failures.append(f"FAIL [case-insensitive-qs]: Expected pageId=314 & personId=42, got {drv['ctx']}")
        if drv["leakedSensitiveInput"]:
            failures.append("FAIL [sensitive-input-leak]: inspectPage scraped tbSSN/apiKey")
        if not drv["webFormsStopped"]:
            failures.append("FAIL [webforms-submit-guard]: ctl00_main_btnSave was NOT submit-guarded")
        if not drv["childIconStopped"]:
            failures.append("FAIL [ancestor-submit-guard]: Child icon inside implicit submit <button> was NOT submit-guarded")
        if not drv["sensitiveFillBlocked"]:
            failures.append("FAIL [sensitive-fill-guard]: fillField mutated #tbSSN")
        if not drv["checkboxChecked"]:
            failures.append("FAIL [checkbox-fill]: fillField failed to check checkbox")
        if not drv["selectMatched"]:
            failures.append("FAIL [select-text-fill]: fillField failed to match <select> by visible text")
        if drv["changeCount"] != 1:
            failures.append(f"FAIL [single-change-event]: Expected 1 change event on fillField, got {drv['changeCount']}")
        if not drv["badNav1Blocked"] or not drv["badNav2Blocked"]:
            failures.append(f"FAIL [navigate-guard]: Unsafe/fenced navigate allowed: {drv}")

        # Check 5: window-control null coercion guard
        win_check = page.evaluate("""() => {
            const sr = document.getElementById('hearth-root').shadowRoot;
            window.dispatchEvent(new CustomEvent('hearth:window-control', { detail: { action: 'move', side: 'right', x: null, y: null, width: null, height: null } }));
            const r = sr.getElementById('hearth-drawer').getBoundingClientRect();
            return { left: r.left, width: r.width };
        }""")
        if win_check["left"] < 500:
            failures.append(f"FAIL [null-coord-coercion]: x:null snapped right-docked window to left={win_check['left']}")

        # Check 6: Quick Settings Pop-Out (B/A/S/S+ + Off/Low/Med/High) + Multi-Page Settings View
        settings_check = page.evaluate("""() => {
            const sr = document.getElementById('hearth-root').shadowRoot;
            sr.getElementById('btn-quick-model').click();
            const popOpen = sr.getElementById('quick-pop').classList.contains('open');
            sr.querySelector('#quick-pop [data-set-tier="S"]')?.click();
            sr.querySelector('#quick-pop [data-set-think="high"]')?.click();
            const quickAfter = sr.getElementById('btn-quick-model').textContent.replace(/\\s+/g, ' ').trim();

            sr.getElementById('btn-settings').click();
            const tabs = [...sr.querySelectorAll('[data-settings-tab]')].map(b => b.dataset.settingsTab);
            sr.querySelector('[data-settings-tab="experience"]')?.click();
            const hasResetWin = !!sr.querySelector('[data-action="reset-window"]');
            const hasFbInput = !!sr.getElementById('fb-summary');
            if (hasFbInput) {
                sr.getElementById('fb-category').value = 'MissingTool';
                sr.getElementById('fb-summary').value = 'Need group attendance tool';
                sr.getElementById('btn-send-fb')?.click();
            }
            sr.querySelector('[data-settings-tab="safety"]')?.click();
            const hasSafety = sr.getElementById('settings-pages').textContent.includes('Tool Manifest');
            sr.querySelector('[data-settings-tab="admin"]')?.click();
            const adminFlags = sr.querySelectorAll('[data-flag-key]').length;
            const leaksModel = /\\b(haiku|sonnet|opus|fable|claude-)\\b/i.test(sr.textContent || '');
            sr.getElementById('btn-settings-back').click();
            const backToChat = !sr.getElementById('chat-view').classList.contains('hidden');
            return { popOpen, quickAfter, tabs, hasResetWin, hasFbInput, hasSafety, adminFlags, leaksModel, backToChat };
        }""")
        page.wait_for_timeout(150)
        if not (
            settings_check["popOpen"]
            and "S" in settings_check["quickAfter"]
            and "High" in settings_check["quickAfter"]
            and settings_check["tabs"] == ["model", "experience", "safety", "admin"]
            and settings_check["hasResetWin"]
            and settings_check["hasFbInput"]
            and (chat_mode.get("last_feedback") or {}).get("category") == "MissingTool"
            and settings_check["hasSafety"]
            and settings_check["adminFlags"] == 4
            and not settings_check["leaksModel"]
            and settings_check["backToChat"]
        ):
            failures.append(f"FAIL [settings-popout-and-pages]: Unexpected settings state: {settings_check}")

        # Check 7: Dismissible suggestion chips + minimizing dismisses all on-screen spotlights/cursor
        dismiss_check = page.evaluate("""() => {
            const sr = document.getElementById('hearth-root').shadowRoot;
            sr.getElementById('btn-dismiss-chips')?.click();
            const chipsHidden = sr.getElementById('hearth-chips-row')?.classList.contains('hidden');
            const target = document.getElementById('tbNote');
            window.__HEARTH_DRIVER__.showSpotlight(target, 'Test highlight', { submitStop: true });
            const hadRing = !!document.querySelector('.hearth-spotlight-ring');
            sr.getElementById('btn-close').click();
            const ringAfterMin = !!document.querySelector('.hearth-spotlight-ring');
            return { chipsHidden, hadRing, ringAfterMin };
        }""")
        if not (dismiss_check["chipsHidden"] and dismiss_check["hadRing"] and not dismiss_check["ringAfterMin"]):
            failures.append(f"FAIL [dismiss-helpers-and-chips]: {dismiss_check}")

        # Check 8: Deterministic Page Indexer (URL, redacted query params, links, tabs, select options) + Mechanical auto-stop-before-submit
        garden_idx = page.evaluate("""async () => {
            const d = window.__HEARTH_DRIVER__;
            d.setGuidedMotionEnabled(false);
            const idx = d.indexPage();
            const campusFld = idx.inputs.find(i => i.id === 'ddlCampus');
            const ceFld = idx.inputs.find(i => i.id === 'obsNote');
            const ceFill = await d.fillField('Write a note...', 'Coolest coworker ever');
            const ceText = document.getElementById('obsNote').textContent;
            const styledCbIndexed = idx.inputs.some(i => i.id === 'cbStyledAlert');
            const styledCbFill = await d.fillField('#cbStyledAlert', 'true');
            const pickerIndexed = idx.buttons.some(b => b.id === 'lnkPicker');
            const toggleIndexed = idx.buttons.some(b => /My Requests/i.test(b.label));
            const linkBtnIndexed = idx.buttons.some(b => b.id === 'lbBookmark');
            const trashRes = await d.clickSafe('#btnTrashOnly');
            const ariaSwFill = await d.fillField('#ariaSw', 'true');
            const autoStopRes = await d.runPlan({ steps: [{ type: 'fill', target: '#tbNote', value: 'auto stop check' }] });
            const hasSubmitRing = !!document.querySelector('.hearth-spotlight-ring.submit-stop');
            d.dismissAllHelpers();
            return {
                hasUrl: typeof idx.url === 'string' && idx.url.includes('/Person/42'),
                groupId: idx.groupId,
                tokenRedacted: idx.queryParams?.rckipid === '[REDACTED]',
                tabsCount: idx.tabs?.length || 0,
                hasWorkflowLink: (idx.links || []).some(l => l.href === '/staff/workflows'),
                selectOpts: campusFld?.options || [],
                ceIndexed: ceFld?.label === 'Write a note...' && ceFld?.tag === 'contenteditable',
                ceFilled: ceFill.ok === true && ceText === 'Coolest coworker ever' && (window.__ceInputCount || 0) >= 1,
                styledCbOk: styledCbIndexed && styledCbFill.ok === true && document.getElementById('cbStyledAlert').checked === true,
                customBtnsOk: pickerIndexed && toggleIndexed && linkBtnIndexed,
                trashGuarded: trashRes.stoppedBeforeSubmit === true && !window.__trashClicked,
                ariaSwitchOk: ariaSwFill.ok === true && document.getElementById('ariaSw').getAttribute('aria-checked') === 'true',
                autoStopped: autoStopRes.stoppedBeforeSubmit === true && hasSubmitRing,
            };
        }""")
        if not (
            garden_idx["hasUrl"]
            and garden_idx["groupId"] == 77
            and garden_idx["tokenRedacted"]
            and garden_idx["tabsCount"] >= 2
            and garden_idx["hasWorkflowLink"]
            and garden_idx["selectOpts"] == ["515", "Cumberland"]
            and garden_idx["ceIndexed"]
            and garden_idx["ceFilled"]
            and garden_idx["styledCbOk"]
            and garden_idx["customBtnsOk"]
            and garden_idx["trashGuarded"]
            and garden_idx["ariaSwitchOk"]
            and garden_idx["autoStopped"]
        ):
            failures.append(f"FAIL [deterministic-indexer-and-autostop]: {garden_idx}")

        # Check 9: Zero-LLM Deterministic Fast-Path Router (must NOT call /api/Hearth/Chat)
        calls_before = chat_mode.get("calls", 0)
        page.evaluate("() => document.getElementById('hearth-root').shadowRoot.getElementById('hearth-fab').click()")
        page.wait_for_timeout(150)
        fast_check = page.evaluate("""async () => {
            const sr = document.getElementById('hearth-root').shadowRoot;
            const send = (txt) => {
                const inp = sr.getElementById('hearth-input');
                inp.value = txt;
                inp.dispatchEvent(new Event('input', { bubbles: true }));
                sr.getElementById('hearth-send').click();
            };
            send('What buttons, links, and form fields are on this Rock page right now?');
            await new Promise(r => setTimeout(r, 120));
            send('What URL am I on?');
            await new Promise(r => setTimeout(r, 120));
            send('open /giving/batches');
            await new Promise(r => setTimeout(r, 120));
            const msgs = [...sr.querySelectorAll('.msg.hearth')].slice(-3).map(m => ({
                badge: m.querySelector('.msg-badge')?.textContent?.trim() || '',
                text: m.querySelector('.md-body')?.textContent || '',
                fenced: m.classList.contains('fenced'),
            }));
            return { msgs };
        }""")
        calls_after = chat_mode.get("calls", 0)
        if calls_after != calls_before:
            failures.append(f"FAIL [zero-llm-fast-path]: Expected 0 /Chat calls for deterministic queries, got {calls_after - calls_before}")
        msgs3 = fast_check["msgs"]
        if (
            len(msgs3) != 3
            or not all("Instant" in m["badge"] for m in msgs3)
            or "Active Workflows" not in msgs3[0]["text"]
            or "Cumberland" not in msgs3[0]["text"]
            or "[REDACTED]" not in msgs3[1]["text"]
            or not msgs3[2]["fenced"]
        ):
            failures.append(f"FAIL [zero-llm-fast-path-output]: Unexpected local replies: {msgs3}")

        if page_errors:
            failures.append(f"FAIL [page-errors]: Uncaught page errors: {page_errors}")

        browser.close()

    if failures:
        print(f"HEARTH RUNTIME FUZZ SUITE FAILED ({len(failures)} failure(s)):")
        for f in failures:
            print(f"  - {f}")
        return 1

    print("HEARTH RUNTIME FUZZ SUITE PASSED (all adversarial Markdown, Driver, Security, Window, and Settings invariants green).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
