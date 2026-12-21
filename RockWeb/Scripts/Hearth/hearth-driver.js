// Hearth Production DOM Co-Browsing & Guided Cursor Driver for Rock RMS v19.4.4
// Inspects real Rock WebForms & Obsidian Vue 3 pages, extracts Rock PageId/PersonId/WorkflowId/ConnectionRequestId,
// glides a visible Hearth cursor from the chat action bubble to controls (auto-dodging the drawer if obscured),
// highlights controls in cyan, clicks into inputs before typing, navigates/goes back with instant progress feedback,
// supports an Instant/Fast mode toggle, and ALWAYS hard-stops right before Save/Submit/Send/Delete.
(() => {
  // Inside same-origin Rock modal iframes (Child Pages, Page Properties, Block Configuration, Page Zones),
  // never install a second driver/overlay. Instead notify the single top-window Hearth driver so it can index and drive this modal.
  let isSubframe = false;
  try {
    isSubframe = window.self !== window.top;
  } catch {
    isSubframe = true;
  }
  if (isSubframe) {
    const pingTop = () => {
      try {
        window.top?.__HEARTH_DRIVER__?.notifyModalFrameChanged?.();
      } catch {}
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", pingTop, { once: true });
    } else {
      pingTop();
    }
    window.addEventListener("load", pingTop);
    window.addEventListener("pagehide", pingTop);
    try {
      const bindIframePrm = () => {
        try {
          const prm = window.Sys?.WebForms?.PageRequestManager?.getInstance?.();
          if (prm && !prm.__hearthFrameBound) {
            prm.__hearthFrameBound = true;
            prm.add_endRequest(pingTop);
          }
        } catch {}
      };
      bindIframePrm();
      window.addEventListener("load", bindIframePrm);
      if (document.body && typeof MutationObserver === "function") {
        let moTimer = null;
        const fmo = new MutationObserver(() => {
          clearTimeout(moTimer);
          moTimer = setTimeout(pingTop, 120);
        });
        fmo.observe(document.body, { childList: true, subtree: true });
      }
    } catch {}
    return;
  }

  if (window.__HEARTH_DRIVER__) return;

  const POSITIVE_COMMIT_RE = /\b(save|submit|send|queue|publish|approve|confirm|merge|finish|complete)\b/i;
  const DESTRUCTIVE_SUBMIT_RE = /\b(delete|remove|destroy|archive|reset)\b/i;
  const SUBMIT_GUARD_RE = /\b(save|submit|send|queue|delete|remove|destroy|publish|approve|archive|reset|confirm|merge|finish|complete)\b/i;
  const POSTBACK_SUBMIT_RE = /(?:__doPostBack|WebForm_DoPostBackWithOptions)\s*\([^)]{0,220}(save|submit|send|delete|remove|approve|confirm|publish|merge|finish|complete)/i;
  const WEBFORMS_SUBMIT_ID_RE = /(^|[_\-$])(btn|lb|lnk)(Save|Submit|Send|Delete|Remove|Approve|Confirm|Publish|Merge|Reset)/i;
  const SENSITIVE_FIELD_RE = /(password|passwd|secret|api[\s_-]*key|token|ssn|social\s*security|routing|account\s*number|card\s*number|cvv|giving|tithe|donation|contribution|bgc|background\s*check|ministrysafe|checkr|pastoral|counseling|benevolence|salary|\bhr\b|confidential)/i;
  const SENSITIVE_QUERY_PARAM_RE = /(token|key|secret|password|passwd|auth|sig|signature|code|session|cookie|ssn|rckipid)/i;
  const BUTTON_SELECTOR =
    "button, a.btn, input[type='submit'], input[type='button'], input[type='reset'], [role='button'], .nav-tabs a, [role='tab'], " +
    "a.picker-label, a.dropdown-toggle, a[href^='javascript:'], a[onclick], .btn-toggle a, .btn-group a, " +
    "a.action, a.grid-action, a.rock-bookmark, a.numberincrement-up, a.numberincrement-down, label.btn, [role='menuitem']";
  const INPUT_SELECTOR =
    "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='reset']):not([type='image']):not([type='file']), textarea, select, " +
    "[contenteditable='true'], [contenteditable=''], [contenteditable='plaintext-only'], [role='textbox'], " +
    ".ant-select, [role='combobox'], [role='listbox'], [role='switch'], [role='checkbox'], [role='radio'], [role='slider'], [role='spinbutton'], " +
    ".ace_editor, .monaco-editor, .CodeMirror, iframe.cke_wysiwyg_frame, iframe[id*='mce']";
  const INTERACTIVE_ANCESTOR_SELECTOR = "button, a, input, label, [role='button'], [role='tab'], [role='menuitem'], [role='switch']";
  const FIND_CANDIDATE_SELECTOR = `${BUTTON_SELECTOR}, a[href], ${INPUT_SELECTOR}`;
  const STORAGE_GUIDED_KEY = "passion.hearth.guidedMotion.v1";
  const STORAGE_ROUTE_CACHE_KEY = "passion.hearth.routeCache.v1";
  const STORAGE_PENDING_NAV_KEY = "passion.hearth.pendingNav.v1";
  const STORAGE_ACTIVITY_KEY = "passion.hearth.userActivity.v1";
  let fencedRoutePrefixes = ["/giving", "/finance", "/checkin", "/check-in"];
  let cachedPageIndex = null;
  let navProgressTimer = null;
  let activeSubmitStopEl = null;
  let activeSubmitStopLabel = "";
  let activeSpotlightEl = null;

  function loadUserActivity() {
    try {
      const raw = sessionStorage.getItem(STORAGE_ACTIVITY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function clearUserActivity() {
    try {
      sessionStorage.removeItem(STORAGE_ACTIVITY_KEY);
    } catch {}
  }

  function recordUserActivity(entry) {
    try {
      const curRoute = redactUrlString(location.pathname + location.search);
      if (isFencedRoute(curRoute)) return null;
      const item = {
        ts: Date.now(),
        type: String(entry.type || "action").slice(0, 16),
        route: curRoute.slice(0, 140),
        label: String(entry.label || "").replace(/\s+/g, " ").trim().slice(0, 64),
        detail: entry.detail ? String(entry.detail).replace(/\s+/g, " ").trim().slice(0, 64) : undefined,
        submitGuarded: entry.submitGuarded ? true : undefined,
        confirmedSubmit: entry.confirmedSubmit ? true : undefined,
        dismissedSubmit: entry.dismissedSubmit ? true : undefined,
        dismissedSubmitLabel: entry.dismissedSubmitLabel
          ? String(entry.dismissedSubmitLabel).replace(/\s+/g, " ").trim().slice(0, 64)
          : undefined,
      };
      const list = loadUserActivity();
      const prev = list[list.length - 1];
      // Coalesce identical consecutive visit/edit events within 2s
      if (
        prev &&
        prev.type === item.type &&
        prev.route === item.route &&
        prev.label === item.label &&
        item.ts - prev.ts < 2000 &&
        !item.confirmedSubmit &&
        !item.dismissedSubmit
      ) {
        list[list.length - 1] = item;
      } else {
        list.push(item);
      }
      sessionStorage.setItem(STORAGE_ACTIVITY_KEY, JSON.stringify(list.slice(-16)));
      window.dispatchEvent(new CustomEvent("hearth:user-action", { detail: item }));
      return item;
    } catch {
      return null;
    }
  }

  function getRecentActivity() {
    const now = Date.now();
    return loadUserActivity()
      .filter((e) => e && !isFencedRoute(e.route))
      .slice(-10)
      .map((e) => ({
        type: e.type,
        route: e.route,
        label: e.label,
        detail: e.detail,
        submitGuarded: e.submitGuarded,
        confirmedSubmit: e.confirmedSubmit,
        dismissedSubmit: e.dismissedSubmit,
        dismissedSubmitLabel: e.dismissedSubmitLabel,
        ageSec: Math.max(0, Math.round((now - (Number(e.ts) || now)) / 1000)),
      }));
  }

  function loadRouteCache() {
    try {
      const raw = sessionStorage.getItem(STORAGE_ROUTE_CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function rememberPersonRoute(name, route) {
    try {
      const cleanName = String(name || "").replace(/\s+/g, " ").trim();
      const cleanRoute = String(route || "").trim();
      if (!cleanName || cleanName.length < 2 || !/^\/Person\/\d+$/i.test(cleanRoute)) return;
      if (isFencedRoute(cleanRoute)) return;
      const list = loadRouteCache().filter((e) => e.route.toLowerCase() !== cleanRoute.toLowerCase());
      list.unshift({ name: cleanName.slice(0, 80), route: cleanRoute, ts: Date.now() });
      sessionStorage.setItem(STORAGE_ROUTE_CACHE_KEY, JSON.stringify(list.slice(0, 40)));
    } catch {}
  }

  function lookupCachedOrPagePerson(query) {
    const q = String(query || "").replace(/\s+/g, " ").trim().toLowerCase();
    if (!q || q.length < 2) return null;
    const tokens = q.split(" ").filter(Boolean);
    const matchesName = (full) => {
      const low = String(full || "").trim().toLowerCase();
      if (!low) return false;
      if (low === q) return true;
      const words = low.split(/\s+/);
      return tokens.every((tok) => words.some((w) => w.startsWith(tok)));
    };

    // 1. Check visible /Person/<id> links on the current screen first (0ms, zero network)
    const linkMatches = new Map();
    document.querySelectorAll("a[href*='/Person/'], a[href*='/person/']").forEach((a) => {
      const rawHref = (a.getAttribute("href") || "").trim();
      const m = rawHref.match(/^\/Person\/(\d+)(?:[/?#]|$)/i);
      if (!m) return;
      const lbl = (a.textContent || "").replace(/\s+/g, " ").trim();
      if (lbl && matchesName(lbl)) {
        const dest = `/Person/${m[1]}`;
        if (!linkMatches.has(dest)) linkMatches.set(dest, { name: lbl, route: dest });
      }
    });
    if (linkMatches.size === 1) return [...linkMatches.values()][0];

    // 2. Check tab-scoped sessionStorage recent people cache (0ms, zero network on repeat visits)
    const cacheMatches = loadRouteCache().filter((e) => matchesName(e.name));
    if (cacheMatches.length === 1) return cacheMatches[0];
    return null;
  }

  function recordCurrentPersonIfApplicable() {
    try {
      const m = location.pathname.match(/^\/Person\/(\d+)$/i);
      if (!m) return;
      const titlePart = String(document.title || "").split("|")[0].trim();
      const h1 = document.querySelector("h1, .page-title")?.textContent?.replace(/\s+/g, " ").trim() || "";
      const name = h1 && !/person\s+profile|edit\s+person/i.test(h1) ? h1 : titlePart;
      if (name && !/^(rock|connect|home|login|person)$/i.test(name)) {
        rememberPersonRoute(name, `/Person/${m[1]}`);
      }
    } catch {}
  }

  function completePendingNavArrival() {
    try {
      const raw = sessionStorage.getItem(STORAGE_PENDING_NAV_KEY);
      if (!raw) return;
      sessionStorage.removeItem(STORAGE_PENDING_NAV_KEY);
      const nav = JSON.parse(raw);
      if (!nav || !nav.startedAt || Date.now() - nav.startedAt > 60000) return;
      const bar = document.createElement("div");
      bar.className = "hearth-nav-bar";
      bar.dataset.hearthOverlay = "1";
      bar.style.width = "88%";
      bar.style.transition = "width 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 280ms ease";
      document.body.appendChild(bar);
      requestAnimationFrame(() => {
        bar.style.width = "100%";
        setTimeout(() => {
          bar.style.opacity = "0";
          setTimeout(() => bar.remove(), 300);
        }, 260);
      });
    } catch {}
  }

  function setFencedRoutes(prefixes) {
    if (Array.isArray(prefixes) && prefixes.length) {
      fencedRoutePrefixes = prefixes.map((p) => String(p || "").toLowerCase()).filter(Boolean);
    }
  }

  function isFencedRoute(route) {
    let cur = String(route || "").trim();
    if (!cur) return false;
    // Iteratively decode percent-encoding up to 3 passes so /%67iving or /%2567iving never bypasses the fence;
    // fail closed if pass 0 is malformed, and stop cleanly if pass >= 1 hits a literal decoded '%' (e.g., ?q=100%25 -> 100%).
    for (let pass = 0; pass < 3; pass++) {
      const lower = cur.toLowerCase();
      if (fencedRoutePrefixes.some((p) => lower.includes(p))) return true;
      let decoded;
      try {
        decoded = decodeURIComponent(cur);
      } catch {
        if (pass === 0) return true;
        break;
      }
      if (decoded === cur) break;
      cur = decoded;
    }
    const finalLower = cur.toLowerCase();
    return fencedRoutePrefixes.some((p) => finalLower.includes(p));
  }

  function redactQueryString(rawQuery) {
    const q = String(rawQuery || "");
    if (!q) return "";
    const leading = q.startsWith("?") ? "?" : "";
    const body = leading ? q.slice(1) : q;
    if (!body) return leading;
    const parts = body.split("&").map((pair) => {
      const eq = pair.indexOf("=");
      if (eq < 0) return pair;
      const k = pair.slice(0, eq);
      let decodedKey = k;
      try {
        decodedKey = decodeURIComponent(k);
      } catch {}
      if (SENSITIVE_QUERY_PARAM_RE.test(decodedKey)) {
        return `${k}=[REDACTED]`;
      }
      return pair;
    });
    return leading + parts.join("&");
  }

  function redactUrlString(rawUrl) {
    const s = String(rawUrl || "");
    if (!s) return "";
    try {
      const isRelative = s.startsWith("/");
      const u = new URL(s, location.origin);
      const safeSearch = redactQueryString(u.search);
      let safeHash = u.hash || "";
      if (safeHash && safeHash.includes("=")) {
        safeHash = "#" + redactQueryString(safeHash.slice(1));
      }
      if (isRelative) {
        return `${u.pathname}${safeSearch}${safeHash}`;
      }
      return `${u.origin}${u.pathname}${safeSearch}${safeHash}`;
    } catch {
      return s.replace(/([?&#][^=&#\s]*(?:token|key|secret|password|passwd|auth|sig|signature|code|session|cookie|ssn|rckipid)[^=&#\s]*)=([^&#\s]*)/gi, "$1=[REDACTED]");
    }
  }

  function isGuidedMotionEnabled() {
    try {
      const saved = localStorage.getItem(STORAGE_GUIDED_KEY);
      if (saved === "0") return false;
      if (saved === "1") return true;
    } catch {}
    try {
      if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return false;
      }
    } catch {}
    return true;
  }

  function setGuidedMotionEnabled(val) {
    try {
      localStorage.setItem(STORAGE_GUIDED_KEY, val ? "1" : "0");
    } catch {}
    window.dispatchEvent(new CustomEvent("hearth:motion-changed", { detail: { guided: !!val } }));
    return !!val;
  }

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
      animation: hearthRingPop 260ms cubic-bezier(0.34, 1.4, 0.64, 1) both;
    }
    .hearth-spotlight-ring.submit-stop {
      border-color: #f97316;
      box-shadow: 0 0 0 4px rgba(249, 115, 22, 0.22), 0 8px 26px -4px rgba(249, 115, 22, 0.45);
      animation: hearthSubmitPulse 1.8s ease-in-out infinite;
    }
    .hearth-spotlight-tag {
      position: absolute;
      top: calc(100% + 10px);
      left: 0;
      white-space: nowrap;
      padding: 5px 10px;
      border-radius: 999px;
      background: #1c1a17;
      color: #ffffff;
      font: 700 11px/1.15 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif;
      letter-spacing: 0.02em;
      box-shadow: 0 6px 16px -4px rgba(0, 0, 0, 0.35);
      display: inline-flex;
      align-items: center;
      pointer-events: auto;
    }
    .hearth-spotlight-dismiss {
      width: 0;
      height: 16px;
      margin-left: 0;
      opacity: 0;
      overflow: hidden;
      pointer-events: none;
      border: 0;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.2);
      color: #ffffff;
      font: 700 11px/1 -apple-system, sans-serif;
      display: inline-grid;
      place-items: center;
      cursor: pointer;
      padding: 0;
      transition: width 160ms ease, opacity 140ms ease, margin-left 160ms ease, background-color 140ms ease;
    }
    .hearth-spotlight-tag:hover .hearth-spotlight-dismiss,
    .hearth-spotlight-tag:focus-within .hearth-spotlight-dismiss {
      width: 16px;
      margin-left: 6px;
      opacity: 1;
      pointer-events: auto;
    }
    .hearth-spotlight-dismiss:hover { background: rgba(255, 255, 255, 0.36); }
    .hearth-spotlight-ring.submit-stop .hearth-spotlight-tag {
      background: #f97316;
      color: #ffffff;
      gap: 5px;
    }
    .hearth-spotlight-shield {
      width: 15px;
      height: 15px;
      object-fit: contain;
      flex: none;
      filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.25));
    }
    .hearth-field-filled {
      outline: 2px solid #00ceff !important;
      outline-offset: 1px !important;
      background-color: rgba(0, 206, 255, 0.06) !important;
      transition: background-color 400ms ease, outline-color 400ms ease;
    }
    .hearth-cursor {
      position: fixed;
      top: 0;
      left: 0;
      z-index: 99995;
      pointer-events: none;
      display: flex;
      align-items: flex-start;
      gap: 6px;
      opacity: 0;
      will-change: transform, opacity;
      transition: opacity 200ms ease;
    }
    .hearth-cursor.visible { opacity: 1; }
    .hearth-cursor.pill-hidden .hearth-cursor-pill { display: none; }
    .hearth-cursor-svg {
      width: 24px;
      height: 24px;
      filter: drop-shadow(0 4px 10px rgba(28, 26, 23, 0.35));
      transition: transform 120ms cubic-bezier(0.32, 0.72, 0, 1);
      transform-origin: 4px 4px;
    }
    .hearth-cursor.pressing .hearth-cursor-svg { transform: scale(0.84); }
    .hearth-cursor-pill {
      margin-top: 14px;
      padding: 4px 9px;
      border-radius: 999px;
      background: rgba(28, 26, 23, 0.92);
      color: #fdfbf7;
      border: 1px solid rgba(255, 255, 255, 0.16);
      font: 600 11px/1.15 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif;
      letter-spacing: 0.01em;
      white-space: nowrap;
      box-shadow: 0 8px 20px -6px rgba(28, 26, 23, 0.45);
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .hearth-cursor-pill::before {
      content: "";
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #00ceff;
    }
    .hearth-cursor.submit-stop .hearth-cursor-pill {
      background: #f97316;
      border-color: rgba(255, 255, 255, 0.3);
    }
    .hearth-cursor.submit-stop .hearth-cursor-pill::before { background: #ffffff; }
    .hearth-click-ripple {
      position: fixed;
      width: 18px;
      height: 18px;
      margin-left: -9px;
      margin-top: -9px;
      border-radius: 50%;
      border: 2px solid #00ceff;
      background: rgba(0, 206, 255, 0.24);
      z-index: 99994;
      pointer-events: none;
      animation: hearthRipple 480ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    .hearth-nav-bar {
      position: fixed;
      top: 0;
      left: 0;
      height: 3px;
      width: 0%;
      z-index: 2147483005;
      background: linear-gradient(90deg, #f97316, #00ceff);
      box-shadow: 0 0 12px rgba(0, 206, 255, 0.65);
      pointer-events: none;
      transition: width 1.6s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .hearth-nav-toast {
      position: fixed;
      top: 14px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 2147483005;
      padding: 8px 14px;
      border-radius: 999px;
      background: rgba(28, 26, 23, 0.94);
      color: #fdfbf7;
      border: 1px solid rgba(255, 255, 255, 0.16);
      font: 600 12px/1.2 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif;
      box-shadow: 0 14px 32px -10px rgba(28, 26, 23, 0.55);
      display: inline-flex;
      align-items: center;
      gap: 8px;
      pointer-events: none;
      animation: hearthRingPop 220ms cubic-bezier(0.34, 1.4, 0.64, 1) both;
    }
    .hearth-nav-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #00ceff;
      animation: hearthSubmitPulse 1.2s ease-in-out infinite;
    }
    @keyframes hearthRingPop {
      from { opacity: 0; transform: scale(0.95); }
      to { opacity: 1; transform: scale(1); }
    }
    @keyframes hearthRipple {
      0% { opacity: 0.95; transform: scale(0.5); }
      100% { opacity: 0; transform: scale(3.1); }
    }
    @keyframes hearthSubmitPulse {
      0%, 100% { box-shadow: 0 0 0 4px rgba(249, 115, 22, 0.24), 0 8px 24px -4px rgba(249, 115, 22, 0.42); }
      50% { box-shadow: 0 0 0 8px rgba(249, 115, 22, 0.12), 0 10px 30px -4px rgba(249, 115, 22, 0.55); }
    }
  `;
  document.head.appendChild(style);

  let activeRing = null;
  let stopBeaconCleanup = null;
  let cursorEl = null;
  let cursorPos = null;
  let cursorHideTimer = null;
  let dodgeRestoreTimer = null;
  let activePlanId = 0;
  let activePlanRunning = false;

  function ensureCursor() {
    if (cursorEl && document.body.contains(cursorEl)) return cursorEl;
    const el = document.createElement("div");
    el.className = "hearth-cursor";
    el.dataset.hearthOverlay = "1";
    el.innerHTML = `
      <svg class="hearth-cursor-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M4.5 3.2L19.4 10.7C20.2 11.1 20.1 12.3 19.2 12.6L13.1 14.3L10.3 20C9.9 20.8 8.7 20.7 8.4 19.8L3.7 4.4C3.5 3.6 3.9 2.9 4.5 3.2Z" fill="#1c1a17" stroke="#ffffff" stroke-width="1.7" stroke-linejoin="round"/>
      </svg>
      <span class="hearth-cursor-pill">Hearth</span>
    `;
    document.body.appendChild(el);
    cursorEl = el;
    return el;
  }

  function getDrawerActionOrigin() {
    try {
      const host = document.getElementById("hearth-root");
      const sr = host?.shadowRoot;
      if (sr) {
        const logs = sr.querySelectorAll(".cobrowse-log, .msg.hearth");
        const last = logs[logs.length - 1];
        if (last) {
          const r = last.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            return { x: r.left + 22, y: r.top + Math.min(28, r.height / 2) };
          }
        }
        const drawer = sr.getElementById("hearth-drawer");
        if (drawer) {
          const r = drawer.getBoundingClientRect();
          if (r.width > 0) return { x: r.left + 24, y: r.top + r.height * 0.65 };
        }
      }
    } catch {}
    return { x: Math.max(60, window.innerWidth - 460), y: Math.max(80, window.innerHeight * 0.6) };
  }

  function getDrawerRect() {
    try {
      const sr = document.getElementById("hearth-root")?.shadowRoot;
      const drawer = sr?.getElementById("hearth-drawer");
      if (!drawer || drawer.classList.contains("closed")) return null;
      const r = drawer.getBoundingClientRect();
      return r.width > 0 ? r : null;
    } catch {
      return null;
    }
  }

  async function ensureElementUnobstructed(el) {
    if (!el || !el.getBoundingClientRect) return;
    const guided = isGuidedMotionEnabled();
    el.scrollIntoView({ behavior: guided ? "smooth" : "auto", block: "center", inline: "center" });
    if (guided) await sleep(120);

    const drawerRect = getDrawerRect();
    if (!drawerRect) return;
    const r = getViewportRect(el);
    const pad = 20;
    const overlaps =
      r.right + pad > drawerRect.left &&
      r.left - pad < drawerRect.right &&
      r.bottom + pad > drawerRect.top &&
      r.top - pad < drawerRect.bottom;

    if (!overlaps) return;

    clearTimeout(dodgeRestoreTimer);
    const drawerOnRight = drawerRect.left > window.innerWidth / 2;
    const targetSide = drawerOnRight ? "left" : "right";
    window.dispatchEvent(new CustomEvent("hearth:dock-side", { detail: { side: targetSide, reason: "auto-dodge" } }));
    if (guided) await sleep(180);
  }

  function resetDrawerDodge() {
    window.dispatchEvent(new CustomEvent("hearth:dock-side", { detail: { side: "right", reason: "restore" } }));
  }

  function setCursorLabel(label, submitStop = false) {
    const cur = ensureCursor();
    cur.classList.toggle("submit-stop", !!submitStop);
    const pill = cur.querySelector(".hearth-cursor-pill");
    if (pill) pill.textContent = label || "Hearth";
  }

  function hideCursorSoon(ms = 1100) {
    clearTimeout(cursorHideTimer);
    cursorHideTimer = setTimeout(() => {
      if (cursorEl) cursorEl.classList.remove("visible");
      cursorPos = null;
    }, ms);
  }

  function spawnClickRipple(x, y) {
    if (!isGuidedMotionEnabled()) return;
    const r = document.createElement("div");
    r.className = "hearth-click-ripple";
    r.dataset.hearthOverlay = "1";
    r.style.left = `${x}px`;
    r.style.top = `${y}px`;
    document.body.appendChild(r);
    setTimeout(() => r.remove(), 520);
  }

  function getBottomRightPoint(rect, insetX = 6, insetY = 5) {
    return {
      x: Math.max(rect.left + 8, rect.right - insetX),
      y: Math.max(rect.top + 8, rect.bottom - insetY),
    };
  }

  async function glideCursorTo(x, y, label, { submitStop = false, durationMs = 280, hidePill = false } = {}) {
    if (!isGuidedMotionEnabled()) return;
    clearTimeout(cursorHideTimer);
    const cur = ensureCursor();
    cur.classList.toggle("pill-hidden", !!hidePill);
    setCursorLabel(label, submitStop);

    const start = cursorPos || getDrawerActionOrigin();
    const dx = x - start.x;
    const dy = y - start.y;
    const dist = Math.hypot(dx, dy);
    const dur = Math.max(150, Math.min(360, Math.round(durationMs * Math.min(1.2, Math.max(0.55, dist / 460)))));

    const cx = (start.x + x) / 2;
    const cy = (start.y + y) / 2 - Math.min(72, Math.max(20, dist * 0.12));

    cur.style.transform = `translate3d(${start.x}px, ${start.y}px, 0)`;
    cur.classList.add("visible");

    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        cur.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
        cursorPos = { x, y };
        resolve();
      };
      // Wall-clock fallback prevents background tabs (throttled rAF) from hanging runPlan
      const fallbackTimer = setTimeout(finish, dur + 200);
      const t0 = performance.now();
      const step = (now) => {
        if (done) return;
        const raw = Math.min(1, (now - t0) / dur);
        const t = raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
        const omt = 1 - t;
        const px = omt * omt * start.x + 2 * omt * t * cx + t * t * x;
        const py = omt * omt * start.y + 2 * omt * t * cy + t * t * y;
        cur.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`;
        if (raw < 1) {
          requestAnimationFrame(step);
        } else {
          clearTimeout(fallbackTimer);
          finish();
        }
      };
      requestAnimationFrame(step);
    });
  }

  async function animateClickAt(x, y) {
    if (!isGuidedMotionEnabled()) return;
    const cur = ensureCursor();
    cur.classList.add("pressing");
    spawnClickRipple(x, y);
    await sleep(75);
    cur.classList.remove("pressing");
    await sleep(45);
  }

  function showNavigationProgress(label, destRoute = null) {
    try {
      clearTimeout(navProgressTimer);
      navProgressTimer = null;
      document.querySelectorAll(".hearth-nav-bar, .hearth-nav-toast").forEach((n) => n.remove());
      const startedAt = Date.now();
      if (destRoute) {
        try {
          sessionStorage.setItem(STORAGE_PENDING_NAV_KEY, JSON.stringify({ route: destRoute, label, startedAt }));
        } catch {}
      }

      const bar = document.createElement("div");
      bar.className = "hearth-nav-bar";
      bar.dataset.hearthOverlay = "1";
      bar.style.transition = "width 280ms cubic-bezier(0.22, 1, 0.36, 1)";
      bar.style.width = "18%";
      document.body.appendChild(bar);
      requestAnimationFrame(() => {
        bar.style.width = "42%";
      });

      const toast = document.createElement("div");
      toast.className = "hearth-nav-toast";
      toast.dataset.hearthOverlay = "1";
      const dot = document.createElement("span");
      dot.className = "hearth-nav-dot";
      const txt = document.createElement("span");
      txt.textContent = label;
      const elapsed = document.createElement("span");
      elapsed.style.opacity = "0.72";
      elapsed.style.fontVariantNumeric = "tabular-nums";
      elapsed.textContent = "0.0s";
      toast.appendChild(dot);
      toast.appendChild(txt);
      toast.appendChild(elapsed);
      document.body.appendChild(toast);

      // Asymptotic bar creep + live 100ms elapsed timer (self-scheduling timeout, zero setInterval leaks)
      const tick = () => {
        if (!bar.isConnected) {
          navProgressTimer = null;
          return;
        }
        const secs = (Date.now() - startedAt) / 1000;
        const pct = Math.min(94, 42 + 52 * (1 - Math.exp(-secs / 4.5)));
        bar.style.width = `${pct.toFixed(1)}%`;
        elapsed.textContent = secs >= 1.2 ? `CONNECT loading · ${secs.toFixed(1)}s` : `${secs.toFixed(1)}s`;
        if (secs >= 45) {
          navProgressTimer = null;
          bar.remove();
          toast.remove();
          return;
        }
        navProgressTimer = setTimeout(tick, 100);
      };
      navProgressTimer = setTimeout(tick, 100);
    } catch {}
  }

  const boundFrameDocs = new WeakSet();
  const markedFilledEls = new Set();

  function getVisibleModalFrames() {
    const out = [];
    for (const frame of document.querySelectorAll("iframe")) {
      if (frame.closest("#hearth-root") || frame.closest("[data-hearth-overlay]")) continue;
      if (frame.classList.contains("cke_wysiwyg_frame") || /mce|tiny|cke|editor/i.test(`${frame.id} ${frame.className}`)) continue;
      const cs = getComputedStyle(frame);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) <= 0.01) continue;
      const fr = frame.getBoundingClientRect();
      if (!Number.isFinite(fr.width) || !Number.isFinite(fr.height) || fr.width < 120 || fr.height < 80) continue;
      try {
        const doc = frame.contentDocument;
        const win = frame.contentWindow;
        if (!doc || !doc.body || !win || doc.readyState === "uninitialized") continue;
        out.push({ frame, doc, win });
      } catch {}
    }
    return out;
  }

  function getActiveSearchRoots() {
    const frames = getVisibleModalFrames();
    return [...frames.map((f) => f.doc), document];
  }

  function getViewportRect(el) {
    if (!el || !el.getBoundingClientRect) return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    const r = el.getBoundingClientRect();
    const ownerWin = el.ownerDocument?.defaultView;
    if (!ownerWin || ownerWin === window) return r;
    let frameEl = null;
    try {
      frameEl = ownerWin.frameElement;
    } catch {}
    if (!frameEl || !frameEl.getBoundingClientRect) return r;
    const fr = frameEl.getBoundingClientRect();
    return {
      left: fr.left + r.left,
      top: fr.top + r.top,
      right: fr.left + r.right,
      bottom: fr.top + r.bottom,
      width: r.width,
      height: r.height,
    };
  }

  function ensureFrameFieldHighlightStyle(doc) {
    if (!doc || doc === document || !doc.head) return;
    if (doc.getElementById("hearth-frame-field-style")) return;
    try {
      const st = doc.createElement("style");
      st.id = "hearth-frame-field-style";
      st.dataset.hearthOverlay = "1";
      st.textContent =
        ".hearth-field-filled{outline:2px solid #00ceff !important;outline-offset:1px !important;background-color:rgba(0,206,255,0.06) !important;transition:background-color 400ms ease,outline-color 400ms ease;}";
      doc.head.appendChild(st);
    } catch {}
  }

  function isElementVisibleInOwnDoc(el) {
    const doc = el?.ownerDocument;
    const win = doc?.defaultView;
    if (!el || el.nodeType !== 1 || !doc || !doc.body || !win || !el.isConnected || !doc.body.contains(el)) return false;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
    if (typeof el.getClientRects === "function" && el.getClientRects().length === 0) return false;
    const r = el.getBoundingClientRect();
    if (!Number.isFinite(r.width) || !Number.isFinite(r.height) || r.width < 2 || r.height < 2) return false;
    let cur = el;
    while (cur && cur !== doc.body && cur.nodeType === 1) {
      if (cur.hidden || cur.getAttribute("aria-hidden") === "true") return false;
      const cs = win.getComputedStyle(cur);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") return false;
      const op = parseFloat(cs.opacity);
      if (Number.isFinite(op) && op <= 0.01) return false;
      if (
        cur !== el &&
        (cs.overflow === "hidden" ||
          cs.overflowY === "hidden" ||
          cs.overflowX === "hidden" ||
          cs.overflow === "clip" ||
          cs.overflowY === "clip")
      ) {
        const cr = cur.getBoundingClientRect();
        if (cr.width < 2 || cr.height < 2) return false;
      }
      cur = cur.parentElement;
    }
    return true;
  }

  function isSpotlightTargetAlive(el) {
    if (!isElementVisibleInOwnDoc(el)) return false;
    const ownerWin = el.ownerDocument?.defaultView;
    if (ownerWin && ownerWin !== window) {
      let frameEl = null;
      try {
        frameEl = ownerWin.frameElement;
      } catch {}
      if (!frameEl || !isElementVisibleInOwnDoc(frameEl)) return false;
    }
    return true;
  }

  function clearFilledHighlights() {
    for (const el of markedFilledEls) {
      try {
        el.classList.remove("hearth-field-filled");
      } catch {}
    }
    markedFilledEls.clear();
    for (const root of getActiveSearchRoots()) {
      root.querySelectorAll(".hearth-field-filled").forEach((n) => n.classList.remove("hearth-field-filled"));
    }
  }

  function clearSpotlight({ clearFilled = !activePlanRunning, hideCursor = false, reason = null } = {}) {
    const wasShield = !!activeSubmitStopEl;
    const prevSubmitLabel = activeSubmitStopLabel;
    if (activeRing) {
      activeRing.remove();
      activeRing = null;
    }
    activeSpotlightEl = null;
    activeSubmitStopEl = null;
    activeSubmitStopLabel = "";
    if (stopBeaconCleanup) {
      stopBeaconCleanup();
      stopBeaconCleanup = null;
    }
    if (clearFilled) {
      clearFilledHighlights();
    }
    if (hideCursor) {
      clearTimeout(cursorHideTimer);
      if (cursorEl) cursorEl.classList.remove("visible");
    }
    if (wasShield) {
      window.dispatchEvent(new CustomEvent("hearth:presence", { detail: { mood: "idle" } }));
      if (reason && prevSubmitLabel) {
        recordUserActivity({
          type: "dismiss",
          label: prevSubmitLabel,
          detail: reason,
          dismissedSubmit: true,
          dismissedSubmitLabel: prevSubmitLabel,
        });
      }
    }
  }

  function reconcileActiveOverlays(reason = "control closed") {
    if (activePlanRunning) return;
    if (activeRing && activeSpotlightEl && !isSpotlightTargetAlive(activeSpotlightEl)) {
      clearSpotlight({ clearFilled: true, hideCursor: true, reason });
      notifyDomChanged();
      return;
    }
    for (const root of getActiveSearchRoots()) {
      root.querySelectorAll(".hearth-field-filled").forEach((n) => {
        if (!isSpotlightTargetAlive(n)) n.classList.remove("hearth-field-filled");
      });
    }
  }

  function dismissAllHelpers({ silent = true, reason = null } = {}) {
    const wasRunning = activePlanRunning;
    activePlanId++;
    activePlanRunning = false;
    clearTimeout(cursorHideTimer);
    clearTimeout(dodgeRestoreTimer);
    clearTimeout(navProgressTimer);
    navProgressTimer = null;
    clearSpotlight({
      clearFilled: true,
      hideCursor: true,
      reason: !silent && !wasRunning ? reason || "dismissed highlight" : null,
    });
    cursorPos = null;
    document.querySelectorAll(".hearth-click-ripple, .hearth-nav-bar, .hearth-nav-toast").forEach((n) => n.remove());
  }

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (activeRing || activePlanRunning || (cursorEl && cursorEl.classList.contains("visible"))) {
        dismissAllHelpers({ silent: false, reason: "pressed Escape" });
      }
    }
  });

  function showSpotlight(el, label, { submitStop = false, autoClearMs = 0, showTag = true } = {}) {
    clearSpotlight({ clearFilled: false });
    if (!el || !el.getBoundingClientRect || !isSpotlightTargetAlive(el)) return;

    const ring = document.createElement("div");
    ring.className = "hearth-spotlight-ring" + (submitStop ? " submit-stop" : "");
    ring.dataset.hearthOverlay = "1";

    let tag = null;
    if (showTag && label) {
      // Never stack two tooltips: hide the cursor's floating pill whenever the spotlight displays its own badge
      if (cursorEl) cursorEl.classList.add("pill-hidden");
      tag = document.createElement("div");
      tag.className = "hearth-spotlight-tag";
      if (submitStop) {
        const assetBase = (window.__HEARTH__?.assetBase || "/Scripts/Hearth/assets").replace(/\/+$/, "");
        const assetV = encodeURIComponent(window.__HEARTH__?.version || "1.0.20");
        const shieldImg = document.createElement("img");
        shieldImg.className = "hearth-spotlight-shield";
        shieldImg.alt = "";
        shieldImg.setAttribute("aria-hidden", "true");
        shieldImg.src = `${assetBase}/hearth-shield.webp?v=${assetV}`;
        shieldImg.onerror = () => shieldImg.remove();
        tag.appendChild(shieldImg);
      }
      const lblSpan = document.createElement("span");
      lblSpan.textContent = label;
      const dismissBtn = document.createElement("button");
      dismissBtn.type = "button";
      dismissBtn.className = "hearth-spotlight-dismiss";
      dismissBtn.title = "Dismiss highlight & cursor (Esc)";
      dismissBtn.setAttribute("aria-label", "Dismiss highlight");
      dismissBtn.textContent = "×";
      dismissBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        dismissAllHelpers({ silent: false, reason: "dismissed highlight" });
      });
      tag.appendChild(lblSpan);
      tag.appendChild(dismissBtn);
      ring.appendChild(tag);
    }
    document.body.appendChild(ring);
    activeRing = ring;
    activeSpotlightEl = el;
    activeSubmitStopEl = submitStop ? el : null;
    activeSubmitStopLabel = submitStop ? elementLabel(el) || label || "" : "";
    if (submitStop) {
      window.dispatchEvent(new CustomEvent("hearth:presence", { detail: { mood: "shield" } }));
    }

    const ownerDoc = el.ownerDocument || document;
    const ownerWin = ownerDoc.defaultView || window;
    const inSubframe = ownerDoc !== document;
    let frameEl = null;
    if (inSubframe) {
      try {
        frameEl = ownerWin.frameElement;
      } catch {}
    }

    let rafId = null;
    const place = () => {
      rafId = null;
      if (activeRing !== ring) return;
      if (!isSpotlightTargetAlive(el)) {
        clearSpotlight({
          clearFilled: !activePlanRunning,
          hideCursor: !activePlanRunning,
          reason: !activePlanRunning && submitStop ? "control closed" : null,
        });
        notifyDomChanged();
        return;
      }
      const r = getViewportRect(el);
      ring.style.left = `${Math.max(4, r.left - 4)}px`;
      ring.style.top = `${Math.max(4, r.top - 4)}px`;
      ring.style.width = `${r.width + 8}px`;
      ring.style.height = `${r.height + 8}px`;
      if (tag) {
        const drawerRect = getDrawerRect();
        const rightLimit = drawerRect && drawerRect.left > r.left + 20 ? drawerRect.left - 12 : window.innerWidth - 12;
        const tagW = tag.offsetWidth || 210;
        const nearBottom = window.innerHeight - r.bottom < 54;
        if (nearBottom) {
          tag.style.top = "auto";
          tag.style.bottom = "calc(100% + 10px)";
        } else {
          tag.style.top = "calc(100% + 10px)";
          tag.style.bottom = "auto";
        }
        // Keep the single tooltip clear of BOTH the bottom-right cursor arrow AND the open Hearth drawer
        if (r.left + tagW > rightLimit || (submitStop && isGuidedMotionEnabled())) {
          tag.style.left = "auto";
          tag.style.right = submitStop && isGuidedMotionEnabled() ? "24px" : "0";
        } else {
          tag.style.left = "0";
          tag.style.right = "auto";
        }
      }
    };
    const schedulePlace = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(place);
    };
    place();

    window.addEventListener("scroll", schedulePlace, { passive: true, capture: true });
    window.addEventListener("resize", schedulePlace, { passive: true });
    document.addEventListener("transitionend", schedulePlace, { passive: true, capture: true });
    document.addEventListener("animationend", schedulePlace, { passive: true, capture: true });
    if (inSubframe) {
      ownerWin.addEventListener("scroll", schedulePlace, { passive: true, capture: true });
      ownerDoc.addEventListener("transitionend", schedulePlace, { passive: true, capture: true });
    }

    let ro = null;
    if (typeof ResizeObserver === "function") {
      ro = new ResizeObserver(schedulePlace);
      ro.observe(el);
      if (el.parentElement && el.parentElement !== ownerDoc.body) {
        ro.observe(el.parentElement);
      }
      if (frameEl) ro.observe(frameEl);
    }

    let io = null;
    if (typeof IntersectionObserver === "function") {
      io = new IntersectionObserver(schedulePlace);
      io.observe(el);
    }

    let spotMo = null;
    let frameSpotMo = null;
    if (typeof MutationObserver === "function") {
      const isOverlayNode = (n) =>
        n && n.nodeType === 1 && (n.id === "hearth-root" || n.dataset?.hearthOverlay === "1");
      const moCb = (mutations) => {
        for (const m of mutations) {
          if (isOverlayNode(m.target)) continue;
          if (
            m.type === "attributes" ||
            [...m.addedNodes].some((n) => !isOverlayNode(n)) ||
            [...m.removedNodes].some((n) => !isOverlayNode(n))
          ) {
            schedulePlace();
            break;
          }
        }
      };
      const moOpts = {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["style", "class", "hidden", "aria-hidden", "disabled"],
      };
      if (document.body) {
        spotMo = new MutationObserver(moCb);
        spotMo.observe(document.body, moOpts);
      }
      if (inSubframe && ownerDoc.body) {
        frameSpotMo = new MutationObserver(moCb);
        frameSpotMo.observe(ownerDoc.body, moOpts);
      }
    }

    const onUserClick = () => {
      clearSpotlight({ clearFilled: true, hideCursor: true });
    };
    if (submitStop) el.addEventListener("click", onUserClick, { once: true });

    stopBeaconCleanup = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener("scroll", schedulePlace, { capture: true });
      window.removeEventListener("resize", schedulePlace);
      document.removeEventListener("transitionend", schedulePlace, { capture: true });
      document.removeEventListener("animationend", schedulePlace, { capture: true });
      if (inSubframe) {
        try {
          ownerWin.removeEventListener("scroll", schedulePlace, { capture: true });
          ownerDoc.removeEventListener("transitionend", schedulePlace, { capture: true });
        } catch {}
      }
      if (ro) ro.disconnect();
      if (io) io.disconnect();
      if (spotMo) spotMo.disconnect();
      if (frameSpotMo) frameSpotMo.disconnect();
      if (submitStop) el.removeEventListener("click", onUserClick);
    };

    if (autoClearMs > 0) {
      setTimeout(() => {
        if (activeRing === ring) clearSpotlight({ clearFilled: false });
      }, autoClearMs);
    }
  }

  const ICON_LABEL_MAP = {
    trash: "Delete",
    "trash-o": "Delete",
    "trash-x": "Delete",
    pencil: "Edit",
    edit: "Edit",
    plus: "Add",
    "plus-circle": "Add",
    minus: "Decrease",
    bell: "Reminders",
    bookmark: "Bookmark",
    search: "Search",
    settings: "Settings",
    cog: "Settings",
    "device-floppy": "Save",
    save: "Save",
    send: "Send",
    mail: "Email",
    phone: "Call",
    "x": "Close",
    times: "Close",
    check: "Confirm",
    filter: "Filter",
    refresh: "Refresh",
    download: "Download",
    upload: "Upload",
    copy: "Copy",
    lock: "Security",
    "info-circle": "Info",
    "chevron-down": "Expand",
    "chevron-up": "Collapse",
    "dots-vertical": "More Actions",
    dots: "More Actions",
    "ellipsis-v": "More Actions",
    "ellipsis-h": "More Actions",
    "menu-2": "Menu",
  };

  function isDirectVisible(el) {
    if (!el || el.nodeType !== 1 || el.closest("#hearth-root") || el.closest("[data-hearth-overlay]")) return false;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
    const win = el.ownerDocument?.defaultView;
    if (!win) return false;
    const cs = win.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function findProxyLabelForInput(el) {
    if (!el) return null;
    const wrapping = el.closest("label");
    if (wrapping && isDirectVisible(wrapping)) return wrapping;
    if (el.id) {
      const byFor = (el.ownerDocument || document).querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (byFor && isDirectVisible(byFor)) return byFor;
    }
    return null;
  }

  function findSelectProxyContainer(el) {
    if (!el || el.tagName !== "SELECT") return null;
    let sib = el.nextElementSibling;
    for (let i = 0; i < 3 && sib; i++, sib = sib.nextElementSibling) {
      if (
        (sib.classList.contains("chosen-container") || sib.classList.contains("select2-container")) &&
        isDirectVisible(sib)
      ) {
        return sib;
      }
    }
    return null;
  }

  function getVisualTarget(el) {
    if (!el || el.nodeType !== 1 || el.closest("#hearth-root") || el.closest("[data-hearth-overlay]")) return null;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return null;
    if (isDirectVisible(el)) return el;
    // Rock styled checkboxes/radios (.rock-checkbox-icon, .rock-radio-icon, .custom-control-input switches) hide native <input> behind visible <label>
    if (el.tagName === "INPUT" && (el.type === "checkbox" || el.type === "radio")) {
      return findProxyLabelForInput(el);
    }
    // Rock WebForms Chosen/Select2 dropdowns hide native <select> behind visible container
    if (el.tagName === "SELECT") {
      return findSelectProxyContainer(el);
    }
    return null;
  }

  function isVisible(el) {
    return !!getVisualTarget(el);
  }

  function isContentEditableControl(el) {
    if (!el || el.nodeType !== 1) return false;
    const ce = el.getAttribute("contenteditable");
    return el.isContentEditable === true || ce === "" || ce === "true" || ce === "plaintext-only";
  }

  function getCodeEditorKind(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.classList.contains("ace_editor")) return "ace";
    if (el.classList.contains("monaco-editor")) return "monaco";
    if (el.classList.contains("CodeMirror")) return "codemirror";
    if (el.tagName === "IFRAME" && (el.classList.contains("cke_wysiwyg_frame") || /mce|tiny|cke|editor/i.test(`${el.id} ${el.className}`))) {
      try {
        if (el.contentDocument?.body && isContentEditableControl(el.contentDocument.body)) return "iframe-richtext";
      } catch {}
    }
    return null;
  }

  function isAntSelectControl(el) {
    return !!(el && el.nodeType === 1 && el.classList.contains("ant-select"));
  }

  function isAriaWidgetInput(el) {
    if (!el || el.nodeType !== 1) return false;
    const role = (el.getAttribute("role") || "").toLowerCase();
    return role === "combobox" || role === "listbox" || role === "switch" || role === "checkbox" || role === "radio" || role === "slider" || role === "spinbutton";
  }

  function inferIconOrIdLabel(el) {
    const icon = el.querySelector?.("i, svg, span.ti, span.fa") || (el.tagName === "I" ? el : null);
    if (icon) {
      const cls = String(icon.className || "");
      const m = cls.match(/\b(?:ti|fa|fas|far)-([a-z0-9-]+)\b/i);
      if (m) {
        const key = m[1].toLowerCase();
        if (ICON_LABEL_MAP[key]) return ICON_LABEL_MAP[key];
      }
    }
    const idMatch = String(el.id || "").match(/(?:btn|lb|lnk|cb|rbl|ddl|tb)([A-Z][a-zA-Z0-9]+)$/);
    if (idMatch) {
      return idMatch[1].replace(/([a-z])([A-Z])/g, "$1 $2").trim();
    }
    return "";
  }

  function formGroupLabelFor(el) {
    const fg = el?.closest?.(".form-group, .rock-form-group");
    if (!fg) return "";
    const lbl = fg.querySelector(":scope > label, :scope > .control-label, label.control-label");
    if (!lbl || lbl.contains(el)) return "";
    return lbl.textContent.replace(/\s+/g, " ").trim();
  }

  function elementLabel(el) {
    if (!el) return "";
    const directAttr =
      el.getAttribute("aria-label") ||
      el.getAttribute("title") ||
      el.getAttribute("data-original-title") ||
      el.getAttribute("data-bs-original-title");
    if (directAttr && directAttr.trim()) return directAttr.trim().slice(0, 72);

    const attrPlaceholder = (el.getAttribute("placeholder") || "").trim();
    if (isContentEditableControl(el) && attrPlaceholder) return attrPlaceholder.slice(0, 72);

    // NumberUpDown +/- buttons inside .numberincrement
    if (el.classList?.contains("numberincrement-up") || el.classList?.contains("numberincrement-down")) {
      const grp = formGroupLabelFor(el);
      const dir = el.classList.contains("numberincrement-up") ? "Increase" : "Decrease";
      return (grp ? `${grp}: ${dir}` : dir).slice(0, 72);
    }

    // Rock Picker triggers (a.picker-label) — combine form-group label + current selection
    if (el.classList?.contains("picker-label")) {
      const grp = formGroupLabelFor(el);
      const cur = el.textContent.replace(/\s+/g, " ").trim();
      return (grp ? (cur ? `${grp} (${cur})` : grp) : cur || "Picker").slice(0, 72);
    }

    // Checkboxes & radios — combine group label + choice text (e.g., "Gender: Female", "SMS", "Alert")
    if (el.tagName === "INPUT" && (el.type === "checkbox" || el.type === "radio")) {
      const proxyLbl = findProxyLabelForInput(el);
      const choiceText = proxyLbl ? proxyLbl.textContent.replace(/\s+/g, " ").trim() : "";
      const grp = formGroupLabelFor(el);
      if (choiceText && grp && choiceText.toLowerCase() !== grp.toLowerCase()) {
        return `${grp}: ${choiceText}`.slice(0, 72);
      }
      if (choiceText) return choiceText.slice(0, 72);
      if (grp) return grp.slice(0, 72);
    }

    if (el.id) {
      const lbl = (el.ownerDocument || document).querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lbl) {
        const t = lbl.textContent.replace(/\s+/g, " ").trim();
        if (t) return t.slice(0, 72);
      }
    }

    if (
      el.tagName === "INPUT" ||
      el.tagName === "TEXTAREA" ||
      el.tagName === "SELECT" ||
      isContentEditableControl(el) ||
      getCodeEditorKind(el) ||
      isAntSelectControl(el) ||
      isAriaWidgetInput(el)
    ) {
      const grp = formGroupLabelFor(el);
      if (grp) return grp.slice(0, 72);
    }

    const isValBtn = el.tagName === "INPUT" && (el.type === "submit" || el.type === "button" || el.type === "reset");
    const textVal = String(el.textContent || "").replace(/\s+/g, " ").trim();
    let base = isValBtn && el.value
      ? el.value
      : textVal || el.placeholder || attrPlaceholder || inferIconOrIdLabel(el) || el.name || el.id || el.tagName;
    base = String(base || "").replace(/\s+/g, " ").trim();

    // Contextualize overflow/row-action menus (e.g. Obsidian Note 3-dots .btn-overflow, grid row menus) so Hearth sees exact item + menu actions
    const isOverflowMenu =
      base === "More Actions" ||
      el.classList?.contains("btn-overflow") ||
      !!el.querySelector?.(".ti-dots-vertical, .ti-dots, .fa-ellipsis-v, .fa-ellipsis-h");
    if (isOverflowMenu) {
      const dropdown = el.closest(".dropdown, .btn-group");
      const menuActions = dropdown
        ? [...dropdown.querySelectorAll(".dropdown-menu button, .dropdown-menu a")]
            .map((m) => (m.textContent || "").replace(/\s+/g, " ").trim())
            .filter(Boolean)
            .slice(0, 4)
        : [];
      const actTag = menuActions.length ? ` (${menuActions.join("/")})` : "";

      const noteItem = el.closest(".note-view-item, li.note");
      if (noteItem) {
        const noteType = (noteItem.querySelector(".note-type-heading")?.textContent || "").replace(/\s+/g, " ").trim();
        const noteText = (noteItem.querySelector(".note-text")?.textContent || "").replace(/\s+/g, " ").trim();
        // Never expose sensitive notes (Pastoral Care / Counseling / HR / BGC) in button labels
        if (SENSITIVE_FIELD_RE.test(`${noteType} ${noteText}`)) {
          return "";
        }
        const preview = noteText ? `: "${noteText.slice(0, 28)}"` : noteType ? `: ${noteType}` : "";
        return `Note menu${actTag}${preview}`.slice(0, 72);
      }

      const row = el.closest("tr");
      if (row) {
        const firstCell = [...row.querySelectorAll("td")].map((td) => td.textContent.replace(/\s+/g, " ").trim()).find(Boolean);
        if (firstCell && !SENSITIVE_FIELD_RE.test(firstCell)) {
          return `More${actTag}: ${firstCell.slice(0, 32)}`.slice(0, 72);
        }
      }

      return `More Actions${actTag}`.slice(0, 72);
    }

    return base.slice(0, 72);
  }

  function collectSubmitInspectNodes(el) {
    const target = el.closest(INTERACTIVE_ANCESTOR_SELECTOR) || el;
    const nodes = target === el ? [el] : [el, target];
    for (const n of [...nodes]) {
      if (n.tagName === "LABEL" && n.control && !nodes.includes(n.control)) {
        nodes.push(n.control);
      }
    }
    return nodes;
  }

  function isSubmitGuarded(el) {
    if (!el) return false;
    // Inspect the clicked node, its closest interactive ancestor, and any label.control target (blocks child <i>/<span>/<label> bypasses)
    const nodes = collectSubmitInspectNodes(el);
    for (const node of nodes) {
      if (node.dataset?.hearthSubmitGuard === "true") return true;
      const label = elementLabel(node);
      const nativeType = String(node.type || node.getAttribute?.("type") || "").toLowerCase();
      const href = node.getAttribute?.("href") || "";
      const onclick = node.getAttribute?.("onclick") || "";
      const idAndName = `${node.id || ""} ${node.getAttribute?.("name") || ""}`;
      const isImplicitFormSubmit = node.tagName === "BUTTON" && nativeType === "submit" && !!node.closest("form");
      const hasDangerTrashIcon = !!node.querySelector?.(".ti-trash, .fa-trash, .fa-trash-o, .ti-trash-x");
      const isOverflowMenuTrigger =
        node.classList?.contains("btn-overflow") ||
        node.classList?.contains("dropdown-toggle") ||
        !!node.querySelector?.(".ti-dots-vertical, .ti-dots, .fa-ellipsis-v, .fa-ellipsis-h");
      if (
        nativeType === "submit" ||
        nativeType === "reset" ||
        isImplicitFormSubmit ||
        hasDangerTrashIcon ||
        (!isOverflowMenuTrigger && SUBMIT_GUARD_RE.test(label)) ||
        POSTBACK_SUBMIT_RE.test(href) ||
        POSTBACK_SUBMIT_RE.test(onclick) ||
        WEBFORMS_SUBMIT_ID_RE.test(idAndName)
      ) {
        return true;
      }
    }
    return false;
  }

  function isPositiveCommitControl(el) {
    if (!isSubmitGuarded(el)) return false;
    const nodes = collectSubmitInspectNodes(el);
    for (const node of nodes) {
      const label = elementLabel(node);
      const nativeType = String(node.type || node.getAttribute?.("type") || "").toLowerCase();
      const href = node.getAttribute?.("href") || "";
      const onclick = node.getAttribute?.("onclick") || "";
      const idAndName = `${node.id || ""} ${node.getAttribute?.("name") || ""}`;
      const hasDangerTrashIcon = !!node.querySelector?.(".ti-trash, .fa-trash, .fa-trash-o, .ti-trash-x");
      if (
        nativeType === "reset" ||
        hasDangerTrashIcon ||
        DESTRUCTIVE_SUBMIT_RE.test(label) ||
        /(delete|remove|destroy|archive|reset)/i.test(`${idAndName} ${onclick} ${href}`)
      ) {
        return false;
      }
    }
    const primaryLabel = elementLabel(el);
    const primaryType = String(el.type || el.getAttribute?.("type") || "").toLowerCase();
    return primaryType === "submit" || POSITIVE_COMMIT_RE.test(primaryLabel) || el.dataset?.hearthSubmitGuard === "true";
  }

  function isSensitiveField(el, label) {
    if (!el) return false;
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (type === "password") return true;
    const ownerDoc = el.ownerDocument || document;
    const ariaLabelledByText = (el.getAttribute("aria-labelledby") || "")
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => ownerDoc.getElementById(id)?.textContent || "")
      .join(" ");
    let forLabelText = "";
    if (el.id) {
      const forLbl = ownerDoc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (forLbl) forLabelText = forLbl.textContent || "";
    }
    const meta = [
      label || "",
      formGroupLabelFor(el),
      forLabelText,
      ariaLabelledByText,
      el.getAttribute("aria-label") || "",
      el.getAttribute("title") || "",
      el.placeholder || el.getAttribute("placeholder") || "",
      el.getAttribute("autocomplete") || "",
      el.id || "",
      el.name || "",
    ].join(" ");
    return SENSITIVE_FIELD_RE.test(meta);
  }

  function getQueryParamCI(qs, key) {
    const target = key.toLowerCase();
    for (const [k, v] of qs.entries()) {
      if (k.toLowerCase() === target) return v;
    }
    return null;
  }

  function extractSafeQueryParams(qs) {
    const out = {};
    let count = 0;
    for (const [k, v] of qs.entries()) {
      if (count >= 16) break;
      out[k] = SENSITIVE_QUERY_PARAM_RE.test(k) ? "[REDACTED]" : String(v || "").slice(0, 120);
      count++;
    }
    return out;
  }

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
    const grpMatch = location.pathname.match(/\/groups?\/(\d+)/i);

    const pageId =
      num(getQueryParamCI(qs, "PageId")) ||
      num(pageMatch?.[1]) ||
      num(window.Rock?.settings?.get?.("pageId")) ||
      num(document.body?.dataset?.pageId) ||
      null;

    const personId = num(getQueryParamCI(qs, "PersonId")) || num(personMatch?.[1]) || null;
    const connectionRequestId = num(getQueryParamCI(qs, "ConnectionRequestId")) || num(connMatch?.[1]) || null;
    const workflowId = num(getQueryParamCI(qs, "WorkflowId")) || num(wfMatch?.[1]) || null;
    const groupId = num(getQueryParamCI(qs, "GroupId")) || num(grpMatch?.[1]) || null;
    const blockId = num(getQueryParamCI(qs, "BlockId")) || null;

    const headingEl = [...document.querySelectorAll("h1, .page-title, .panel-title")].find((h) => isVisible(h));
    const heading = headingEl ? headingEl.textContent.replace(/\s+/g, " ").trim().slice(0, 100) : "";

    const breadcrumbs = [...document.querySelectorAll(".breadcrumb a, .breadcrumb li, nav[aria-label='breadcrumb'] li")]
      .filter((el) => isVisible(el))
      .map((el) => el.textContent.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .filter((v, idx, arr) => arr.indexOf(v) === idx)
      .slice(0, 8);

    const modalEl = [...document.querySelectorAll(".modal.in, .modal.show, [role='dialog']")].find((m) => isVisible(m));
    let activeModal = modalEl
      ? (modalEl.querySelector(".modal-title, h1, h2, h3, h4")?.textContent || "Open dialog").replace(/\s+/g, " ").trim().slice(0, 80)
      : null;
    const modalFrames = getVisibleModalFrames();
    if (modalFrames.length) {
      const topFrame = modalFrames[modalFrames.length - 1];
      const fTitle = (
        topFrame.doc.querySelector("h1, .page-title, .panel-title")?.textContent ||
        topFrame.doc.title ||
        ""
      )
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);
      const fPageId =
        num(topFrame.win?.Rock?.settings?.get?.("pageId")) ||
        num(topFrame.doc.body?.dataset?.pageId) ||
        num((topFrame.win?.location?.pathname || "").match(/\/page\/(\d+)/i)?.[1]) ||
        null;
      const modalLabel = activeModal || fTitle || "Modal Dialog";
      activeModal = fPageId && !modalLabel.includes(`#${fPageId}`) ? `${modalLabel} (Page #${fPageId})` : modalLabel;
    }

    const safeSearch = redactQueryString(location.search);
    const safeHash = location.hash && location.hash.includes("=") ? "#" + redactQueryString(location.hash.slice(1)) : location.hash;
    const safeRoute = location.pathname + safeSearch;
    const safeUrl = redactUrlString(location.href);

    return {
      url: safeUrl,
      origin: location.origin,
      pathname: location.pathname,
      search: safeSearch,
      hash: safeHash,
      queryParams: extractSafeQueryParams(qs),
      route: safeRoute,
      title: document.title,
      heading,
      breadcrumbs,
      activeModal,
      pageId,
      personId,
      connectionRequestId,
      workflowId,
      groupId,
      blockId,
    };
  }

  function classifyControlSection(el) {
    if (!el) return "page";
    if (el.ownerDocument && el.ownerDocument !== document) return "modal";
    if (el.closest(".modal, [role='dialog']")) return "modal";
    if (el.closest(".breadcrumb, nav[aria-label='breadcrumb']")) return "breadcrumb";
    if (el.matches(".nav-tabs a, [role='tab']") || el.closest(".nav-tabs, [role='tablist']")) return "tab";
    if (el.closest(".rock-admin-bar, #cms-admin-footer, .page-admin-bar, .navbar, header, .panel-heading")) return "toolbar";
    if (el.closest("nav, aside, .sidebar, .zone-navigation")) return "nav";
    return "page";
  }

  function normalizeHrefForIndex(el) {
    const raw = (el.getAttribute("href") || "").trim();
    if (!raw || raw === "#" || /^javascript:/i.test(raw) || /^mailto:/i.test(raw)) return null;
    try {
      const u = new URL(raw, location.origin);
      if (u.origin === location.origin) return redactUrlString(u.pathname + u.search + u.hash).slice(0, 160);
      if (u.protocol === "https:") return `${u.origin}${u.pathname}`.slice(0, 160);
    } catch {}
    return null;
  }

  function indexPage() {
    bindModalFrameListeners();
    const roots = getActiveSearchRoots();
    const buttons = [];
    const links = [];
    const inputs = [];
    const tabs = [];
    const refWrites = [];
    const seenIndexed = new Set();
    let refCounter = 1;

    for (const root of roots) {
      const btnNodes = root.querySelectorAll(BUTTON_SELECTOR);
      for (const el of btnNodes) {
        if (buttons.length >= 60) break;
        // Leave ARIA input-role widgets (e.g., <button role="switch">) for the inputs pass so refs never collide
        if (seenIndexed.has(el) || isAriaWidgetInput(el) || !isVisible(el)) continue;
        const label = elementLabel(el);
        if (!label) continue;
        seenIndexed.add(el);
        const ref = `btn-${refCounter++}`;
        const section = classifyControlSection(el);
        const href = el.tagName === "A" ? normalizeHrefForIndex(el) : null;
        const submitGuarded = isSubmitGuarded(el);
        refWrites.push([el, ref]);
        const item = {
          ref,
          id: el.id || null,
          label,
          section,
          submitGuarded,
        };
        if (href) item.href = href;
        buttons.push(item);

        if (section === "tab") {
          const isActive =
            el.getAttribute("aria-selected") === "true" ||
            el.classList.contains("active") ||
            !!el.closest("li.active");
          tabs.push({ ref, label, active: isActive, href });
        }
      }
      if (buttons.length >= 60) break;
    }

    const seenLinkKeys = new Set();
    for (const root of roots) {
      const linkNodes = root.querySelectorAll("a[href]");
      for (const el of linkNodes) {
        if (links.length >= 30) break;
        if (seenIndexed.has(el) || !isVisible(el)) continue;
        const href = normalizeHrefForIndex(el);
        if (!href) continue;
        const label = elementLabel(el);
        if (!label) continue;
        const dedupeKey = `${label.toLowerCase()}|${href}`;
        if (seenLinkKeys.has(dedupeKey)) continue;
        seenLinkKeys.add(dedupeKey);
        seenIndexed.add(el);
        const ref = `lnk-${refCounter++}`;
        refWrites.push([el, ref]);
        links.push({
          ref,
          label,
          href,
          section: classifyControlSection(el),
          submitGuarded: isSubmitGuarded(el),
        });
      }
      if (links.length >= 30) break;
    }

    for (const root of roots) {
      const inputNodes = root.querySelectorAll(INPUT_SELECTOR);
      for (const el of inputNodes) {
        if (inputs.length >= 50) break;
        if (seenIndexed.has(el)) continue;
        // Avoid double-indexing internal helper inputs inside AntSelect, Ace, Monaco, CodeMirror, or Chosen/Select2 search boxes
        if (
          (el.tagName === "INPUT" || el.tagName === "TEXTAREA") &&
          (el.closest(".ant-select, .ace_editor, .monaco-editor, .CodeMirror, .chosen-search, .select2-search") && !isAntSelectControl(el))
        ) {
          continue;
        }
        if (el.classList.contains("tt-hint")) continue;
        if (!isVisible(el)) continue;
        seenIndexed.add(el);

        const isCE = isContentEditableControl(el);
        const codeKind = getCodeEditorKind(el);
        const isAnt = isAntSelectControl(el);
        const isAria = isAriaWidgetInput(el);
        const label = elementLabel(el);
        if (isSensitiveField(el, label)) continue;

        const ref = `fld-${refCounter++}`;
        refWrites.push([el, ref]);

        let tag = el.tagName.toLowerCase();
        let type = (el.type || "").toLowerCase();
        let value = "";
        if (codeKind) {
          tag = codeKind;
          type = "code";
          value = readCodeEditorValue(el, codeKind).slice(0, 120);
        } else if (isAnt) {
          tag = "ant-select";
          type = "select";
          value = (el.querySelector(".ant-select-selection-item")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120);
        } else if (isCE) {
          tag = "contenteditable";
          type = "richtext";
          value = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120);
        } else if (isAria && el.tagName !== "INPUT" && el.tagName !== "SELECT") {
          tag = el.getAttribute("role").toLowerCase();
          type = tag;
          value =
            el.getAttribute("aria-checked") ||
            el.getAttribute("aria-valuenow") ||
            (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120);
        } else if (el.type === "checkbox" || el.type === "radio") {
          value = String(!!el.checked);
        } else {
          value = (el.value || "").slice(0, 120);
        }

        const entry = {
          ref,
          id: el.id || null,
          tag,
          type,
          label,
          section: classifyControlSection(el),
          value,
          placeholder: el.placeholder || el.getAttribute("placeholder") || "",
          required: !!(el.required || el.getAttribute("aria-required") === "true"),
        };
        if (el.tagName === "SELECT") {
          entry.options = [...el.options]
            .map((o) => o.textContent.replace(/\s+/g, " ").trim())
            .filter(Boolean)
            .slice(0, 12);
        }
        inputs.push(entry);
      }
      if (inputs.length >= 50) break;
    }

    // Clear stale refs from previously visible controls across top doc and modal iframes, then batch new writes
    for (const root of roots) {
      root.querySelectorAll("[data-hearth-ref]").forEach((n) => {
        delete n.dataset.hearthRef;
      });
    }
    for (const [el, ref] of refWrites) {
      el.dataset.hearthRef = ref;
    }

    const ctx = extractRockContext();
    cachedPageIndex = {
      ...ctx,
      indexedAt: Date.now(),
      canGoBack: history.length > 1,
      guidedMotion: isGuidedMotionEnabled(),
      summary: {
        buttons: buttons.length,
        submitGuarded: buttons.filter((b) => b.submitGuarded).length,
        links: links.length,
        inputs: inputs.length,
        tabs: tabs.length,
        hasModal: !!ctx.activeModal,
      },
      tabs,
      buttons,
      links,
      inputs,
      recentActivity: getRecentActivity(),
    };
    return cachedPageIndex;
  }

  function inspectPage() {
    return indexPage();
  }

  function getCachedIndex() {
    return cachedPageIndex || indexPage();
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function buildTargetQueryVariants(query) {
    const raw = String(query || "").trim().toLowerCase();
    if (!raw) return [];
    const seen = new Set();
    const out = [];
    const push = (v) => {
      const clean = String(v || "").replace(/^["'`]+|["'`]+$/g, "").replace(/\s+/g, " ").trim();
      if (clean.length >= 2 && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    };
    push(raw);
    // Strip parenthetical/bracketed LLM clarifiers like `Delete (in Note menu for "...")`
    const noParens = raw.replace(/\s*[\(\[][^\)\]]*[\)\]]\s*/g, " ").trim();
    push(noParens);
    // Strip trailing ` - ...` / ` — ...` / ` in ...` / ` for ...` clarifiers
    const noClause = noParens.replace(/\s+(?:in|on|for|under|from)\s+.+$/i, "").replace(/\s+[—–-]\s+.+$/, "").trim();
    push(noClause);
    // Strip generic UI noun suffixes (`Delete button`, `Save option`, `Edit menu item`)
    for (const base of [noParens, noClause]) {
      push(base.replace(/\s+(?:menu\s+item|button|option|link|item|control|tab|action)$/i, "").trim());
    }
    return out;
  }

  function matchCandidateList(list, variants, allowLabelPrefix) {
    if (!list.length || !variants.length) return null;
    const labeled = list.map((el) => ({ el, lbl: elementLabel(el).toLowerCase() })).filter((x) => x.lbl);
    for (const v of variants) {
      const exact = labeled.find((x) => x.lbl === v);
      if (exact) return exact.el;
    }
    for (const v of variants) {
      if (v.length < 3) continue;
      const inc = labeled.find((x) => x.lbl.includes(v));
      if (inc) return inc.el;
    }
    if (allowLabelPrefix) {
      const primary = variants[0];
      const pref = labeled.find(
        (x) => x.lbl.length >= 3 && (primary.startsWith(`${x.lbl} `) || primary.startsWith(`${x.lbl}(`))
      );
      if (pref) return pref.el;
    }
    return null;
  }

  function findElement(query) {
    if (!query) return null;
    const roots = getActiveSearchRoots();
    try {
      if (/^[#.\[]|^[a-z]+[#.\[]/i.test(query)) {
        for (const root of roots) {
          const direct = root.querySelector(query);
          if (direct && isVisible(direct)) return direct;
        }
      }
    } catch {}

    const escapedRef = CSS.escape(query);
    for (const root of roots) {
      const byRef = [...root.querySelectorAll(`[data-hearth-ref="${escapedRef}"]`)].find(isVisible);
      if (byRef) return byRef;
    }

    const variants = buildTargetQueryVariants(query);
    if (!variants.length) return null;

    // Prefer controls inside an open dropdown menu or modal (including Rock same-origin modal iframes) first
    const openMenuCandidates = [];
    for (const root of roots) {
      const sel =
        root !== document
          ? FIND_CANDIDATE_SELECTOR
          : ".dropdown-menu button, .dropdown-menu a, .modal.in button, .modal.show button, [role='menu'] [role='menuitem']";
      for (const el of root.querySelectorAll(sel)) {
        if (isVisible(el)) openMenuCandidates.push(el);
      }
    }
    const inOpenMenu = matchCandidateList(openMenuCandidates, variants, true);
    if (inOpenMenu) return inOpenMenu;

    const candidates = [...document.querySelectorAll(FIND_CANDIDATE_SELECTOR)].filter(isVisible);
    return matchCandidateList(candidates, variants, false);
  }

  async function waitForElement(query, maxMs = 700) {
    let el = findElement(query);
    if (el) return el;
    const deadline = Date.now() + maxMs;
    while (Date.now() < deadline) {
      await sleep(35);
      el = findElement(query);
      if (el) return el;
    }
    return null;
  }

  function isSameCurrentRoute(destHref) {
    try {
      const target = new URL(destHref, location.origin);
      const normPath = (p) => (p || "/").replace(/\/+$/, "").toLowerCase() || "/";
      return (
        target.origin === location.origin &&
        normPath(target.pathname) === normPath(location.pathname) &&
        target.search.toLowerCase() === location.search.toLowerCase() &&
        target.hash.toLowerCase() === location.hash.toLowerCase()
      );
    } catch {
      return false;
    }
  }

  function readCodeEditorValue(el, kind) {
    try {
      if (kind === "ace") {
        // Read-only scan: never call window.ace.edit(el) which mutates uninitialized DOM
        const ed = el.env?.editor;
        if (ed?.getValue) return String(ed.getValue() || "");
      } else if (kind === "monaco") {
        const editors = window.monaco?.editor?.getEditors?.() || [];
        const match = editors.find((ed) => ed.getDomNode?.() === el || el.contains(ed.getDomNode?.()));
        if (match?.getValue) return String(match.getValue() || "");
      } else if (kind === "codemirror") {
        if (el.CodeMirror?.getValue) return String(el.CodeMirror.getValue() || "");
      } else if (kind === "iframe-richtext") {
        return String(el.contentDocument?.body?.textContent || "");
      }
    } catch {}
    return "";
  }

  function setCodeEditorValue(el, kind, value) {
    try {
      if (kind === "ace") {
        const ed = el.env?.editor || (window.ace?.edit ? window.ace.edit(el) : null);
        if (ed?.setValue) {
          ed.setValue(value, 1);
          return true;
        }
      } else if (kind === "monaco") {
        const editors = window.monaco?.editor?.getEditors?.() || [];
        const match = editors.find((ed) => ed.getDomNode?.() === el || el.contains(ed.getDomNode?.()));
        if (match?.setValue) {
          match.setValue(value);
          return true;
        }
      } else if (kind === "codemirror") {
        if (el.CodeMirror?.setValue) {
          el.CodeMirror.setValue(value);
          return true;
        }
        const cmContent = el.querySelector?.(".cm-content[contenteditable='true']");
        if (cmContent) {
          setContentEditableValue(cmContent, value, { emitChange: true });
          return true;
        }
      } else if (kind === "iframe-richtext") {
        const body = el.contentDocument?.body;
        if (body) {
          setContentEditableValue(body, value, { emitChange: true });
          return true;
        }
      }
    } catch {}
    return false;
  }

  async function fillAntSelect(el, str, guided) {
    const selector = el.querySelector(".ant-select-selector") || el;
    let selected = false;
    selector.click();
    try {
      await sleep(guided ? 240 : 80);
      if (!el.isConnected) return { ok: false, error: `Control "${elementLabel(el)}" is no longer on screen.` };

      const searchInput = el.querySelector("input[role='combobox'], input.ant-select-selection-search-input");
      if (searchInput && !searchInput.readOnly && !searchInput.disabled) {
        searchInput.focus();
        setNativeValue(searchInput, str, { emitChange: false });
        await sleep(guided ? 220 : 80);
      }

      const lower = str.trim().toLowerCase();
      const options = [...(el.ownerDocument || document).querySelectorAll(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option, [role='listbox'] [role='option']")].filter(isDirectVisible);
      const match =
        options.find((o) => (o.textContent || "").trim().toLowerCase() === lower) ||
        options.find((o) => (o.textContent || "").trim().toLowerCase().includes(lower));
      if (!match) {
        return { ok: false, error: `Option "${str}" not found in "${elementLabel(el)}".` };
      }
      match.click();
      selected = true;
      if (guided) await sleep(160);
      return { ok: true };
    } finally {
      if (!selected && el.isConnected) {
        try {
          el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        } catch {}
      }
    }
  }

  function setContentEditableValue(el, value, { emitChange = false } = {}) {
    el.textContent = value;
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } catch {}
    try {
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    } catch {
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (emitChange) {
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  function setNativeValue(el, value, { emitChange = false } = {}) {
    const win = el?.ownerDocument?.defaultView || window;
    const tag = (el?.tagName || "").toUpperCase();
    let proto = null;
    if (tag === "TEXTAREA") proto = win.HTMLTextAreaElement?.prototype;
    else if (tag === "SELECT") proto = win.HTMLSelectElement?.prototype;
    else if (tag === "INPUT") proto = win.HTMLInputElement?.prototype;
    if (!proto) return false;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    const Evt = win.Event || Event;
    el.dispatchEvent(new Evt("input", { bubbles: true }));
    if (emitChange) {
      el.dispatchEvent(new Evt("change", { bubbles: true }));
    }
    return true;
  }

  async function clickSafe(query) {
    const el = await waitForElement(query, 650);
    if (!el) return { ok: false, error: `Could not find visible control "${query}".` };
    const interactive = el.closest(INTERACTIVE_ANCESTOR_SELECTOR) || el;
    const visual = getVisualTarget(interactive) || interactive;
    const label = elementLabel(interactive);
    const guided = isGuidedMotionEnabled();

    await ensureElementUnobstructed(visual);
    if (!visual.isConnected) return { ok: false, error: `Control "${label}" left the page before clicking.` };
    const r = getViewportRect(visual);
    const pt = getBottomRightPoint(r, 6, 5);

    if (isSubmitGuarded(el)) {
      if (guided) {
        await glideCursorTo(pt.x, pt.y, `Review & click "${label}"`, { submitStop: true, hidePill: true });
      }
      showSpotlight(visual, `Review & click "${label}"`, { submitStop: true, showTag: true });
      return {
        ok: true,
        stoppedBeforeSubmit: true,
        label,
        message: `Highlighted "${label}" and stopped before submitting for human review.`,
      };
    }

    if (guided) {
      await glideCursorTo(pt.x, pt.y, `Clicking ${label}`);
      showSpotlight(visual, null, { autoClearMs: 900, showTag: false });
      await sleep(110);
      await animateClickAt(pt.x, pt.y);
      if (!visual.isConnected) return { ok: false, error: `Control "${label}" left the page before clicking.` };
      visual.click();
      await sleep(80);
      hideCursorSoon(750);
    } else {
      visual.click();
    }
    const niceClicked = label.includes('"') ? label : `"${label}"`;
    return { ok: true, stoppedBeforeSubmit: false, label, message: `Clicked ${niceClicked}.` };
  }

  async function fillField(target, value) {
    const el = findElement(target);
    if (!el) return { ok: false, error: `Input "${target}" not found on this page.` };
    const tag = el.tagName;
    const isCE = isContentEditableControl(el);
    const codeKind = getCodeEditorKind(el);
    const isAnt = isAntSelectControl(el);
    const isAria = isAriaWidgetInput(el);
    if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT" && !isCE && !codeKind && !isAnt && !isAria) {
      return { ok: false, error: `Target "${target}" is not a fillable form control.` };
    }
    if (tag === "INPUT" && (el.type || "").toLowerCase() === "file") {
      return { ok: false, error: `File upload "${elementLabel(el)}" must be selected directly by staff.` };
    }
    if (el.disabled || el.readOnly) {
      return { ok: false, error: `Input "${elementLabel(el)}" is disabled or read-only.` };
    }
    const label = elementLabel(el);
    if (isSensitiveField(el, label)) {
      return { ok: false, error: `Blocked by Sensitive Field Fence: Hearth will not read or write "${label}".` };
    }

    const visual = getVisualTarget(el) || el;
    const guided = isGuidedMotionEnabled();
    await ensureElementUnobstructed(visual);
    if (!el.isConnected || !visual.isConnected) {
      return { ok: false, error: `Input "${label}" left the page before filling.` };
    }
    const r = getViewportRect(visual);
    const pt = getBottomRightPoint(r, 14, 6);

    if (guided) {
      await glideCursorTo(pt.x, pt.y, `Filling ${label}`);
      showSpotlight(visual, null, { showTag: false });
      await animateClickAt(pt.x, pt.y);
      if (!el.isConnected) return { ok: false, error: `Input "${label}" left the page before filling.` };
    }

    const str = String(value ?? "");
    const markFilled = () => {
      if (visual.isConnected) {
        ensureFrameFieldHighlightStyle(visual.ownerDocument);
        visual.classList.add("hearth-field-filled");
        markedFilledEls.add(visual);
      }
      return { ok: true, label };
    };

    if (codeKind) {
      const ok = setCodeEditorValue(el, codeKind, str);
      return ok ? markFilled() : { ok: false, error: `Could not update ${codeKind} editor "${label}".` };
    }

    if (isAnt) {
      const antRes = await fillAntSelect(el, str, guided);
      return antRes.ok ? markFilled() : antRes;
    }

    if (isAria && tag !== "INPUT" && tag !== "SELECT") {
      const role = (el.getAttribute("role") || "").toLowerCase();
      if (role === "switch" || role === "checkbox" || role === "radio") {
        if (isSubmitGuarded(el) || isSubmitGuarded(visual)) {
          return { ok: false, error: `Stopped before toggling submit-guarded control "${label}".` };
        }
        const wantChecked = /^(true|1|yes|on|checked)$/i.test(str.trim());
        const isChecked = el.getAttribute("aria-checked") === "true";
        if (isChecked !== wantChecked) el.click();
        return markFilled();
      }
      if (role === "combobox" || role === "listbox") {
        const antHost = el.closest(".ant-select");
        if (antHost) {
          const antRes = await fillAntSelect(antHost, str, guided);
          return antRes.ok ? markFilled() : antRes;
        }
        el.click();
        let matched = false;
        try {
          await sleep(guided ? 200 : 60);
          const lower = str.trim().toLowerCase();
          const opts = [...(el.ownerDocument || document).querySelectorAll("[role='option']")].filter(isDirectVisible);
          const match = opts.find((o) => (o.textContent || "").trim().toLowerCase() === lower) || opts.find((o) => (o.textContent || "").trim().toLowerCase().includes(lower));
          if (!match) return { ok: false, error: `Option "${str}" not found in "${label}".` };
          match.click();
          matched = true;
          return markFilled();
        } finally {
          if (!matched) {
            try {
              document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            } catch {}
          }
        }
      }
      if (role === "slider" || role === "spinbutton") {
        return { ok: false, error: `Custom ARIA ${role} "${label}" must be adjusted directly on screen.` };
      }
      return { ok: false, error: `Unsupported custom ARIA control "${label}" (role=${role}).` };
    }

    if (isCE) {
      el.click();
      if (guided) await sleep(60);
      if (!el.isConnected) return { ok: false, error: `Input "${label}" left the page before filling.` };
      el.focus();
      if (!guided) {
        setContentEditableValue(el, str, { emitChange: true });
      } else {
        const step = str.length > 90 ? Math.max(6, Math.ceil(str.length / 18)) : Math.max(2, Math.ceil(str.length / 14));
        for (let i = step; i < str.length; i += step) {
          if (!el.isConnected) return { ok: false, error: `Input "${label}" left the page mid-fill.` };
          setContentEditableValue(el, str.slice(0, i), { emitChange: false });
          await sleep(10);
        }
        setContentEditableValue(el, str, { emitChange: true });
      }
      return markFilled();
    }

    if (tag === "INPUT" && (el.type === "checkbox" || el.type === "radio")) {
      if (isSubmitGuarded(el) || isSubmitGuarded(visual)) {
        return { ok: false, error: `Stopped before toggling submit-guarded control "${label}".` };
      }
      const wantChecked = /^(true|1|yes|on|checked)$/i.test(str.trim());
      if (el.checked !== wantChecked) {
        // Click visible proxy label if native input is visually hidden (Rock .rock-checkbox-icon / .custom-control-input)
        if (visual !== el) {
          visual.click();
        }
        if (el.checked !== wantChecked) {
          el.checked = wantChecked;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
      return markFilled();
    }

    if (tag === "SELECT") {
      const opts = [...el.options];
      const exact = opts.find((o) => o.value === str) || opts.find((o) => o.textContent.trim().toLowerCase() === str.trim().toLowerCase());
      if (!exact) {
        return { ok: false, error: `Option "${str}" not found in "${label}".` };
      }
      setNativeValue(el, exact.value, { emitChange: true });
      // Sync jQuery Chosen / Select2 UI if present on WebForms pages
      try {
        if (window.jQuery) {
          window.jQuery(el).trigger("chosen:updated").trigger("change");
        }
      } catch {}
      if (guided) await sleep(160);
      return markFilled();
    }

    el.focus();
    if (!guided) {
      if (!setNativeValue(el, str, { emitChange: true })) {
        return { ok: false, error: `Control "${label}" does not accept direct text input.` };
      }
    } else {
      // Emit input events during visual typing, and emit change ONCE at final value (avoids WebForms AutoPostBack firing mid-typing)
      const step = str.length > 90 ? Math.max(6, Math.ceil(str.length / 18)) : Math.max(2, Math.ceil(str.length / 14));
      for (let i = step; i < str.length; i += step) {
        if (!el.isConnected) return { ok: false, error: `Input "${label}" left the page mid-fill.` };
        if (!setNativeValue(el, str.slice(0, i), { emitChange: false })) {
          return { ok: false, error: `Control "${label}" does not accept direct text input.` };
        }
        await sleep(10);
      }
      setNativeValue(el, str, { emitChange: true });
    }
    return markFilled();
  }

  function validateSameOriginRoute(rawRoute) {
    const dest = String(rawRoute || "").trim();
    if (!dest.startsWith("/") || dest.startsWith("//") || dest.includes("\\") || /[\x00-\x1f]/.test(dest)) {
      return { ok: false, error: "Blocked unsafe navigation target." };
    }
    try {
      const parsed = new URL(dest, location.origin);
      if (parsed.origin !== location.origin) {
        return { ok: false, error: "Blocked cross-origin navigation target." };
      }
      if (isFencedRoute(parsed.pathname + parsed.search)) {
        return { ok: false, error: `Blocked fenced navigation target (${parsed.pathname}).` };
      }
      return { ok: true, href: parsed.pathname + parsed.search + parsed.hash };
    } catch {
      return { ok: false, error: "Invalid navigation URL." };
    }
  }

  function findNearestSubmitControl(filledEl) {
    // Only auto-recommend positive commit controls (Save/Submit/Send/Publish/Approve) — NEVER destructive Delete/Remove/Reset!
    const ownerDoc = filledEl?.ownerDocument || document;
    const scope = filledEl?.closest("form, .modal, .panel") || ownerDoc;
    const candidates = [...scope.querySelectorAll(BUTTON_SELECTOR)].filter(
      (el) => isVisible(el) && isPositiveCommitControl(el)
    );
    if (candidates.length) return candidates[0];
    if (scope !== ownerDoc) {
      return [...ownerDoc.querySelectorAll(BUTTON_SELECTOR)].find(
        (el) => isVisible(el) && isPositiveCommitControl(el)
      ) || null;
    }
    return null;
  }

  async function runPlan(plan) {
    const myPlanId = ++activePlanId;
    activePlanRunning = true;
    const log = [];
    cursorPos = null;
    clearTimeout(dodgeRestoreTimer);
    let stoppedOnSubmit = false;
    let lastFilledEl = null;
    const steps = plan?.steps || [];
    const emitStep = (index, state, text) => {
      window.dispatchEvent(new CustomEvent("hearth:step-progress", { detail: { index, total: steps.length, state, text } }));
    };
    const isAborted = () => myPlanId !== activePlanId;
    try {
      for (let stepIdx = 0; stepIdx < steps.length; stepIdx++) {
        const step = steps[stepIdx];
        if (isAborted()) {
          log.push("Plan cancelled by user.");
          return { ok: false, aborted: true, log };
        }
        if (step.type === "navigate" && step.route) {
          const check = validateSameOriginRoute(step.route);
          if (!check.ok) {
            log.push(check.error);
            emitStep(stepIdx, "error", check.error);
            return { ok: false, navigating: false, log };
          }
          if (isSameCurrentRoute(check.href)) {
            const msg = `Already on ${check.href} (skipped redundant reload)`;
            log.push(msg);
            emitStep(stepIdx, "done", msg);
            if (stepIdx === steps.length - 1) {
              return { ok: true, navigating: false, alreadyHere: true, log };
            }
            continue;
          }
          if (step.label) rememberPersonRoute(step.label, check.href);
          const niceLabel = step.label ? `${step.label} (${check.href})` : check.href;
          log.push(`Opening ${niceLabel}…`);
          emitStep(stepIdx, "active", `Opening ${niceLabel}…`);
          showNavigationProgress(`Opening ${niceLabel}`, check.href);
          location.assign(check.href);
          return { ok: true, navigating: true, log };
        } else if (step.type === "back") {
          log.push("Going back to previous page…");
          emitStep(stepIdx, "active", "Going back to previous page…");
          showNavigationProgress("Returning to previous page", "back");
          history.back();
          return { ok: true, navigating: true, log };
        } else if (step.type === "click") {
          emitStep(stepIdx, "active", `Clicking "${step.target}"…`);
          const res = await clickSafe(step.target);
          if (isAborted()) return { ok: false, aborted: true, log };
          const msg = res.message || res.error;
          log.push(msg);
          emitStep(stepIdx, res.stoppedBeforeSubmit ? "stopped" : res.ok ? "done" : "error", msg);
          if (res.stoppedBeforeSubmit) {
            stoppedOnSubmit = true;
            return { ok: true, stoppedBeforeSubmit: true, submitLabel: res.label, log };
          }
        } else if (step.type === "fill") {
          emitStep(stepIdx, "active", `Filling "${step.target}"…`);
          const elBefore = findElement(step.target);
          const res = await fillField(step.target, step.value);
          if (isAborted()) return { ok: false, aborted: true, log };
          if (res.ok && elBefore) lastFilledEl = elBefore;
          const msg = res.ok ? `Filled "${res.label}"` : res.error;
          log.push(msg);
          emitStep(stepIdx, res.ok ? "done" : "error", msg);
        } else if (step.type === "window") {
          const action = String(step.action || "compact").toLowerCase();
          window.dispatchEvent(new CustomEvent("hearth:window-control", {
            detail: { action, side: step.side, x: step.x, y: step.y, width: step.width, height: step.height },
          }));
          const msg = `Adjusted Hearth window (${action})`;
          log.push(msg);
          emitStep(stepIdx, "done", msg);
          if (isGuidedMotionEnabled()) await sleep(140);
        } else if (step.type === "stop_before_submit") {
          emitStep(stepIdx, "active", `Locating "${step.target}"…`);
          const el = await waitForElement(step.target, 700);
          if (!el) {
            const msg = `Could not find "${step.target}", so I stopped safely.`;
            log.push(msg);
            emitStep(stepIdx, "stopped", msg);
            return { ok: false, stoppedBeforeSubmit: true, log };
          }
          const interactive = el.closest(INTERACTIVE_ANCESTOR_SELECTOR) || el;
          const visual = getVisualTarget(interactive) || interactive;
          const label = elementLabel(interactive);
          await ensureElementUnobstructed(visual);
          if (isAborted()) return { ok: false, aborted: true, log };
          const r = getViewportRect(visual);
          const pt = getBottomRightPoint(r, 6, 5);
          if (isGuidedMotionEnabled()) {
            await glideCursorTo(pt.x, pt.y, `Review & click "${label}"`, { submitStop: true, hidePill: true });
          }
          if (isAborted()) return { ok: false, aborted: true, log };
          showSpotlight(visual, step.banner || `Review & click "${label}"`, { submitStop: true, showTag: true });
          const msg = `Stopped right before "${label}" for human review`;
          log.push(msg);
          emitStep(stepIdx, "stopped", msg);
          stoppedOnSubmit = true;
          return { ok: true, stoppedBeforeSubmit: true, submitLabel: label, log };
        }
      }

      // Mechanical invariant: if form fields were filled without an explicit stop_before_submit step,
      // automatically spotlight the form's positive commit button (never Delete/Reset) so the human always reviews before saving.
      if (lastFilledEl && !stoppedOnSubmit && !isAborted()) {
        const submitEl = findNearestSubmitControl(lastFilledEl);
        if (submitEl) {
          const visual = getVisualTarget(submitEl) || submitEl;
          const label = elementLabel(submitEl);
          await ensureElementUnobstructed(visual);
          if (isAborted()) return { ok: false, aborted: true, log };
          const r = getViewportRect(visual);
          const pt = getBottomRightPoint(r, 6, 5);
          if (isGuidedMotionEnabled()) {
            await glideCursorTo(pt.x, pt.y, `Review & click "${label}"`, { submitStop: true, hidePill: true });
          }
          if (isAborted()) return { ok: false, aborted: true, log };
          showSpotlight(visual, `Review & click "${label}"`, { submitStop: true, showTag: true });
          const msg = `Auto-stopped before "${label}" for human review`;
          log.push(msg);
          emitStep(steps.length, "stopped", msg);
          stoppedOnSubmit = true;
          return { ok: true, stoppedBeforeSubmit: true, submitLabel: label, log };
        }
      }

      if (!isAborted()) hideCursorSoon(750);
      return { ok: true, stoppedBeforeSubmit: false, log };
    } finally {
      if (myPlanId === activePlanId) {
        activePlanRunning = false;
        if (!stoppedOnSubmit) {
          clearSpotlight({ clearFilled: !lastFilledEl });
          dodgeRestoreTimer = setTimeout(resetDrawerDodge, 900);
        }
      }
    }
  }

  function escapeMdCell(s) {
    return String(s ?? "")
      .replace(/\\/g, "\\\\")
      .replace(/([|`*[\]()])/g, "\\$1")
      .replace(/\r?\n/g, " ")
      .trim();
  }

  function escapeMdCode(s) {
    return String(s ?? "").replace(/`/g, "'").replace(/\r?\n/g, " ").trim();
  }

  function formatPageIndexMarkdown(idx) {
    const lines = [];
    const ids = [];
    if (idx.pageId) ids.push(`Page \`#${idx.pageId}\``);
    if (idx.personId) ids.push(`Person \`#${idx.personId}\``);
    if (idx.connectionRequestId) ids.push(`Connection \`#${idx.connectionRequestId}\``);
    if (idx.workflowId) ids.push(`Workflow \`#${idx.workflowId}\``);
    if (idx.groupId) ids.push(`Group \`#${idx.groupId}\``);
    if (idx.blockId) ids.push(`Block \`#${idx.blockId}\``);

    lines.push(`**Current Page:** ${escapeMdCell(idx.heading || idx.title || idx.pathname)}`);
    lines.push(`- **URL:** \`${escapeMdCode(idx.url)}\``);
    if (ids.length) lines.push(`- **Rock Context:** ${ids.join(" · ")}`);
    if (idx.breadcrumbs?.length) lines.push(`- **Path:** ${idx.breadcrumbs.map(escapeMdCell).join(" > ")}`);
    if (idx.activeModal) lines.push(`- **Open Dialog:** ${escapeMdCell(idx.activeModal)}`);
    lines.push(
      `- **Indexed Controls:** ${idx.summary.buttons} action(s) (${idx.summary.submitGuarded} submit-guarded), ${idx.summary.links} link(s), ${idx.summary.inputs} input(s)${idx.summary.tabs ? `, ${idx.summary.tabs} tab(s)` : ""}`
    );

    if (idx.buttons.length) {
      lines.push("", "**Actions & Buttons**", "", "| Ref | Label | Area | Guard |", "|---|---|---|---|");
      for (const b of idx.buttons.slice(0, 24)) {
        lines.push(`| \`${b.ref}\` | ${escapeMdCell(b.label)} | ${b.section} | ${b.submitGuarded ? "Stop-before-submit" : "Safe"} |`);
      }
      if (idx.buttons.length > 24) {
        lines.push(`*Showing 24 of ${idx.buttons.length} actions.*`);
      }
    }

    if (idx.inputs.length) {
      lines.push("", "**Form Inputs**", "", "| Ref | Label | Type | Current / Options |", "|---|---|---|---|");
      for (const f of idx.inputs.slice(0, 20)) {
        const typeDesc = f.tag === "select" ? "select" : f.tag === "textarea" ? "textarea" : f.type || "text";
        const detail = f.options?.length
          ? `options: ${escapeMdCell(f.options.slice(0, 6).join(", "))}${f.options.length > 6 ? "…" : ""}`
          : f.value
          ? `\`${escapeMdCode(f.value.slice(0, 48))}\``
          : f.placeholder
          ? `placeholder: ${escapeMdCell(f.placeholder.slice(0, 48))}`
          : "(empty)";
        lines.push(`| \`${f.ref}\` | ${escapeMdCell(f.label)}${f.required ? " *" : ""} | ${escapeMdCell(typeDesc)} | ${detail} |`);
      }
    }

    if (idx.links.length) {
      lines.push("", "**Visible Links**", "", "| Ref | Label | Destination |", "|---|---|---|");
      for (const l of idx.links.slice(0, 16)) {
        lines.push(`| \`${l.ref}\` | ${escapeMdCell(l.label)} | \`${escapeMdCode(l.href)}\` |`);
      }
      if (idx.links.length > 16) {
        lines.push(`*Showing 16 of ${idx.links.length} links.*`);
      }
    }

    if (!idx.buttons.length && !idx.inputs.length && !idx.links.length) {
      lines.push("", "No visible interactive buttons, links, or form inputs were detected on this screen.");
    }

    return lines.join("\n");
  }

  function formatLocationMarkdown(idx) {
    const lines = [
      `**Location:** ${escapeMdCell(idx.heading || idx.title || idx.pathname)}`,
      `- **Full URL:** \`${escapeMdCode(idx.url)}\``,
      `- **Route:** \`${escapeMdCode(idx.route)}\``,
    ];
    if (idx.pageId) lines.push(`- **Page ID:** \`${idx.pageId}\``);
    if (idx.personId) lines.push(`- **Person ID:** \`${idx.personId}\``);
    if (idx.connectionRequestId) lines.push(`- **Connection Request ID:** \`${idx.connectionRequestId}\``);
    if (idx.workflowId) lines.push(`- **Workflow ID:** \`${idx.workflowId}\``);
    if (idx.groupId) lines.push(`- **Group ID:** \`${idx.groupId}\``);
    if (idx.blockId) lines.push(`- **Block ID:** \`${idx.blockId}\``);
    const qKeys = Object.keys(idx.queryParams || {});
    if (qKeys.length) {
      lines.push(`- **Query Params:** ${qKeys.map((k) => `\`${escapeMdCode(k)}=${escapeMdCode(idx.queryParams[k])}\``).join(", ")}`);
    }
    if (idx.breadcrumbs?.length) lines.push(`- **Breadcrumbs:** ${idx.breadcrumbs.map(escapeMdCell).join(" > ")}`);
    if (idx.activeModal) lines.push(`- **Open Dialog:** ${escapeMdCell(idx.activeModal)}`);
    return lines.join("\n");
  }

  function tryDeterministicCommand(rawPrompt) {
    const text = String(rawPrompt || "").trim();
    if (!text || text.length > 240) return null;

    const currentRoute = redactUrlString(location.pathname + location.search);
    if (isFencedRoute(currentRoute)) {
      return {
        handled: true,
        local: true,
        fenced: true,
        reply: `Hearth is disabled on \`${escapeMdCode(currentRoute)}\` in Phase 1. Giving, Finance, and Sunday Check-In remain strictly isolated.`,
      };
    }

    // 1. Direct helper & window controls (zero LLM latency)
    if (/^(?:clear|dismiss|hide|remove)\s+(?:all\s+)?(?:highlights?|spotlights?|cursor|helpers?|overlays?)\.?$/i.test(text)) {
      dismissAllHelpers();
      return { handled: true, local: true, reply: "Cleared all on-screen highlights and cursor helpers." };
    }
    if (/^(?:minimize|collapse|hide)\s*(?:hearth|chat|window|yourself)?\.?$/i.test(text)) {
      return {
        handled: true,
        local: true,
        reply: "Minimizing Hearth to the corner pill. Your session stays active.",
        domPlan: { steps: [{ type: "window", action: "minimize" }] },
      };
    }
    if (/^(?:compact|shrink)\s*(?:hearth|chat|window|yourself)?\.?$/i.test(text)) {
      return {
        handled: true,
        local: true,
        reply: "Switched Hearth to compact window size.",
        domPlan: { steps: [{ type: "window", action: "compact" }] },
      };
    }
    if (/^(?:reset)\s+(?:hearth\s+)?(?:window|position|size)\.?$/i.test(text)) {
      return {
        handled: true,
        local: true,
        reply: "Reset Hearth window to its default position on the right.",
        domPlan: { steps: [{ type: "window", action: "reset" }] },
      };
    }
    const moveSide = text.match(/^(?:move|dock|snap)\s+(?:hearth\s+|window\s+)?(?:to\s+(?:the\s+)?)?(left|right)(?:\s+side)?\.?$/i);
    if (moveSide) {
      const side = moveSide[1].toLowerCase();
      return {
        handled: true,
        local: true,
        reply: `Moved Hearth to the ${side} side.`,
        domPlan: { steps: [{ type: "window", action: "move", side }] },
      };
    }

    // 2. Direct browser navigation (`go back`, `open /Person/17009`, named staff screens, or `edit this person`)
    if (/^(?:go\s+back|back|previous\s+page|navigate\s+back)\.?$/i.test(text)) {
      return {
        handled: true,
        local: true,
        reply: "Returning to your previous Rock page.",
        domPlan: { steps: [{ type: "back" }] },
      };
    }
    const directNav = text.match(/^(?:go\s+to|navigate\s+to|open)\s+(\/[^\s]+?)\.?$/i);
    if (directNav) {
      const check = validateSameOriginRoute(directNav[1]);
      if (!check.ok) {
        return { handled: true, local: true, fenced: true, reply: check.error };
      }
      return {
        handled: true,
        local: true,
        reply: `Opening \`${escapeMdCode(check.href)}\`.`,
        domPlan: { steps: [{ type: "navigate", route: check.href }] },
      };
    }

    // 2b. Zero-LLM navigation for top CONNECT staff screens (grounded in Friday staging telemetry)
    const NAMED_SCREEN_ROUTES = [
      { re: /^(?:go\s+(?:to\s+)?|navigate\s+to\s+|open\s+)(?:staff\s+)?home(?:\s+page)?\.?$/i, route: "/staff/home", name: "Staff Home" },
      { re: /^(?:go\s+to|navigate\s+to|open)\s+(?:my\s+)?connections?(?:\s+page)?\.?$/i, route: "/connections", name: "Connections" },
      { re: /^(?:go\s+to|navigate\s+to|open)\s+groups?(?:\s+(?:and|&)\s+serving)?\.?$/i, route: "/groups", name: "Groups & Serving" },
      { re: /^(?:go\s+to|navigate\s+to|open)\s+workflows?(?:\s+config(?:uration)?)?\.?$/i, route: "/admin/general/workflows", name: "Workflow Configuration" },
      { re: /^(?:go\s+to|navigate\s+to|open)\s+short\s*links?\.?$/i, route: "/admin/cms/short-links", name: "Short Links" },
      { re: /^(?:go\s+to|navigate\s+to|open)\s+(?:cms\s+)?pages?(?:\s+admin|\s+tree)?\.?$/i, route: "/admin/cms/pages", name: "CMS Pages" },
      { re: /^(?:go\s+to|navigate\s+to|open)\s+reports?(?:\s+builder)?\.?$/i, route: "/reporting/reports", name: "Reports" },
      { re: /^(?:go\s+to|navigate\s+to|open)\s+data\s*views?\.?$/i, route: "/reporting/dataviews", name: "Data Views" },
      { re: /^(?:go\s+to|navigate\s+to|open)\s+exception(?:\s+log|\s+list|s)\.?$/i, route: "/admin/system/exceptions", name: "Exception List" },
      { re: /^(?:go\s+to|navigate\s+to|open)\s+(?:system\s+|rock\s+)?settings\.?$/i, route: "/admin/settings", name: "System Settings" },
    ];
    for (const screen of NAMED_SCREEN_ROUTES) {
      if (screen.re.test(text)) {
        const check = validateSameOriginRoute(screen.route);
        if (check.ok) {
          return {
            handled: true,
            local: true,
            reply: `Opening **${screen.name}** (\`${escapeMdCode(check.href)}\`).`,
            domPlan: { steps: [{ type: "navigate", route: check.href }] },
          };
        }
      }
    }
    if (/^(?:edit\s+(?:this\s+)?(?:person|profile)|open\s+edit\s+(?:person|profile))\.?$/i.test(text)) {
      const ctx = extractRockContext();
      if (ctx.personId) {
        const dest = `/Person/${ctx.personId}/Edit`;
        return {
          handled: true,
          local: true,
          reply: `Opening **Edit Person** (\`${dest}\`).`,
          domPlan: { steps: [{ type: "navigate", route: dest, label: `Edit Person #${ctx.personId}` }] },
        };
      }
    }

    // 2c. 0ms client-side Person lookup from visible page links or tab-scoped recent people cache
    const hasCompoundJoin = /\s+(?:and(?:\s+then)?|then)\s+|,\s*then\s+/i.test(text);
    const personNavMatch = !hasCompoundJoin
      ? text.match(/^(?:open|go\s+to|navigate\s+to|pull\s+up|view|show\s+me)\s+([a-zA-Z][a-zA-Z0-9 .'\-]{1,60}?)(?:(?:'s|’s)?\s+(?:person\s+)?profile)?\.?$/i)
      : null;
    if (personNavMatch) {
      const cached = lookupCachedOrPagePerson(personNavMatch[1]);
      if (cached) {
        const check = validateSameOriginRoute(cached.route);
        if (check.ok) {
          if (isSameCurrentRoute(check.href)) {
            return {
              handled: true,
              local: true,
              reply: `You're already on **${escapeMdCell(cached.name)}**'s profile (\`${escapeMdCode(check.href)}\`).`,
            };
          }
          return {
            handled: true,
            local: true,
            reply: `Opening **${escapeMdCell(cached.name)}** (\`${escapeMdCode(check.href)}\`).`,
            domPlan: { steps: [{ type: "navigate", route: check.href, label: cached.name }] },
          };
        }
      }
    }

    // 2d. 0ms compound navigation (`open <person>'s profile and <follow-up task>`) when destination is cached
    const compoundPersonNav = hasCompoundJoin
      ? text.match(/^(?:please\s+)?(?:open|go\s+to|navigate\s+to|pull\s+up|take\s+me\s+to|view|show\s+me)\s+([a-zA-Z][a-zA-Z0-9 .'\-]{1,60}?)(?:(?:'s|’s)?\s+(?:person\s+)?profile)\s+(?:and(?:\s+then)?|then)\s+(.+)$/i)
      : null;
    if (compoundPersonNav) {
      const cached = lookupCachedOrPagePerson(compoundPersonNav[1]);
      const followUp = String(compoundPersonNav[2] || "").trim().replace(/\.+$/, "");
      if (cached && followUp) {
        const check = validateSameOriginRoute(cached.route);
        if (check.ok && !isSameCurrentRoute(check.href)) {
          return {
            handled: true,
            local: true,
            continueFollowUp: followUp,
            reply: `Opening **${escapeMdCell(cached.name)}** (\`${escapeMdCode(check.href)}\`), then continuing: *${escapeMdCell(followUp)}*.`,
            domPlan: { steps: [{ type: "navigate", route: check.href, label: cached.name }] },
          };
        }
      }
    }

    // 3. Deterministic URL / Rock screen location query
    if (
      /^(?:what(?:'s|\s+is)?\s+(?:the\s+|my\s+|this\s+)?(?:current\s+)?(?:url|route|path|page\s*id|screen|location)(?:\s+(?:am\s+i\s+on|is\s+this))?|what\s+(?:url|route|path|page|screen)\s+am\s+i\s+on|where\s+am\s+i)\??$/i.test(
        text
      )
    ) {
      const idx = indexPage();
      return { handled: true, local: true, reply: formatLocationMarkdown(idx) };
    }

    // 4. Deterministic Page Actions / Links / Inputs inventory (strictly read-only queries)
    const hasMutatingVerb = /\b(click|fill|type|enter|edit|update|change|set|submit|save|create|delete|search|find\s+person|propose|help\s+me)\b/i.test(text);
    const controlNoun = "(?:buttons|actions|links|controls|inputs|form\\s+fields|form\\s+inputs|fields|elements)";
    const controlListRe = new RegExp(
      `^(?:what|list|show(?:\\s+me)?)\\s+(?:are\\s+)?(?:all\\s+)?(?:the\\s+)?(?:currently\\s+)?(?:visible\\s+)?${controlNoun}(?:(?:,\\s*and\\s+|,\\s*|\\s+and\\s+|\\s*\\/\\s*)${controlNoun})*\\s*(?:are\\s+)?(?:currently\\s+)?(?:visible\\s+|available\\s+|can\\s+i\\s+interact\\s+with\\s+)?(?:on\\s+(?:this|the)\\s+(?:rock\\s+)?(?:page|screen))?(?:\\s+right\\s+now)?\\??$`,
      "i"
    );
    const isPageInventory =
      !hasMutatingVerb &&
      (/^inspect\s+(?:this\s+|the\s+)?(?:rock\s+)?(?:page|screen)(?:\s+controls)?\.?$/i.test(text) || controlListRe.test(text));
    if (isPageInventory) {
      const idx = indexPage();
      return { handled: true, local: true, reply: formatPageIndexMarkdown(idx) };
    }

    return null;
  }

  let domNotifyTimer = null;
  function notifyDomChanged() {
    clearTimeout(domNotifyTimer);
    // Avoid layout thrashing on busy Rock pages when Hearth drawer is closed or mid-plan
    if (activePlanRunning || !getDrawerRect()) {
      cachedPageIndex = null;
      return;
    }
    domNotifyTimer = setTimeout(() => {
      if (activePlanRunning || !getDrawerRect()) {
        cachedPageIndex = null;
        return;
      }
      const idx = indexPage();
      window.dispatchEvent(new CustomEvent("hearth:dom-updated", { detail: idx }));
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

  function hasAnyFilledHighlight() {
    for (const root of getActiveSearchRoots()) {
      if (root.querySelector(".hearth-field-filled")) return true;
    }
    return false;
  }

  function bindDocInteractionListeners(doc) {
    if (!doc || boundFrameDocs.has(doc)) return;
    boundFrameDocs.add(doc);

    // Passive privacy-safe session activity observer + live ghost-highlight dismissal when the user interacts with the page or modal iframe
    doc.addEventListener(
      "click",
      (e) => {
        if (activePlanRunning) return;
        const target = e.target;
        if (!target || target.nodeType !== 1 || target.closest("#hearth-root") || target.closest("[data-hearth-overlay]")) return;
        const hit = target.closest(INTERACTIVE_ANCESTOR_SELECTOR);
        const label = hit ? elementLabel(hit) : "";
        const safeInteractive = !!(hit && label && !isSensitiveField(hit, label));
        const confirmedSubmit = !!(
          activeSubmitStopEl &&
          (target === activeSubmitStopEl ||
            activeSubmitStopEl.contains(target) ||
            (hit && (hit === activeSubmitStopEl || activeSubmitStopEl.contains(hit) || hit.contains(activeSubmitStopEl))))
        );
        if (confirmedSubmit) {
          const submitName = (safeInteractive ? label : "") || activeSubmitStopLabel;
          if (submitName) {
            recordUserActivity({
              type: "click",
              label: submitName,
              submitGuarded: true,
              confirmedSubmit: true,
            });
          }
          clearSpotlight({ clearFilled: true, hideCursor: true });
          notifyDomChanged();
          return;
        }

        const hadHighlight = !!(activeRing || activeSubmitStopEl || hasAnyFilledHighlight());
        const prevSubmitLabel = activeSubmitStopLabel;
        if (safeInteractive) {
          recordUserActivity({
            type: "click",
            label,
            detail: prevSubmitLabel ? `cleared "${prevSubmitLabel}" highlight` : undefined,
            submitGuarded: isSubmitGuarded(hit),
            dismissedSubmit: !!prevSubmitLabel,
            dismissedSubmitLabel: prevSubmitLabel || undefined,
          });
          if (hadHighlight) {
            clearSpotlight({ clearFilled: true, hideCursor: true });
            notifyDomChanged();
          }
          return;
        }

        if (hadHighlight) {
          clearSpotlight({ clearFilled: true, hideCursor: true, reason: "clicked off on page" });
          notifyDomChanged();
        }
      },
      true
    );

    doc.addEventListener(
      "focusout",
      (e) => {
        if (activePlanRunning) return;
        const el = e.target;
        if (!el || el.nodeType !== 1 || el.closest("#hearth-root") || el.closest("[data-hearth-overlay]")) return;
        if (!activeRing && !hasAnyFilledHighlight()) return;
        requestAnimationFrame(() => reconcileActiveOverlays("control closed"));
        setTimeout(() => reconcileActiveOverlays("control closed"), 180);
      },
      true
    );

    doc.addEventListener(
      "input",
      (e) => {
        if (activePlanRunning) return;
        const el = e.target;
        if (!el || el.nodeType !== 1 || el.closest("#hearth-root") || el.closest("[data-hearth-overlay]")) return;
        const filled = el.classList.contains("hearth-field-filled") ? el : el.closest(".hearth-field-filled");
        if (filled) filled.classList.remove("hearth-field-filled");
      },
      true
    );

    doc.addEventListener(
      "change",
      (e) => {
        if (activePlanRunning) return;
        const el = e.target;
        if (!el || el.nodeType !== 1 || el.closest("#hearth-root") || el.closest("[data-hearth-overlay]")) return;
        const filled = el.classList.contains("hearth-field-filled") ? el : el.closest(".hearth-field-filled");
        if (filled) filled.classList.remove("hearth-field-filled");
        const label = elementLabel(el);
        if (!label || isSensitiveField(el, label)) return;
        let detail = "";
        if (el.tagName === "INPUT" && (el.type === "checkbox" || el.type === "radio")) {
          detail = el.checked ? "checked" : "unchecked";
        } else if (el.tagName === "SELECT") {
          detail = (el.options?.[el.selectedIndex]?.textContent || "").trim().slice(0, 48);
        } else if (typeof el.value === "string") {
          detail = `updated (${el.value.length} chars)`;
        }
        recordUserActivity({ type: "edit", label, detail });
      },
      true
    );
  }

  function bindModalFrameListeners() {
    for (const mf of getVisibleModalFrames()) {
      bindDocInteractionListeners(mf.doc);
    }
  }

  function notifyModalFrameChanged() {
    bindModalFrameListeners();
    reconcileActiveOverlays("control closed");
    notifyDomChanged();
  }

  let observerStarted = false;
  function startDomObserver() {
    if (observerStarted || !document.body) return;
    observerStarted = true;
    completePendingNavArrival();
    recordCurrentPersonIfApplicable();
    const initTitle = String(document.title || "").split("|")[0].trim();
    recordUserActivity({ type: "visit", label: initTitle || location.pathname });
    indexPage();
    bindWebFormsHook();
    window.addEventListener("load", bindWebFormsHook);
    window.addEventListener("popstate", () => {
      clearSpotlight({ clearFilled: true, hideCursor: true, reason: "navigated away" });
      recordUserActivity({ type: "visit", label: String(document.title || "").split("|")[0].trim() || location.pathname });
      notifyDomChanged();
    });
    window.addEventListener("hashchange", () => {
      clearSpotlight({ clearFilled: true, hideCursor: true, reason: "navigated away" });
      notifyDomChanged();
    });

    bindDocInteractionListeners(document);
    bindModalFrameListeners();

    try {
      const isOverlayNode = (n) =>
        n && n.nodeType === 1 && (n.id === "hearth-root" || n.dataset?.hearthOverlay === "1");
      const mo = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.target && (m.target.id === "hearth-root" || m.target.dataset?.hearthOverlay === "1")) continue;
          const touchedApp =
            [...m.addedNodes].some((n) => !isOverlayNode(n)) ||
            [...m.removedNodes].some((n) => !isOverlayNode(n));
          if (touchedApp) {
            bindModalFrameListeners();
            reconcileActiveOverlays("control closed");
            notifyDomChanged();
            break;
          }
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
    } catch {}
  }

  function recordApprovalCommit(title, message) {
    return recordUserActivity({
      type: "approve",
      label: String(title || "Approved action").slice(0, 64),
      detail: String(message || "").slice(0, 64),
      confirmedSubmit: true,
    });
  }

  window.__HEARTH_DRIVER__ = {
    extractRockContext,
    indexPage,
    inspectPage,
    getCachedIndex,
    tryDeterministicCommand,
    clickSafe,
    fillField,
    runPlan,
    clearSpotlight,
    reconcileActiveOverlays,
    notifyModalFrameChanged,
    dismissAllHelpers,
    showSpotlight,
    isGuidedMotionEnabled,
    setGuidedMotionEnabled,
    setFencedRoutes,
    isFencedRoute,
    validateSameOriginRoute,
    redactUrlString,
    rememberPersonRoute,
    recordApprovalCommit,
    getRecentActivity,
    clearUserActivity,
    startDomObserver,
    glideCursorTo,
    ensureElementUnobstructed,
    resetDrawerDodge,
  };
})();
