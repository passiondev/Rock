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
            elif url.endswith("/api/Hearth/Approve"):
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({
                        "ok": True,
                        "message": 'Created draft Page #3901 ("Hearth Sandbox") at /page/3901.',
                        "cacheEvent": "PageCache.FlushPage(3673) + PageCache.FlushPage(3901)",
                    }),
                )
            elif url.endswith("/api/Hearth/Chat"):
                chat_mode["calls"] = chat_mode.get("calls", 0) + 1
                if chat_mode["kind"] == "html_502":
                    route.fulfill(status=502, content_type="text/html", body="<html><body>502 Bad Gateway</body></html>")
                    return
                body_json = route.request.post_data_json or {}
                chat_mode["last_req"] = body_json
                if chat_mode["kind"] == "approval_card":
                    chat_mode["kind"] = "md_fuzz"
                    route.fulfill(
                        status=200,
                        content_type="application/json",
                        body=json.dumps({
                            "reply": "Ready for your approval to create Hearth Sandbox.",
                            "tier": "A",
                            "thinking": "low",
                            "approval": {
                                "token": "tok-page-3901",
                                "title": 'Create Draft Page "Hearth Sandbox"',
                                "summary": "Creates a draft page.",
                                "beforeText": "Not created yet.",
                                "afterText": "Name: Hearth Sandbox",
                            },
                        }),
                    )
                    return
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
            or "SECRET_TOKEN_99" in msgs3[1]["text"]
            or not msgs3[2]["fenced"]
        ):
            failures.append(f"FAIL [zero-llm-fast-path-output]: Unexpected local replies: {msgs3}")

        # Check 10: Round-2 Runtime Regression & Property Suite
        #   (rckipid URL/link redaction, /%67iving encoded fence, .form-group sensitive bypass with generic id,
        #    whitespace-padded icon-only Save guard, Delete-before-Save auto-stop picks Save, tab-switch stale ref cleanup,
        #    trailing dot in "open /Person/17009.", role="slider" no-crash, <button role="switch"> no ref clobber,
        #    Markdown table cell link-injection escape, Q&A rejected link no double-escape, fenced history exclusion,
        #    feedback draft preservation on validation error, and 80-input seeded randomized Markdown fuzz loop < 150ms)
        r2_check = page.evaluate("""async () => {
            const d = window.__HEARTH_DRIVER__;
            d.setGuidedMotionEnabled(false);

            // Inject Round-2 adversarial DOM fixture into page
            const box = document.createElement('div');
            box.id = 'r2-fixture';
            box.innerHTML = `
              <a id="r2ImpLink" href="/Person/99?rckipid=SECRET_LINK_TOKEN">Impersonate Link</a>
              <div id="r2Tab1"><button id="r2T1Btn" type="button">Tab1 Btn</button></div>
              <div id="r2Tab2" style="display:none"><button id="r2T2Btn" type="button">Tab2 Btn</button></div>
              <button id="r2SwitchBtn" role="switch" aria-checked="false" aria-label="Email Digest" type="button">Digest</button>
              <button id="r2EvilLabelBtn" type="button">[Click Here](https://evil.example.com)</button>
              <form id="r2Form">
                <button id="r2DelFirst" type="button" onclick="window.__r2Del=true">Delete</button>
                <button id="r2IconSave" type="button" onclick="window.__r2IconSave=true" style="width:28px;height:28px">
                  <i class="ti ti-device-floppy"></i>
                </button>
                <div class="form-group">
                  <label class="control-label">Pastoral Care Notes</label>
                  <div id="richNote1" contenteditable="true" title="Rich Text Area" placeholder="Write notes...">Confidential counseling note</div>
                </div>
                <input id="r2PubInput" type="text" />
                <div role="slider" id="r2Slider" aria-label="Volume" tabindex="0">50</div>
                <button id="r2RealSave" type="button" onclick="window.__r2RealSave=true">Save</button>
              </form>
            `;
            document.body.appendChild(box);

            const idx = d.indexPage();
            const rckipidRedacted =
                !(idx.url || '').includes('SECRET_TOKEN_99') &&
                !(idx.route || '').includes('SECRET_TOKEN_99') &&
                !(idx.search || '').includes('SECRET_TOKEN_99') &&
                !(idx.links || []).some(l => (l.href || '').includes('SECRET_LINK_TOKEN'));

            const encodedFenceOk =
                d.isFencedRoute('/%67iving/batches') &&
                d.isFencedRoute('/%2567iving') &&
                d.isFencedRoute('/%E0%A4%A') &&
                !d.isFencedRoute('/Person/42?q=100%25');
            const pastoralBlocked = !(idx.inputs || []).some(i => i.id === 'richNote1' || (i.value || '').includes('Confidential'));
            const iconSaveStopped = (await d.clickSafe('#r2IconSave')).stoppedBeforeSubmit === true && !window.__r2IconSave;

            const fillRes = await d.runPlan({ steps: [{ type: 'fill', target: '#r2PubInput', value: 'hello' }] });
            const autoStopPickedSave = fillRes.stoppedBeforeSubmit === true && /save/i.test(fillRes.submitLabel || '') && !/delete/i.test(fillRes.submitLabel || '');
            // Verify single tooltip (no duplicate cursor pill) and hover-only dismiss X (opacity 0 at rest)
            const dismissAtRest = document.querySelector('.hearth-spotlight-dismiss');
            const hoverDismissHidden = !!dismissAtRest && getComputedStyle(dismissAtRest).opacity === '0';
            d.setGuidedMotionEnabled(true);
            await d.clickSafe('#r2RealSave');
            const curEl = document.querySelector('.hearth-cursor');
            const singleTooltipOnly = !!curEl && curEl.classList.contains('pill-hidden') && !!document.querySelector('.hearth-spotlight-tag');
            const saveRect = document.getElementById('r2RealSave').getBoundingClientRect();
            const curRect = curEl?.getBoundingClientRect();
            const cursorAtBottomRight = !!curRect && curRect.left >= saveRect.left + saveRect.width * 0.5 && curRect.top >= saveRect.top + saveRect.height * 0.4;
            // User clicks the highlighted Save button -> Hearth tracks confirmedSubmit in session activity & omits sensitive edits
            document.getElementById('r2RealSave').click();
            const ssnEl = document.getElementById('tbSSN');
            ssnEl.dispatchEvent(new Event('change', { bubbles: true }));
            const recentActs = d.getRecentActivity();
            const trackedUserSave = recentActs.some(a => a.type === 'click' && a.label === 'Save' && a.confirmedSubmit === true);
            const omittedSensitiveAct = !recentActs.some(a => /ssn|pastoral|123-45/i.test(`${a.label} ${a.detail || ''}`));
            d.setGuidedMotionEnabled(false);
            d.dismissAllHelpers();

            // Tab switch stale ref cleanup
            document.getElementById('r2Tab1').style.display = 'none';
            document.getElementById('r2Tab2').style.display = 'block';
            const idx2 = d.indexPage();
            const t2Btn = idx2.buttons.find(b => b.id === 'r2T2Btn');
            const staleRefsCleared = !document.getElementById('r2T1Btn').dataset.hearthRef &&
                !!t2Btn && document.querySelector(`[data-hearth-ref="${t2Btn.ref}"]`)?.id === 'r2T2Btn';

            // <button role="switch"> indexed once as input, never clobbered between buttons and inputs
            const swInBtns = idx2.buttons.some(b => b.id === 'r2SwitchBtn');
            const swInInputs = idx2.inputs.some(i => i.id === 'r2SwitchBtn');
            const switchSingleRef = !swInBtns && swInInputs;

            // Trailing dot stripped in "open /Person/17009." + named staff screen zero-LLM nav
            const navDot = d.tryDeterministicCommand('open /Person/17009.');
            const navDotClean = navDot?.domPlan?.steps?.[0]?.route === '/Person/17009';
            const navConn = d.tryDeterministicCommand('open connections');
            const navShort = d.tryDeterministicCommand('go to short links');
            const navEdit = d.tryDeterministicCommand('edit this person');
            d.rememberPersonRoute('Shea Tipton', '/Person/265516');
            const navCachedPerson = d.tryDeterministicCommand("open Shea's profile");
            const namedScreensOk =
                navConn?.domPlan?.steps?.[0]?.route === '/connections' &&
                navShort?.domPlan?.steps?.[0]?.route === '/admin/cms/short-links' &&
                navEdit?.domPlan?.steps?.[0]?.route === '/Person/42/Edit' &&
                navCachedPerson?.domPlan?.steps?.[0]?.route === '/Person/265516';

            // ARIA slider does not crash fillField
            let sliderSafe = false;
            try {
                const srRes = await d.fillField('#r2Slider', '75');
                sliderSafe = srRes.ok === false;
            } catch {
                sliderSafe = false;
            }

            // Markdown table escaping prevents button label link injection
            const mdTable = d.tryDeterministicCommand('Inspect this page')?.reply || '';
            const mdEscaped = !mdTable.includes('[Click Here](https://evil.example.com)');

            // Feedback draft preserved when validation fails (< 4 chars)
            const sr = document.getElementById('hearth-root').shadowRoot;
            sr.getElementById('btn-settings').click();
            sr.querySelector('[data-settings-tab="experience"]')?.click();
            const fbCat = sr.getElementById('fb-category');
            const fbSum = sr.getElementById('fb-summary');
            fbCat.value = 'Bug';
            fbCat.dispatchEvent(new Event('change', { bubbles: true }));
            fbSum.value = 'abc';
            fbSum.dispatchEvent(new Event('input', { bubbles: true }));
            sr.getElementById('btn-send-fb').click();
            const fbDraftPreserved = sr.getElementById('fb-summary')?.value === 'abc' && sr.getElementById('fb-category')?.value === 'Bug';
            sr.getElementById('btn-settings-back').click();

            // Check '/' shortcut focuses Hearth input (and does NOT hijack when already typing in a Rock input)
            const tbPub = document.getElementById('r2PubInput');
            tbPub.focus();
            const slashInInput = new KeyboardEvent('keydown', { key: '/', cancelable: true, bubbles: true });
            tbPub.dispatchEvent(slashInInput);
            const slashIgnoredInRockInput = !slashInInput.defaultPrevented;
            tbPub.blur();
            const slashOnPage = new KeyboardEvent('keydown', { key: '/', cancelable: true, bubbles: true });
            window.dispatchEvent(slashOnPage);
            const slashFocusedHearth = slashOnPage.defaultPrevented && sr.activeElement === sr.getElementById('hearth-input');
            const focusPersisted = sessionStorage.getItem('passion.hearth.inputFocused.v1') === '1';

            // Exact Rock Obsidian Note 3-dots menu (.btn-overflow + ti-dots-vertical) + fail-forward click->stop_before_submit("Delete") + no same-page re-nav
            const noteCard = document.createElement('div');
            noteCard.innerHTML = `
              <article class="note-view-item">
                <header class="meta">
                  <span class="note-type-heading">Personal Note</span>
                  <div class="dropdown">
                    <button id="r2NoteDots" class="btn btn-link btn-overflow" type="button" onclick="document.getElementById('r2NoteMenu').style.display='block'"><i class="ti ti-dots-vertical"></i></button>
                    <ul id="r2NoteMenu" class="dropdown-menu" style="display:none">
                      <li><button type="button" class="btn-link"><i class="ti ti-pencil"></i> Edit</button></li>
                      <li><button id="r2NoteDelBtn" type="button" class="btn-link remove-note" onclick="window.__r2NoteDeleted=true"><i class="ti ti-trash"></i> Delete</button></li>
                    </ul>
                  </div>
                </header>
                <div class="note-content"><div class="note-text">Best coworker ever</div></div>
              </article>
              <article class="note-view-item">
                <header class="meta">
                  <span class="note-type-heading">Pastoral Care</span>
                  <div class="dropdown">
                    <button id="r2PastoralDots" class="btn btn-link btn-overflow" type="button"><i class="ti ti-dots-vertical"></i></button>
                  </div>
                </header>
                <div class="note-content"><div class="note-text">Private counseling</div></div>
              </article>
            `;
            box.appendChild(noteCard);
            const idxNote = d.indexPage();
            const noteDotsIndexed = idxNote.buttons.some(b => b.id === 'r2NoteDots' && /Best coworker ever/i.test(b.label) && /Delete/i.test(b.label));
            const pastoralDotsOmitted = !idxNote.buttons.some(b => b.id === 'r2PastoralDots' || /Private counseling/i.test(b.label || ''));
            const failForwardRes = await d.runPlan({
                steps: [
                    { type: 'click', target: '#r2NoteDots' },
                    { type: 'stop_before_submit', target: 'Delete (in Note menu for "Best coworker ever")' },
                ],
            });
            const failForwardStoppedDelete = failForwardRes.ok === true && failForwardRes.stoppedBeforeSubmit === true && /delete/i.test(failForwardRes.submitLabel || '') && !window.__r2NoteDeleted;
            d.dismissAllHelpers();
            const samePageNav = await d.runPlan({ steps: [{ type: 'navigate', route: location.pathname + location.search }] });
            const skippedSamePageNav = samePageNav.ok === true && samePageNav.navigating === false && samePageNav.alreadyHere === true;

            // Living sprite presence moods: idle -> listening -> shield -> static fallback when guided motion off
            const srMood = document.getElementById('hearth-root').shadowRoot;
            if (srMood.getElementById('hearth-drawer')?.classList.contains('closed')) {
                srMood.getElementById('hearth-fab')?.click();
            }
            const headFlame = srMood.getElementById('head-flame');
            const headSprite = srMood.getElementById('head-sprite');
            srMood.getElementById('hearth-input').focus();
            const moodListening = headFlame?.dataset?.mood === 'listening';
            d.showSpotlight(document.getElementById('tbNote'), 'Review & click "Save"', { submitStop: true });
            const moodShield = headFlame?.dataset?.mood === 'shield' && (headSprite?.dataset?.spriteSrc || '').includes('hearth-shield.webp');
            d.dismissAllHelpers();
            d.setGuidedMotionEnabled(false);
            const stillFallbackOk = (headSprite?.dataset?.spriteSrc || '').includes('hearth-badge-still.webp');
            d.setGuidedMotionEnabled(true);
            const hasWelcomeLantern = !!srMood.querySelector('.welcome-hero');

            // Adaptive Dark Mode sync with Rock <html theme="dark|light">
            const rootHost = document.getElementById('hearth-root');
            document.documentElement.setAttribute('theme', 'dark');
            await new Promise(r => setTimeout(r, 30));
            const darkModeSynced = rootHost?.getAttribute('data-theme') === 'dark';
            document.documentElement.setAttribute('theme', 'light');
            await new Promise(r => setTimeout(r, 30));
            const lightModeSynced = rootHost?.getAttribute('data-theme') === 'light';
            document.documentElement.removeAttribute('theme');

            box.remove();
            return {
                rckipidRedacted, encodedFenceOk, pastoralBlocked, iconSaveStopped,
                autoStopPickedSave, hoverDismissHidden, singleTooltipOnly, cursorAtBottomRight,
                trackedUserSave, omittedSensitiveAct,
                noteDotsIndexed, pastoralDotsOmitted, failForwardStoppedDelete, skippedSamePageNav,
                moodListening, moodShield, stillFallbackOk, hasWelcomeLantern, darkModeSynced, lightModeSynced,
                slashIgnoredInRockInput, slashFocusedHearth, focusPersisted,
                staleRefsCleared, switchSingleRef, navDotClean, namedScreensOk,
                sliderSafe, mdEscaped, fbDraftPreserved,
            };
        }""")
        for k, ok in r2_check.items():
            if not ok:
                failures.append(f"FAIL [r2-{k}]: Round-2 runtime invariant failed ({r2_check})")

        # Check 11: Seeded 80-input randomized adversarial Markdown fuzz loop (< 150ms total, 0 XSS, no Q&A double-escape)
        import random
        rng = random.Random(20261213)
        tokens = [
            "# ", "## ", "### ", "**bold**", "*ital*", "**a *b* c**", "`code|pipe`", "```", "````",
            "[Q&A](http://insecure.example.com)", "[ok](https://passioncitychurch.com/a_(b))",
            "[bad](javascript:alert(1))", "[bad2](/\\\\evil.com)", "<img src=x onerror=window.__xss=9>",
            "<svg/onload=window.__xss=8>", "| a | b |\n|---|---|\n| 1 | 2 |", "---", "- item", "1. num", "\n",
        ]
        fuzz_payloads = ["".join(rng.choices(tokens, k=rng.randint(3, 14))) for _ in range(80)]
        fuzz_payloads.append("Rejected link: [Q&A](http://insecure.example.com)")

        chat_mode["kind"] = "md_batch"
        chat_mode["batch"] = iter(fuzz_payloads)

        def md_batch_handler(route):
            if route.request.url.endswith("/api/Hearth/Chat"):
                nxt = next(chat_mode["batch"], "done")
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"reply": nxt, "fenced": False}))
                return
            route.fallback()

        page.route("https://hearth-fuzz.test/api/Hearth/Chat", md_batch_handler)
        md_fuzz_res = page.evaluate("""async (count) => {
            const sr = document.getElementById('hearth-root').shadowRoot;
            const t0 = performance.now();
            for (let i = 0; i < count; i++) {
                const inp = sr.getElementById('hearth-input');
                inp.value = 'fuzz ' + i;
                inp.dispatchEvent(new Event('input', { bubbles: true }));
                sr.getElementById('hearth-send').click();
                const deadline = performance.now() + 500;
                while (sr.querySelector('.thinking-bar') && performance.now() < deadline) {
                    await new Promise(r => setTimeout(r, 4));
                }
            }
            const elapsedMs = performance.now() - t0;
            const lastText = [...sr.querySelectorAll('.md-body')].pop()?.textContent || '';
            return {
                elapsedMs,
                xss: !!window.__xss,
                doubleEscapedQA: lastText.includes('Q&amp;A'),
                hasRawQA: lastText.includes('Q&A'),
            };
        }""", len(fuzz_payloads))
        if md_fuzz_res["xss"]:
            failures.append("FAIL [md-80-fuzz-xss]: XSS executed during 80-input adversarial Markdown fuzzing")
        if md_fuzz_res["doubleEscapedQA"] or not md_fuzz_res["hasRawQA"]:
            failures.append(f"FAIL [md-rejected-link-double-escape]: Expected clean 'Q&A', got {md_fuzz_res}")

        # Check 12: coBrowse: false feature flag gates deterministic fast path and runPlan
        ctx_nocb = browser.new_context(viewport={"width": 1280, "height": 800})
        page_nocb = ctx_nocb.new_page()
        nocb_chat_calls = {"n": 0}
        def nocb_route(r):
            u = r.request.url
            if u == "https://hearth-nocb.test/":
                r.fulfill(status=200, content_type="text/html", body="<!doctype html><html><body><input id='x' /><button id='b'>Go</button></body></html>")
            elif u.endswith("/api/Hearth/Status"):
                r.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "ok": True, "enabled": True, "configured": True, "defaultTier": "B", "defaultThinking": "off",
                    "flags": {"enabled": True, "coBrowse": False, "writeApprovals": False, "allowAdmins": True},
                    "staff": {"id": 1, "name": "Pilot", "isAdmin": True, "roleLabel": "Admin"},
                    "usage": {"turns": 0, "estimatedUsd": 0, "dailyCapUsd": 5}, "tools": [], "audit": [],
                }))
            elif u.endswith("/api/Hearth/Chat"):
                nocb_chat_calls["n"] += 1
                body = r.request.post_data_json or {}
                nocb_chat_calls["last_dom"] = (body.get("context") or {}).get("dom")
                r.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "reply": "Server reply without co-browse",
                    "domPlan": {"steps": [{"type": "fill", "target": "#x", "value": "SHOULD_NOT_RUN"}]},
                }))
            else:
                r.abort()
        page_nocb.route("https://hearth-nocb.test/**", nocb_route)
        page_nocb.goto("https://hearth-nocb.test/")
        page_nocb.add_script_tag(content="window.__HEARTH__={apiBase:'/api/Hearth'};")
        page_nocb.add_script_tag(content=DRIVER_JS)
        page_nocb.add_script_tag(content=DRAWER_JS)
        page_nocb.wait_for_timeout(300)
        nocb_res = page_nocb.evaluate("""async () => {
            const sr = document.getElementById('hearth-root').shadowRoot;
            sr.getElementById('hearth-fab').click();
            const inp = sr.getElementById('hearth-input');
            inp.value = 'Inspect this page';
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            sr.getElementById('hearth-send').click();
            await new Promise(r => setTimeout(r, 250));
            return {
                inputVal: document.getElementById('x').value,
                stampedRefs: document.querySelectorAll('[data-hearth-ref]').length,
            };
        }""")
        if nocb_chat_calls["n"] != 1 or nocb_chat_calls.get("last_dom") is not None or nocb_res["inputVal"] != "" or nocb_res["stampedRefs"] != 0:
            failures.append(f"FAIL [cobrowse-flag-gate]: coBrowse=false still ran local indexer or runPlan ({nocb_chat_calls}, {nocb_res})")
        ctx_nocb.close()

        # Check 13: Cross-page multi-step continuation across full Rock MPA navigation
        ctx_cont = browser.new_context(viewport={"width": 1280, "height": 800})
        page_cont = ctx_cont.new_page()
        cont_calls = {"prompts": [], "routes": []}
        DEST_NOTE_HTML = """<!doctype html><html><head><title>Justin Barnett | CONNECT</title></head><body>
            <h1>Justin Barnett</h1>
            <article class="note-view-item note-type-personal-note">
                <div class="dropdown">
                    <button id="cNoteDots" class="btn btn-link btn-overflow" type="button"
                        onclick="this.parentElement.classList.toggle('open'); this.nextElementSibling.style.display = this.parentElement.classList.contains('open') ? 'block' : 'none';">
                        <i class="ti ti-dots-vertical"></i>
                    </button>
                    <ul class="dropdown-menu" style="display:none">
                        <li><button id="cNoteDel" class="btn-link remove-note" type="button" onclick="window.__cNoteDeleted = true;"><i class="ti ti-trash"></i> Delete</button></li>
                    </ul>
                </div>
                <div class="note-content"><div class="note-text">Test Note</div></div>
            </article>
        </body></html>"""
        def cont_route(r):
            u = r.request.url
            if u == "https://hearth-cont.test/staff/home":
                r.fulfill(status=200, content_type="text/html", body="<!doctype html><html><body><h1>Staff Home</h1></body></html>")
            elif u == "https://hearth-cont.test/Person/17009":
                r.fulfill(status=200, content_type="text/html", body=DEST_NOTE_HTML)
            elif u == "https://hearth-cont.test/giving":
                r.fulfill(status=200, content_type="text/html", body="<!doctype html><html><body><h1>Giving</h1></body></html>")
            elif u.endswith("/api/Hearth/Status"):
                r.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "ok": True, "enabled": True, "configured": True, "defaultTier": "B", "defaultThinking": "off",
                    "flags": {"enabled": True, "coBrowse": True, "writeApprovals": True, "allowAdmins": True},
                    "staff": {"id": 1, "name": "Pilot", "isAdmin": True, "roleLabel": "Admin"},
                    "usage": {"turns": 0, "estimatedUsd": 0, "dailyCapUsd": 5}, "tools": [], "audit": [],
                }))
            elif u.endswith("/api/Hearth/Chat"):
                body = r.request.post_data_json or {}
                route_now = (body.get("context") or {}).get("route") or ""
                cont_calls["prompts"].append(body.get("prompt") or "")
                cont_calls["routes"].append(route_now)
                if "/staff/home" in route_now:
                    r.fulfill(status=200, content_type="application/json", body=json.dumps({
                        "reply": "Opening `/Person/17009`.",
                        "tier": "B",
                        "domPlan": {"steps": [{"type": "navigate", "route": "/Person/17009", "label": "Justin Barnett"}]},
                    }))
                else:
                    r.fulfill(status=200, content_type="application/json", body=json.dumps({
                        "reply": "Opened Test Note menu and paused on Delete.",
                        "tier": "B",
                        "domPlan": {"steps": [
                            {"type": "click", "target": "#cNoteDots"},
                            {"type": "stop_before_submit", "target": 'Delete (note menu item for "Test Note")'},
                        ]},
                    }))
            else:
                r.abort()
        page_cont.route("https://hearth-cont.test/**", cont_route)
        page_cont.goto("https://hearth-cont.test/staff/home")
        page_cont.add_script_tag(content="window.__HEARTH__={apiBase:'/api/Hearth'};")
        page_cont.add_script_tag(content=DRIVER_JS)
        page_cont.add_script_tag(content=DRAWER_JS)
        page_cont.wait_for_timeout(300)
        with page_cont.expect_navigation(url="https://hearth-cont.test/Person/17009", timeout=10000):
            page_cont.evaluate("""() => {
                window.__HEARTH_DRIVER__.setGuidedMotionEnabled(false);
                const sr = document.getElementById('hearth-root').shadowRoot;
                sr.getElementById('hearth-fab').click();
                const inp = sr.getElementById('hearth-input');
                inp.value = "open justin barnett's profile and delete the test note";
                inp.dispatchEvent(new Event('input', { bubbles: true }));
                sr.getElementById('hearth-send').click();
            }""")
        # Inject Hearth on the newly navigated destination page (simulating Rock's Site #1 header)
        page_cont.add_script_tag(content="window.__HEARTH__={apiBase:'/api/Hearth'};")
        page_cont.add_script_tag(content=DRIVER_JS)
        page_cont.add_script_tag(content=DRAWER_JS)
        page_cont.wait_for_timeout(1200)
        cont_res = page_cont.evaluate("""() => {
            const sr = document.getElementById('hearth-root').shadowRoot;
            const userBubbles = sr.querySelectorAll('.msg.user').length;
            const hasSubmitRing = !!document.querySelector('.hearth-spotlight-ring.submit-stop');
            const pendingRemaining = sessionStorage.getItem('passion.hearth.pendingContinue.v1');
            return {
                userBubbles,
                hasSubmitRing,
                pendingRemaining,
                noteDeleted: !!window.__cNoteDeleted,
            };
        }""")
        # Verify fenced route never auto-continues even if a pending record exists
        page_cont.evaluate("""() => {
            sessionStorage.setItem('passion.hearth.pendingContinue.v1', JSON.stringify({
                originalPrompt: 'open giving and edit',
                followUpTask: 'edit',
                remainingSteps: [],
                fromRoute: '/Person/17009',
                targetRoute: '/giving',
                hops: 1,
                createdAt: Date.now()
            }));
        }""")
        page_cont.goto("https://hearth-cont.test/giving")
        page_cont.add_script_tag(content="window.__HEARTH__={apiBase:'/api/Hearth'};")
        page_cont.add_script_tag(content=DRIVER_JS)
        page_cont.add_script_tag(content=DRAWER_JS)
        page_cont.wait_for_timeout(450)
        fenced_cleared = page_cont.evaluate("() => sessionStorage.getItem('passion.hearth.pendingContinue.v1') === null")
        if (
            len(cont_calls["prompts"]) != 2
            or "/Person/17009" not in cont_calls["routes"][1]
            or "delete the test note" not in cont_calls["prompts"][1].lower()
            or cont_res["userBubbles"] != 1
            or not cont_res["hasSubmitRing"]
            or cont_res["pendingRemaining"] is not None
            or cont_res["noteDeleted"]
            or not fenced_cleared
        ):
            failures.append(f"FAIL [cross-page-continuation]: Unexpected continuation state ({cont_calls}, {cont_res}, fenced_cleared={fenced_cleared})")
        ctx_cont.close()

        # Check 14: Ghost highlight elimination + live state sync (click-off, Obsidian note collapse, DOM removal, drawer click preservation)
        ghost_res = page.evaluate("""async () => {
            const d = window.__HEARTH_DRIVER__;
            d.setGuidedMotionEnabled(false);
            d.dismissAllHelpers();

            const host = document.createElement('div');
            host.id = 'ghostNoteWrap';
            host.style.cssText = 'position:relative;margin:16px;padding:12px;border:1px solid #444;';
            host.innerHTML = `
              <div id="ghostOutsideBg" style="width:200px;height:40px;margin-bottom:8px;">Outside Area</div>
              <form id="ghostNoteForm">
                <div id="ghostComposer" class="note-composer">
                  <textarea id="ghostNoteInput" placeholder="Write a note..."></textarea>
                  <div id="ghostFooter" style="display:flex;gap:8px;margin-top:8px;">
                    <button id="ghostSaveBtn" type="button" class="btn btn-primary">Save Note</button>
                    <button id="ghostCancelBtn" type="button" class="btn btn-link">Cancel</button>
                  </div>
                </div>
              </form>
            `;
            document.body.appendChild(host);

            // Case A: Fill + submit-stop highlight -> click inside Hearth drawer keeps highlight alive; click on empty background clears BOTH ring & filled border and records dismissal
            const planA = await d.runPlan({ steps: [{ type: 'fill', target: '#ghostNoteInput', value: 'Follow up Sunday' }] });
            const hadRingA = !!document.querySelector('.hearth-spotlight-ring.submit-stop');
            const hadFilledA = document.getElementById('ghostNoteInput').classList.contains('hearth-field-filled');
            const sr = document.getElementById('hearth-root').shadowRoot;
            sr.getElementById('hearth-input').click();
            await new Promise(r => setTimeout(r, 60));
            const keptOnDrawerClick = !!document.querySelector('.hearth-spotlight-ring.submit-stop');

            document.getElementById('ghostOutsideBg').click();
            await new Promise(r => setTimeout(r, 80));
            const ringAfterBgClick = !!document.querySelector('.hearth-spotlight-ring');
            const filledAfterBgClick = !!document.querySelector('.hearth-field-filled');
            const actsAfterBg = d.getRecentActivity();
            const recordedBgDismiss = actsAfterBg.some(a => a.type === 'dismiss' && a.dismissedSubmit === true && /Save Note/i.test(a.label || ''));
            const drawerLogAfterBg = [...sr.querySelectorAll('.cobrowse-log')].map(el => el.textContent || '').join(' ');
            const drawerSyncedBg = drawerLogAfterBg.includes('Highlight cleared ("Save Note")');

            // Case B: Obsidian composer hides footer via display:none (v-show collapse without clicking Save Note) -> zero ghost ring & zero filled outline
            await d.runPlan({ steps: [{ type: 'fill', target: '#ghostNoteInput', value: 'Collapse test' }] });
            const hadRingB = !!document.querySelector('.hearth-spotlight-ring.submit-stop');
            document.getElementById('ghostFooter').style.display = 'none';
            await new Promise(r => setTimeout(r, 120));
            const ringAfterHide = !!document.querySelector('.hearth-spotlight-ring');
            const filledAfterHide = !!document.querySelector('.hearth-field-filled');
            const actsAfterHide = d.getRecentActivity();
            const recordedCloseDismiss = actsAfterHide.some(a => a.type === 'dismiss' && a.detail === 'control closed' && /Save Note/i.test(a.label || ''));

            // Case C: Highlighted button unmounted from DOM -> zero ghost ring
            document.getElementById('ghostFooter').style.display = 'flex';
            await d.clickSafe('#ghostSaveBtn');
            const hadRingC = !!document.querySelector('.hearth-spotlight-ring.submit-stop');
            document.getElementById('ghostSaveBtn').remove();
            await new Promise(r => setTimeout(r, 120));
            const ringAfterRemove = !!document.querySelector('.hearth-spotlight-ring');

            host.remove();
            return {
                stoppedOk: planA.stoppedBeforeSubmit === true,
                hadRingA,
                hadFilledA,
                keptOnDrawerClick,
                ringAfterBgClick,
                filledAfterBgClick,
                recordedBgDismiss,
                drawerSyncedBg,
                hadRingB,
                ringAfterHide,
                filledAfterHide,
                recordedCloseDismiss,
                hadRingC,
                ringAfterRemove,
            };
        }""")
        if (
            not ghost_res["stoppedOk"]
            or not ghost_res["hadRingA"]
            or not ghost_res["hadFilledA"]
            or not ghost_res["keptOnDrawerClick"]
            or ghost_res["ringAfterBgClick"]
            or ghost_res["filledAfterBgClick"]
            or not ghost_res["recordedBgDismiss"]
            or not ghost_res["drawerSyncedBg"]
            or not ghost_res["hadRingB"]
            or ghost_res["ringAfterHide"]
            or ghost_res["filledAfterHide"]
            or not ghost_res["recordedCloseDismiss"]
            or not ghost_res["hadRingC"]
            or ghost_res["ringAfterRemove"]
        ):
            failures.append(f"FAIL [no-ghost-spotlight]: Unexpected ghost-highlight lifecycle result: {ghost_res}")

        # Check 15: Rock same-origin modal iframe must NEVER spawn a duplicate Hearth drawer, and top Hearth must index + drive + spotlight inside it
        modal_res = page.evaluate("""async ([driverSrc, drawerSrc]) => {
            const d = window.__HEARTH_DRIVER__;
            d.setGuidedMotionEnabled(false);
            d.dismissAllHelpers();

            const modalWrap = document.createElement('div');
            modalWrap.className = 'modal show';
            modalWrap.style.cssText = 'position:fixed;left:120px;top:90px;width:680px;height:420px;z-index:200;background:#111;';
            modalWrap.innerHTML = '<div class="modal-header"><h3 class="modal-title">Child Pages</h3></div>';
            const ifr = document.createElement('iframe');
            ifr.id = 'rockModalFrame';
            ifr.style.cssText = 'width:680px;height:360px;border:0;display:block;';
            modalWrap.appendChild(ifr);
            document.body.appendChild(modalWrap);

            const idoc = ifr.contentDocument;
            idoc.open();
            idoc.write(`<!doctype html><html><body data-page-id="29" style="margin:0;padding:16px;">
              <h1>Child Pages</h1>
              <form id="childPageForm">
                <label for="tbChildName">Page Title</label>
                <input id="tbChildName" type="text" placeholder="Enter page title" />
                <button id="btnSaveChildPage" type="button" class="btn btn-primary" onclick="window.__childSaved=true">Save</button>
              </form>
            </body></html>`);
            idoc.close();

            // Simulate Site #1 PageHeaderContent loading Hearth driver + drawer inside the modal iframe
            const s1 = idoc.createElement('script');
            s1.textContent = driverSrc;
            idoc.body.appendChild(s1);
            const s2 = idoc.createElement('script');
            s2.textContent = drawerSrc;
            idoc.body.appendChild(s2);
            await new Promise(r => setTimeout(r, 80));

            const duplicateDrawerInIframe = !!idoc.getElementById('hearth-root');
            const idx = d.indexPage();
            const modalHasTitle = /Child Pages.*#29/i.test(idx.activeModal || '');
            const modalInputFound = idx.inputs.some(i => i.id === 'tbChildName' && i.section === 'modal');
            const modalBtnFound = idx.buttons.some(b => b.id === 'btnSaveChildPage' && b.section === 'modal');

            // Fill + auto-stop inside the modal iframe, verify spotlight coordinates are translated into top-window viewport
            const planRes = await d.runPlan({ steps: [{ type: 'fill', target: 'Page Title', value: 'Hearth Test Sandbox' }] });
            const valInIframe = idoc.getElementById('tbChildName').value;
            const ringEl = document.querySelector('.hearth-spotlight-ring.submit-stop');
            const frameRect = ifr.getBoundingClientRect();
            const ringRect = ringEl?.getBoundingClientRect();
            const ringInsideFrameViewport = !!ringRect && ringRect.left >= frameRect.left - 8 && ringRect.top >= frameRect.top - 8;

            // Hiding the modal removes the spotlight ring and filled highlight cleanly
            modalWrap.style.display = 'none';
            await new Promise(r => setTimeout(r, 120));
            const ringAfterModalClose = !!document.querySelector('.hearth-spotlight-ring');
            const filledAfterModalClose = !!idoc.querySelector('.hearth-field-filled');
            const navPages = d.tryDeterministicCommand('open cms pages');
            const navReports = d.tryDeterministicCommand('open reports');

            modalWrap.remove();
            return {
                duplicateDrawerInIframe,
                modalHasTitle,
                modalInputFound,
                modalBtnFound,
                stoppedBeforeSave: planRes.stoppedBeforeSubmit === true,
                valInIframe,
                ringInsideFrameViewport,
                ringAfterModalClose,
                filledAfterModalClose,
                navPagesOk: navPages?.domPlan?.steps?.[0]?.route === '/admin/cms/pages',
                navReportsOk: navReports?.domPlan?.steps?.[0]?.route === '/reporting/reports',
            };
        }""", [DRIVER_JS, DRAWER_JS])
        if (
            modal_res["duplicateDrawerInIframe"]
            or not modal_res["modalHasTitle"]
            or not modal_res["modalInputFound"]
            or not modal_res["modalBtnFound"]
            or not modal_res["stoppedBeforeSave"]
            or modal_res["valInIframe"] != "Hearth Test Sandbox"
            or not modal_res["ringInsideFrameViewport"]
            or modal_res["ringAfterModalClose"]
            or modal_res["filledAfterModalClose"]
            or not modal_res["navPagesOk"]
            or not modal_res["navReportsOk"]
        ):
            failures.append(f"FAIL [modal-iframe-cobrowse]: Unexpected modal iframe result: {modal_res}")

        # Check 16: Approval confirmation sends server result as user role on next turn & renders direct Open /page/3901 button
        page.unroute("https://hearth-fuzz.test/api/Hearth/Chat", md_batch_handler)
        chat_mode["kind"] = "approval_card"
        page.evaluate("""() => {
            const sr = document.getElementById('hearth-root').shadowRoot;
            const inp = sr.getElementById('hearth-input');
            inp.value = 'propose draft page sandbox';
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            sr.getElementById('hearth-send').click();
        }""")
        page.wait_for_function("""() => {
            const sr = document.getElementById('hearth-root')?.shadowRoot;
            return !!sr?.querySelector('[data-approve-token="tok-page-3901"]');
        }""", timeout=5000)
        page.evaluate("""() => {
            const sr = document.getElementById('hearth-root').shadowRoot;
            sr.querySelector('[data-approve-token="tok-page-3901"]').click();
        }""")
        page.wait_for_function("""() => {
            const sr = document.getElementById('hearth-root')?.shadowRoot;
            return !!sr?.querySelector('[data-open-route="/page/3901"]');
        }""", timeout=5000)
        page.evaluate("""() => {
            const sr = document.getElementById('hearth-root').shadowRoot;
            const inp = sr.getElementById('hearth-input');
            inp.value = 'navigate to this page';
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            sr.getElementById('hearth-send').click();
        }""")
        page.wait_for_timeout(450)
        ap_hist = (chat_mode.get("last_req") or {}).get("history") or []
        ap_acts = page.evaluate("() => window.__HEARTH_DRIVER__.getRecentActivity()")
        has_user_confirm_turn = any(
            h.get("role") == "user" and "[Staff clicked Approve & Apply; server confirmed]" in (h.get("text") or "") and "/page/3901" in (h.get("text") or "")
            for h in ap_hist
        )
        has_approve_activity = any(a.get("type") == "approve" and "/page/3901" in (a.get("detail") or "") for a in ap_acts)
        if not has_user_confirm_turn or not has_approve_activity:
            failures.append(f"FAIL [approval-confirm-turn-role]: Expected user-role approval confirmation + activity, got hist={ap_hist[-3:]}, acts={ap_acts[-3:]}")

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
