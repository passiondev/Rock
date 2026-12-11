// Hearth Production DOM Co-Browsing & Form-Filling Driver for Rock RMS v19.4.4
// Inspects real Rock WebForms & Obsidian Vue 3 pages, extracts Rock PageId/PersonId/WorkflowId/ConnectionRequestId,
// highlights controls in cyan, fills forms live, navigates/goes back, and ALWAYS stops right before Save/Submit/Send/Delete.
(() => {
  if (window.__HEARTH_DRIVER__) return;

  const SUBMIT_GUARD_RE = /\b(save|submit|send|queue|delete|remove|destroy|publish|approve|archive|reset|confirm|merge|finish|complete)\b/i;
  const POSTBACK_SUBMIT_RE = /__doPostBack\s*\(\s*['"][^'"]*(save|submit|send|delete|remove|approve|confirm|publish|merge|finish|complete)[^'"]*['"]/i;
  const SENSITIVE_FIELD_RE = /\b(password|passwd|secret|token|ssn|social\s*security|routing|account\s*number|card|cvv|giving|tithe|donation|contribution|bgc|background\s*check|pastoral|counseling|benevolence|salary)\b/i;

  const style = document.createElement("style");
  style.id = "hearth-driver-styles";
  style.textContent = `
    .hearth-spotlight-ring {
      position: fixed;
      pointer-events: none;
      z-index: 99990;
      border-radius: 8px;
      border: 2px solid #00ceff;
      box-shadow: 0 0 0 4px rgba(0, 206, 255, 0.22), 0 8px 24px -6px rgba(0, 206, 255, 0.45);
      transition: all 240ms cubic-bezier(0.32, 0.72, 0, 1);
      animation: hearthRingPop 280ms cubic-bezier(0.34, 1.4, 0.64, 1) both;
    }
    .hearth-spotlight-ring.submit-stop {
      border-color: #f97316;
      box-shadow: 0 0 0 4px rgba(249, 115, 22, 0.22), 0 8px 26px -4px rgba(249, 115, 22, 0.45);
      animation: hearthSubmitPulse 1.8s ease-in-out infinite;
    }
    .hearth-spotlight-tag {
      position: absolute;
      top: -30px;
      left: 0;
      white-space: nowrap;
      padding: 4px 10px;
      border-radius: 999px;
      background: #1c1a17;
      color: #ffffff;
      font: 700 11px/1.1 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif;
      letter-spacing: 0.02em;
      box-shadow: 0 6px 16px -4px rgba(0, 0, 0, 0.35);
    }
    .hearth-spotlight-ring.submit-stop .hearth-spotlight-tag {
      top: 50%;
      left: calc(100% + 10px);
      transform: translateY(-50%);
      background: #f97316;
      color: #ffffff;
    }
    .hearth-field-filled {
      outline: 2px solid #00ceff !important;
      outline-offset: 1px !important;
      background-color: rgba(0, 206, 255, 0.06) !important;
      transition: background-color 400ms ease, outline-color 400ms ease;
    }
    @keyframes hearthRingPop {
      from { opacity: 0; transform: scale(0.95); }
      to { opacity: 1; transform: scale(1); }
    }
    @keyframes hearthSubmitPulse {
      0%, 100% { box-shadow: 0 0 0 4px rgba(249, 115, 22, 0.24), 0 8px 24px -4px rgba(249, 115, 22, 0.42); }
      50% { box-shadow: 0 0 0 8px rgba(249, 115, 22, 0.12), 0 10px 30px -4px rgba(249, 115, 22, 0.55); }
    }
  `;
  document.head.appendChild(style);

  let activeRing = null;
  let stopBeaconCleanup = null;

  function clearSpotlight() {
    if (activeRing) {
      activeRing.remove();
      activeRing = null;
    }
    if (stopBeaconCleanup) {
      stopBeaconCleanup();
      stopBeaconCleanup = null;
    }
  }

  function showSpotlight(el, label, { submitStop = false, autoClearMs = 0 } = {}) {
    clearSpotlight();
    if (!el || !el.getBoundingClientRect) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });

    const ring = document.createElement("div");
    ring.className = "hearth-spotlight-ring" + (submitStop ? " submit-stop" : "");
    const tag = document.createElement("div");
    tag.className = "hearth-spotlight-tag";
    tag.textContent = label;
    ring.appendChild(tag);
    document.body.appendChild(ring);
    activeRing = ring;

    const place = () => {
      if (!document.body.contains(el)) return clearSpotlight();
      const r = el.getBoundingClientRect();
      ring.style.left = `${Math.max(4, r.left - 4)}px`;
      ring.style.top = `${Math.max(4, r.top - 4)}px`;
      ring.style.width = `${r.width + 8}px`;
      ring.style.height = `${r.height + 8}px`;
    };
    place();
    const raf = setInterval(place, 140);

    const onUserClick = () => clearSpotlight();
    if (submitStop) el.addEventListener("click", onUserClick, { once: true });

    stopBeaconCleanup = () => {
      clearInterval(raf);
      if (submitStop) el.removeEventListener("click", onUserClick);
    };

    if (autoClearMs > 0) {
      setTimeout(() => {
        if (activeRing === ring) clearSpotlight();
      }, autoClearMs);
    }
  }

  function isVisible(el) {
    if (!el || el.closest("#hearth-root")) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function elementLabel(el) {
    if (el.getAttribute("aria-label")) return el.getAttribute("aria-label").trim();
    if (el.getAttribute("title")) return el.getAttribute("title").trim();
    if (el.id) {
      const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lbl) return lbl.textContent.replace(/\s+/g, " ").trim();
    }
    const fg = el.closest(".form-group, .rock-form-group");
    if (fg && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) {
      const lbl = fg.querySelector("label");
      if (lbl) return lbl.textContent.replace(/\s+/g, " ").trim();
    }
    return (el.value && el.type === "submit" ? el.value : el.textContent || el.placeholder || el.name || el.id || el.tagName)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 72);
  }

  function isSubmitGuarded(el) {
    if (!el) return false;
    if (el.dataset?.hearthSubmitGuard === "true") return true;
    const label = elementLabel(el);
    const type = (el.getAttribute("type") || "").toLowerCase();
    const href = el.getAttribute("href") || "";
    const onclick = el.getAttribute("onclick") || "";
    const idAndName = `${el.id || ""} ${el.getAttribute("name") || ""}`;
    return (
      type === "submit" ||
      SUBMIT_GUARD_RE.test(label) ||
      POSTBACK_SUBMIT_RE.test(href) ||
      POSTBACK_SUBMIT_RE.test(onclick) ||
      /\b(btn|lb|lnk)(Save|Submit|Send|Delete|Remove|Approve|Confirm|Publish|Merge)\b/i.test(idAndName)
    );
  }

  function isSensitiveField(el, label) {
    if (!el) return false;
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (type === "password") return true;
    const meta = `${label || ""} ${el.id || ""} ${el.name || ""} ${el.placeholder || ""}`;
    return SENSITIVE_FIELD_RE.test(meta);
  }

  /** Extract live Rock RMS entity IDs from URL, query string, or Rock.settings / DOM attributes. */
  function extractRockContext() {
    const path = location.pathname + location.search;
    const qs = new URLSearchParams(location.search);
    const num = (v) => {
      const n = Number(v);
      return Number.isInteger(n) && n > 0 ? n : null;
    };

    const pageMatch = location.pathname.match(/\/page\/(\d+)/i);
    const personMatch = location.pathname.match(/\/person\/(\d+)/i);
    const connMatch = location.pathname.match(/\/connections?\/(?:request\/)?(\d+)/i);
    const wfMatch = location.pathname.match(/\/workflow\/(\d+)/i);

    const pageId =
      num(qs.get("PageId")) ||
      num(pageMatch?.[1]) ||
      num(window.Rock?.settings?.get?.("pageId")) ||
      num(document.body?.dataset?.pageId) ||
      null;

    const personId = num(qs.get("PersonId")) || num(personMatch?.[1]) || null;
    const connectionRequestId = num(qs.get("ConnectionRequestId")) || num(connMatch?.[1]) || null;
    const workflowId = num(qs.get("WorkflowId")) || num(wfMatch?.[1]) || null;

    return {
      route: path,
      title: document.title,
      pageId,
      personId,
      connectionRequestId,
      workflowId,
    };
  }

  function inspectPage() {
    const buttons = [];
    const inputs = [];
    let refCounter = 1;

    document.querySelectorAll("button, a.btn, input[type='submit'], input[type='button'], [role='button']").forEach((el) => {
      if (!isVisible(el)) return;
      const label = elementLabel(el);
      if (!label) return;
      const ref = `btn-${refCounter++}`;
      el.dataset.hearthRef = ref;
      buttons.push({
        ref,
        id: el.id || null,
        label,
        submitGuarded: isSubmitGuarded(el),
      });
    });

    document.querySelectorAll("input:not([type='hidden']):not([type='submit']):not([type='button']), textarea, select").forEach((el) => {
      if (!isVisible(el)) return;
      const label = elementLabel(el);
      if (isSensitiveField(el, label)) return;
      const ref = `fld-${refCounter++}`;
      el.dataset.hearthRef = ref;
      inputs.push({
        ref,
        id: el.id || null,
        tag: el.tagName.toLowerCase(),
        label,
        value: (el.value || "").slice(0, 120),
        placeholder: el.placeholder || "",
      });
    });

    return {
      ...extractRockContext(),
      canGoBack: history.length > 1,
      buttons: buttons.slice(0, 40),
      inputs: inputs.slice(0, 30),
    };
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function findElement(query) {
    if (!query) return null;
    try {
      if (query.startsWith("#") || query.startsWith(".") || query.startsWith("[")) {
        const direct = document.querySelector(query);
        if (direct && isVisible(direct)) return direct;
      }
    } catch {}

    const byRef = document.querySelector(`[data-hearth-ref="${CSS.escape(query)}"]`);
    if (byRef && isVisible(byRef)) return byRef;

    const lower = query.toLowerCase();
    const candidates = [...document.querySelectorAll("button, a, input, textarea, select, [role='button']")].filter(isVisible);
    return (
      candidates.find((el) => elementLabel(el).toLowerCase() === lower) ||
      candidates.find((el) => elementLabel(el).toLowerCase().includes(lower)) ||
      null
    );
  }

  function setNativeValue(el, value) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function clickSafe(query) {
    const el = findElement(query);
    if (!el) return { ok: false, error: `Could not find visible control "${query}".` };
    const label = elementLabel(el);

    if (isSubmitGuarded(el)) {
      showSpotlight(el, `Stopped before "${label}" — review & click to submit`, { submitStop: true });
      return {
        ok: true,
        stoppedBeforeSubmit: true,
        label,
        message: `Highlighted "${label}" and stopped before submitting for human review.`,
      };
    }

    showSpotlight(el, `Hearth clicking: ${label}`, { autoClearMs: 900 });
    await sleep(320);
    el.click();
    await sleep(220);
    return { ok: true, stoppedBeforeSubmit: false, label, message: `Clicked "${label}".` };
  }

  async function fillField(target, value) {
    const el = findElement(target);
    if (!el) return { ok: false, error: `Input "${target}" not found on this page.` };
    const label = elementLabel(el);
    showSpotlight(el, `Hearth filling: ${label}`);
    el.focus();
    el.classList.add("hearth-field-filled");

    const str = String(value ?? "");
    if (el.tagName === "SELECT") {
      setNativeValue(el, str);
      await sleep(200);
    } else {
      setNativeValue(el, "");
      const step = str.length > 90 ? Math.max(4, Math.ceil(str.length / 22)) : Math.max(1, Math.ceil(str.length / 16));
      for (let i = step; i <= str.length + step; i += step) {
        setNativeValue(el, str.slice(0, i));
        await sleep(22);
      }
      setNativeValue(el, str);
    }
    return { ok: true, label };
  }

  async function runPlan(plan) {
    const log = [];
    for (const step of plan?.steps || []) {
      if (step.type === "navigate" && step.route) {
        const dest = String(step.route);
        if (dest.startsWith("/") && !dest.startsWith("//")) {
          log.push(`Navigating to ${dest}`);
          location.assign(dest);
          return { ok: true, log };
        }
      } else if (step.type === "back") {
        log.push("Going back to previous page");
        history.back();
        return { ok: true, log };
      } else if (step.type === "click") {
        const res = await clickSafe(step.target);
        log.push(res.message || res.error);
        if (res.stoppedBeforeSubmit) return { ok: true, stoppedBeforeSubmit: true, log };
      } else if (step.type === "fill") {
        const res = await fillField(step.target, step.value);
        log.push(res.ok ? `Filled "${res.label}"` : res.error);
      } else if (step.type === "stop_before_submit") {
        const el = findElement(step.target);
        if (el) {
          const label = elementLabel(el);
          showSpotlight(el, step.banner || `Ready for your review — click "${label}"`, { submitStop: true });
          log.push(`Stopped right before "${label}" for human review`);
          return { ok: true, stoppedBeforeSubmit: true, submitLabel: label, log };
        }
      }
    }
    return { ok: true, stoppedBeforeSubmit: false, log };
  }

  // Survive ASP.NET WebForms UpdatePanel partial postbacks & Obsidian Vue DOM swaps
  let domNotifyTimer = null;
  function notifyDomChanged() {
    clearTimeout(domNotifyTimer);
    domNotifyTimer = setTimeout(() => {
      window.dispatchEvent(new CustomEvent("hearth:dom-updated", { detail: extractRockContext() }));
    }, 180);
  }

  function bindWebFormsHook() {
    try {
      const prm = window.Sys?.WebForms?.PageRequestManager?.getInstance?.();
      if (prm && !prm.__hearthBound) {
        prm.__hearthBound = true;
        prm.add_endRequest(() => {
          clearSpotlight();
          notifyDomChanged();
        });
      }
    } catch {}
  }

  bindWebFormsHook();
  window.addEventListener("load", bindWebFormsHook);
  window.addEventListener("popstate", notifyDomChanged);
  window.addEventListener("hashchange", notifyDomChanged);

  try {
    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.target && m.target.id === "hearth-root") continue;
        if (m.addedNodes.length || m.removedNodes.length) {
          notifyDomChanged();
          break;
        }
      }
    });
    if (document.body) {
      mo.observe(document.body, { childList: true, subtree: true });
    }
  } catch {}

  window.__HEARTH_DRIVER__ = {
    extractRockContext,
    inspectPage,
    clickSafe,
    fillField,
    runPlan,
    clearSpotlight,
    showSpotlight,
  };
})();
