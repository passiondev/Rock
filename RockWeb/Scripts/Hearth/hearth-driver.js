// Hearth Production DOM Co-Browsing & Guided Cursor Driver for Rock RMS v19.4.4
// Inspects real Rock WebForms & Obsidian Vue 3 pages, extracts Rock PageId/PersonId/WorkflowId/ConnectionRequestId,
// glides a visible Hearth cursor from the chat action bubble to controls (auto-dodging the drawer if obscured),
// highlights controls in cyan, clicks into inputs before typing, navigates/goes back with instant progress feedback,
// supports an Instant/Fast mode toggle, and ALWAYS hard-stops right before Save/Submit/Send/Delete.
(() => {
  if (window.__HEARTH_DRIVER__) return;

  const SUBMIT_GUARD_RE = /\b(save|submit|send|queue|delete|remove|destroy|publish|approve|archive|reset|confirm|merge|finish|complete)\b/i;
  const POSTBACK_SUBMIT_RE = /__doPostBack\s*\(\s*['"][^'"]{0,200}(save|submit|send|delete|remove|approve|confirm|publish|merge|finish|complete)/i;
  const WEBFORMS_SUBMIT_ID_RE = /(^|[_\-$])(btn|lb|lnk)(Save|Submit|Send|Delete|Remove|Approve|Confirm|Publish|Merge)/i;
  const SENSITIVE_FIELD_RE = /(password|passwd|secret|apikey|api_key|token|ssn|social\s*security|routing|account\s*number|card\s*number|cvv|giving|tithe|donation|contribution|bgc|background\s*check|pastoral|counseling|benevolence|salary)/i;
  const SENSITIVE_QUERY_PARAM_RE = /(token|key|secret|password|passwd|auth|sig|signature|code|session|cookie|ssn|rckipid)/i;
  const STORAGE_GUIDED_KEY = "passion.hearth.guidedMotion.v1";
  let fencedRoutePrefixes = ["/giving", "/finance", "/checkin", "/check-in"];
  let cachedPageIndex = null;

  function setFencedRoutes(prefixes) {
    if (Array.isArray(prefixes) && prefixes.length) {
      fencedRoutePrefixes = prefixes.map((p) => String(p || "").toLowerCase()).filter(Boolean);
    }
  }

  function isFencedRoute(route) {
    const r = String(route || "").toLowerCase();
    return fencedRoutePrefixes.some((p) => r.includes(p));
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
      z-index: 2147483000;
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
      top: -30px;
      left: 0;
      white-space: nowrap;
      padding: 4px 8px 4px 10px;
      border-radius: 999px;
      background: #1c1a17;
      color: #ffffff;
      font: 700 11px/1.1 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif;
      letter-spacing: 0.02em;
      box-shadow: 0 6px 16px -4px rgba(0, 0, 0, 0.35);
      display: inline-flex;
      align-items: center;
      gap: 6px;
      pointer-events: auto;
    }
    .hearth-spotlight-dismiss {
      width: 16px;
      height: 16px;
      border: 0;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.18);
      color: #ffffff;
      font: 700 11px/1 -apple-system, sans-serif;
      display: inline-grid;
      place-items: center;
      cursor: pointer;
      padding: 0;
    }
    .hearth-spotlight-dismiss:hover { background: rgba(255, 255, 255, 0.34); }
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
    .hearth-cursor {
      position: fixed;
      top: 0;
      left: 0;
      z-index: 2147483002;
      pointer-events: none;
      display: flex;
      align-items: flex-start;
      gap: 6px;
      opacity: 0;
      will-change: transform, opacity;
      transition: opacity 200ms ease;
    }
    .hearth-cursor.visible { opacity: 1; }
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
      z-index: 2147483001;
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
    el.scrollIntoView({ behavior: isGuidedMotionEnabled() ? "smooth" : "auto", block: "center", inline: "center" });
    if (isGuidedMotionEnabled()) await sleep(240);

    const drawerRect = getDrawerRect();
    if (!drawerRect) return;
    const r = el.getBoundingClientRect();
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
    await sleep(isGuidedMotionEnabled() ? 360 : 40);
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

  async function glideCursorTo(x, y, label, { submitStop = false, durationMs = 520 } = {}) {
    if (!isGuidedMotionEnabled()) return;
    clearTimeout(cursorHideTimer);
    const cur = ensureCursor();
    setCursorLabel(label, submitStop);

    const start = cursorPos || getDrawerActionOrigin();
    const dx = x - start.x;
    const dy = y - start.y;
    const dist = Math.hypot(dx, dy);
    const dur = Math.max(220, Math.min(700, Math.round(durationMs * Math.min(1.25, Math.max(0.55, dist / 480)))));

    const cx = (start.x + x) / 2;
    const cy = (start.y + y) / 2 - Math.min(90, Math.max(24, dist * 0.14));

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
      const fallbackTimer = setTimeout(finish, dur + 250);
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
    await sleep(130);
    cur.classList.remove("pressing");
    await sleep(90);
  }

  function showNavigationProgress(label) {
    try {
      document.querySelectorAll(".hearth-nav-bar, .hearth-nav-toast").forEach((n) => n.remove());
      const bar = document.createElement("div");
      bar.className = "hearth-nav-bar";
      bar.dataset.hearthOverlay = "1";
      document.body.appendChild(bar);
      requestAnimationFrame(() => {
        bar.style.width = "84%";
      });

      const toast = document.createElement("div");
      toast.className = "hearth-nav-toast";
      toast.dataset.hearthOverlay = "1";
      const dot = document.createElement("span");
      dot.className = "hearth-nav-dot";
      const txt = document.createElement("span");
      txt.textContent = label;
      toast.appendChild(dot);
      toast.appendChild(txt);
      document.body.appendChild(toast);

      // Auto-expire if browser navigation is canceled or history.back() is a no-op
      setTimeout(() => {
        bar.remove();
        toast.remove();
      }, 8000);
    } catch {}
  }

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

  function dismissAllHelpers() {
    clearTimeout(cursorHideTimer);
    clearTimeout(dodgeRestoreTimer);
    clearSpotlight();
    if (cursorEl) cursorEl.classList.remove("visible");
    cursorPos = null;
    document.querySelectorAll(".hearth-click-ripple, .hearth-nav-bar, .hearth-nav-toast").forEach((n) => n.remove());
    document.querySelectorAll(".hearth-field-filled").forEach((n) => n.classList.remove("hearth-field-filled"));
  }

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (activeRing || (cursorEl && cursorEl.classList.contains("visible"))) {
        dismissAllHelpers();
      }
    }
  });

  function showSpotlight(el, label, { submitStop = false, autoClearMs = 0 } = {}) {
    clearSpotlight();
    if (!el || !el.getBoundingClientRect) return;

    const ring = document.createElement("div");
    ring.className = "hearth-spotlight-ring" + (submitStop ? " submit-stop" : "");
    ring.dataset.hearthOverlay = "1";
    const tag = document.createElement("div");
    tag.className = "hearth-spotlight-tag";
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
      dismissAllHelpers();
    });
    tag.appendChild(lblSpan);
    tag.appendChild(dismissBtn);
    ring.appendChild(tag);
    document.body.appendChild(ring);
    activeRing = ring;

    let rafPending = false;
    const place = () => {
      rafPending = false;
      if (!document.body.contains(el)) return clearSpotlight();
      const r = el.getBoundingClientRect();
      ring.style.left = `${Math.max(4, r.left - 4)}px`;
      ring.style.top = `${Math.max(4, r.top - 4)}px`;
      ring.style.width = `${r.width + 8}px`;
      ring.style.height = `${r.height + 8}px`;
      if (submitStop) {
        const spaceRight = window.innerWidth - r.right;
        if (spaceRight < 260) {
          tag.style.left = "auto";
          tag.style.right = "calc(100% + 10px)";
        } else {
          tag.style.left = "calc(100% + 10px)";
          tag.style.right = "auto";
        }
      }
    };
    const schedulePlace = () => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(place);
    };
    place();

    window.addEventListener("scroll", schedulePlace, { passive: true, capture: true });
    window.addEventListener("resize", schedulePlace, { passive: true });
    let ro = null;
    if (typeof ResizeObserver === "function") {
      ro = new ResizeObserver(schedulePlace);
      ro.observe(el);
    }

    const onUserClick = () => {
      clearSpotlight();
      if (cursorEl) cursorEl.classList.remove("visible");
    };
    if (submitStop) el.addEventListener("click", onUserClick, { once: true });

    stopBeaconCleanup = () => {
      window.removeEventListener("scroll", schedulePlace, { capture: true });
      window.removeEventListener("resize", schedulePlace);
      if (ro) ro.disconnect();
      if (submitStop) el.removeEventListener("click", onUserClick);
    };

    if (autoClearMs > 0) {
      setTimeout(() => {
        if (activeRing === ring) clearSpotlight();
      }, autoClearMs);
    }
  }

  function isVisible(el) {
    if (!el || el.closest("#hearth-root") || el.closest("[data-hearth-overlay]")) return false;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function isContentEditableControl(el) {
    if (!el || el.nodeType !== 1) return false;
    const ce = el.getAttribute("contenteditable");
    return el.isContentEditable === true || ce === "" || ce === "true" || ce === "plaintext-only";
  }

  function elementLabel(el) {
    if (!el) return "";
    if (el.getAttribute("aria-label")) return el.getAttribute("aria-label").trim();
    if (el.getAttribute("title")) return el.getAttribute("title").trim();
    const attrPlaceholder = (el.getAttribute("placeholder") || "").trim();
    if (isContentEditableControl(el) && attrPlaceholder) return attrPlaceholder.slice(0, 72);
    if (el.id) {
      const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lbl) return lbl.textContent.replace(/\s+/g, " ").trim();
    }
    const fg = el.closest(".form-group, .rock-form-group");
    if (fg && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || isContentEditableControl(el))) {
      const lbl = fg.querySelector("label");
      if (lbl) return lbl.textContent.replace(/\s+/g, " ").trim();
    }
    const isValBtn = el.tagName === "INPUT" && (el.type === "submit" || el.type === "button");
    return (isValBtn && el.value ? el.value : el.textContent || el.placeholder || attrPlaceholder || el.name || el.id || el.tagName)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 72);
  }

  function isSubmitGuarded(el) {
    if (!el) return false;
    // Inspect both the clicked node and its closest interactive ancestor (blocks child <i>/<span> bypasses)
    const target = el.closest("button, a, input, [role='button']") || el;
    const nodes = target === el ? [el] : [el, target];
    for (const node of nodes) {
      if (node.dataset?.hearthSubmitGuard === "true") return true;
      const label = elementLabel(node);
      const nativeType = String(node.type || node.getAttribute("type") || "").toLowerCase();
      const href = node.getAttribute("href") || "";
      const onclick = node.getAttribute("onclick") || "";
      const idAndName = `${node.id || ""} ${node.getAttribute("name") || ""}`;
      const isImplicitFormSubmit = node.tagName === "BUTTON" && nativeType === "submit" && !!node.closest("form");
      if (
        nativeType === "submit" ||
        isImplicitFormSubmit ||
        SUBMIT_GUARD_RE.test(label) ||
        POSTBACK_SUBMIT_RE.test(href) ||
        POSTBACK_SUBMIT_RE.test(onclick) ||
        WEBFORMS_SUBMIT_ID_RE.test(idAndName)
      ) {
        return true;
      }
    }
    return false;
  }

  function isSensitiveField(el, label) {
    if (!el) return false;
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (type === "password") return true;
    const meta = `${label || ""} ${el.id || ""} ${el.name || ""} ${el.placeholder || el.getAttribute("placeholder") || ""}`;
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
    const activeModal = modalEl
      ? (modalEl.querySelector(".modal-title, h1, h2, h3, h4")?.textContent || "Open dialog").replace(/\s+/g, " ").trim().slice(0, 80)
      : null;

    return {
      url: location.href,
      origin: location.origin,
      pathname: location.pathname,
      search: location.search,
      hash: location.hash,
      queryParams: extractSafeQueryParams(qs),
      route: path,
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
      if (u.origin === location.origin) return (u.pathname + u.search + u.hash).slice(0, 160);
      if (u.protocol === "https:") return `${u.origin}${u.pathname}`.slice(0, 160);
    } catch {}
    return null;
  }

  function indexPage() {
    const buttons = [];
    const links = [];
    const inputs = [];
    const tabs = [];
    const refWrites = [];
    const seenButtons = new Set();
    let refCounter = 1;

    const btnNodes = document.querySelectorAll("button, a.btn, input[type='submit'], input[type='button'], [role='button'], .nav-tabs a, [role='tab']");
    for (const el of btnNodes) {
      if (buttons.length >= 45) break;
      if (!isVisible(el)) continue;
      const label = elementLabel(el);
      if (!label) continue;
      seenButtons.add(el);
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

    const linkNodes = document.querySelectorAll("a[href]");
    const seenLinkKeys = new Set();
    for (const el of linkNodes) {
      if (links.length >= 30) break;
      if (seenButtons.has(el) || !isVisible(el)) continue;
      const href = normalizeHrefForIndex(el);
      if (!href) continue;
      const label = elementLabel(el);
      if (!label) continue;
      const dedupeKey = `${label.toLowerCase()}|${href}`;
      if (seenLinkKeys.has(dedupeKey)) continue;
      seenLinkKeys.add(dedupeKey);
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

    const inputNodes = document.querySelectorAll(
      "input:not([type='hidden']):not([type='submit']):not([type='button']), textarea, select, [contenteditable='true'], [contenteditable=''], [contenteditable='plaintext-only'], [role='textbox']"
    );
    const seenInputs = new Set();
    for (const el of inputNodes) {
      if (inputs.length >= 30) break;
      if (seenInputs.has(el) || !isVisible(el)) continue;
      seenInputs.add(el);
      const isCE = isContentEditableControl(el);
      const label = elementLabel(el);
      if (isSensitiveField(el, label)) continue;
      const ref = `fld-${refCounter++}`;
      refWrites.push([el, ref]);
      const entry = {
        ref,
        id: el.id || null,
        tag: isCE ? "contenteditable" : el.tagName.toLowerCase(),
        type: isCE ? "richtext" : (el.type || "").toLowerCase(),
        label,
        value: isCE
          ? (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120)
          : el.type === "checkbox" || el.type === "radio"
          ? String(!!el.checked)
          : (el.value || "").slice(0, 120),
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

    // Batch dataset writes after layout reads to prevent layout thrashing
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

  function findElement(query) {
    if (!query) return null;
    try {
      if (/^[#.\[]|^[a-z]+[#.\[]/i.test(query)) {
        const direct = document.querySelector(query);
        if (direct && isVisible(direct)) return direct;
      }
    } catch {}

    const byRef = document.querySelector(`[data-hearth-ref="${CSS.escape(query)}"]`);
    if (byRef && isVisible(byRef)) return byRef;

    const lower = query.toLowerCase();
    const candidates = [
      ...document.querySelectorAll(
        "button, a.btn, a[href], input, textarea, select, [contenteditable='true'], [contenteditable=''], [contenteditable='plaintext-only'], [role='textbox'], [role='button'], [role='tab']"
      ),
    ].filter(isVisible);
    return (
      candidates.find((el) => elementLabel(el).toLowerCase() === lower) ||
      candidates.find((el) => elementLabel(el).toLowerCase().includes(lower)) ||
      null
    );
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
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    if (emitChange) {
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  async function clickSafe(query) {
    const el = findElement(query);
    if (!el) return { ok: false, error: `Could not find visible control "${query}".` };
    const interactive = el.closest("button, a, input, [role='button']") || el;
    const label = elementLabel(interactive);
    const guided = isGuidedMotionEnabled();

    await ensureElementUnobstructed(interactive);
    const r = interactive.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;

    if (isSubmitGuarded(el)) {
      if (guided) {
        await glideCursorTo(Math.max(12, r.left - 8), cy, `Stopped before "${label}"`, { submitStop: true });
      }
      showSpotlight(interactive, `Stopped before "${label}" — review & click to submit`, { submitStop: true });
      return {
        ok: true,
        stoppedBeforeSubmit: true,
        label,
        message: `Highlighted "${label}" and stopped before submitting for human review.`,
      };
    }

    if (guided) {
      await glideCursorTo(cx, cy, `Clicking ${label}`);
      showSpotlight(interactive, `Hearth clicking: ${label}`, { autoClearMs: 1100 });
      await sleep(300);
      await animateClickAt(cx, cy);
      interactive.click();
      await sleep(200);
      hideCursorSoon(900);
    } else {
      interactive.click();
    }
    return { ok: true, stoppedBeforeSubmit: false, label, message: `Clicked "${label}".` };
  }

  async function fillField(target, value) {
    const el = findElement(target);
    if (!el) return { ok: false, error: `Input "${target}" not found on this page.` };
    const tag = el.tagName;
    const isCE = isContentEditableControl(el);
    if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT" && !isCE) {
      return { ok: false, error: `Target "${target}" is not a fillable form control.` };
    }
    if (el.disabled || el.readOnly) {
      return { ok: false, error: `Input "${elementLabel(el)}" is disabled or read-only.` };
    }
    const label = elementLabel(el);
    if (isSensitiveField(el, label)) {
      return { ok: false, error: `Blocked by Sensitive Field Fence: Hearth will not read or write "${label}".` };
    }

    const guided = isGuidedMotionEnabled();
    await ensureElementUnobstructed(el);
    const r = el.getBoundingClientRect();
    const cx = r.left + Math.min(r.width * 0.35, 80);
    const cy = r.top + r.height / 2;

    if (guided) {
      await glideCursorTo(cx, cy, `Filling ${label}`);
      showSpotlight(el, `Hearth filling: ${label}`);
      await animateClickAt(cx, cy);
    }

    if (isCE) {
      el.click();
      await sleep(guided ? 120 : 40);
    }
    el.focus();
    el.classList.add("hearth-field-filled");

    const str = String(value ?? "");
    if (isCE) {
      if (!guided) {
        setContentEditableValue(el, str, { emitChange: true });
      } else {
        const step = str.length > 90 ? Math.max(4, Math.ceil(str.length / 22)) : Math.max(1, Math.ceil(str.length / 18));
        for (let i = step; i < str.length; i += step) {
          setContentEditableValue(el, str.slice(0, i), { emitChange: false });
          await sleep(22);
        }
        setContentEditableValue(el, str, { emitChange: true });
      }
      return { ok: true, label };
    }
    if (tag === "INPUT" && (el.type === "checkbox" || el.type === "radio")) {
      const wantChecked = /^(true|1|yes|on|checked)$/i.test(str.trim());
      if (el.checked !== wantChecked) {
        el.checked = wantChecked;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
      return { ok: true, label };
    }

    if (tag === "SELECT") {
      const opts = [...el.options];
      const exact = opts.find((o) => o.value === str) || opts.find((o) => o.textContent.trim().toLowerCase() === str.trim().toLowerCase());
      if (!exact) {
        return { ok: false, error: `Option "${str}" not found in "${label}".` };
      }
      setNativeValue(el, exact.value, { emitChange: true });
      if (guided) await sleep(160);
      return { ok: true, label };
    }

    if (!guided) {
      setNativeValue(el, str, { emitChange: true });
    } else {
      // Emit input events during visual typing, and emit change ONCE at final value (avoids WebForms AutoPostBack firing mid-typing)
      const step = str.length > 90 ? Math.max(4, Math.ceil(str.length / 22)) : Math.max(1, Math.ceil(str.length / 18));
      for (let i = step; i < str.length; i += step) {
        setNativeValue(el, str.slice(0, i), { emitChange: false });
        await sleep(22);
      }
      setNativeValue(el, str, { emitChange: true });
    }
    return { ok: true, label };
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
    const scope = filledEl?.closest("form, .modal, .panel") || document;
    const candidates = [...scope.querySelectorAll("button, a.btn, input[type='submit'], input[type='button'], [role='button']")].filter(
      (el) => isVisible(el) && isSubmitGuarded(el)
    );
    if (candidates.length) return candidates[0];
    if (scope !== document) {
      return [...document.querySelectorAll("button, a.btn, input[type='submit'], input[type='button'], [role='button']")].find(
        (el) => isVisible(el) && isSubmitGuarded(el)
      ) || null;
    }
    return null;
  }

  async function runPlan(plan) {
    const log = [];
    cursorPos = null;
    clearTimeout(dodgeRestoreTimer);
    let stoppedOnSubmit = false;
    let lastFilledEl = null;
    try {
      for (const step of plan?.steps || []) {
        if (step.type === "navigate" && step.route) {
          const check = validateSameOriginRoute(step.route);
          if (!check.ok) {
            log.push(check.error);
            return { ok: false, navigating: false, log };
          }
          log.push(`Opening ${check.href}…`);
          showNavigationProgress(`Hearth opening ${check.href}…`);
          location.assign(check.href);
          return { ok: true, navigating: true, log };
        } else if (step.type === "back") {
          log.push("Going back to previous page…");
          showNavigationProgress("Hearth returning to previous page…");
          history.back();
          return { ok: true, navigating: true, log };
        } else if (step.type === "click") {
          const res = await clickSafe(step.target);
          log.push(res.message || res.error);
          if (res.stoppedBeforeSubmit) {
            stoppedOnSubmit = true;
            return { ok: true, stoppedBeforeSubmit: true, log };
          }
        } else if (step.type === "fill") {
          const elBefore = findElement(step.target);
          const res = await fillField(step.target, step.value);
          if (res.ok && elBefore) lastFilledEl = elBefore;
          log.push(res.ok ? `Filled "${res.label}"` : res.error);
        } else if (step.type === "window") {
          const action = String(step.action || "compact").toLowerCase();
          window.dispatchEvent(new CustomEvent("hearth:window-control", {
            detail: { action, side: step.side, x: step.x, y: step.y, width: step.width, height: step.height },
          }));
          log.push(`Adjusted Hearth window (${action})`);
          await sleep(isGuidedMotionEnabled() ? 240 : 25);
        } else if (step.type === "stop_before_submit") {
          const el = findElement(step.target);
          if (!el) {
            log.push(`Could not locate submit target "${step.target}" — stopped safely.`);
            return { ok: false, stoppedBeforeSubmit: true, log };
          }
          const interactive = el.closest("button, a, input, [role='button']") || el;
          const label = elementLabel(interactive);
          await ensureElementUnobstructed(interactive);
          const r = interactive.getBoundingClientRect();
          if (isGuidedMotionEnabled()) {
            await glideCursorTo(Math.max(12, r.left - 8), r.top + r.height / 2, `Review & click "${label}"`, { submitStop: true });
          }
          showSpotlight(interactive, step.banner || `Ready for your review — click "${label}"`, { submitStop: true });
          log.push(`Stopped right before "${label}" for human review`);
          stoppedOnSubmit = true;
          return { ok: true, stoppedBeforeSubmit: true, submitLabel: label, log };
        }
      }

      // Mechanical invariant: if form fields were filled without an explicit stop_before_submit step,
      // automatically spotlight the form's submit-guarded button so the human always reviews before saving.
      if (lastFilledEl && !stoppedOnSubmit) {
        const submitEl = findNearestSubmitControl(lastFilledEl);
        if (submitEl) {
          const label = elementLabel(submitEl);
          await ensureElementUnobstructed(submitEl);
          const r = submitEl.getBoundingClientRect();
          if (isGuidedMotionEnabled()) {
            await glideCursorTo(Math.max(12, r.left - 8), r.top + r.height / 2, `Review & click "${label}"`, { submitStop: true });
          }
          showSpotlight(submitEl, `Ready for your review — click "${label}"`, { submitStop: true });
          log.push(`Auto-stopped before "${label}" for human review`);
          stoppedOnSubmit = true;
          return { ok: true, stoppedBeforeSubmit: true, submitLabel: label, log };
        }
      }

      hideCursorSoon(900);
      return { ok: true, stoppedBeforeSubmit: false, log };
    } finally {
      if (!stoppedOnSubmit) {
        clearSpotlight();
        dodgeRestoreTimer = setTimeout(resetDrawerDodge, 1200);
      }
    }
  }

  function escapeMdCell(s) {
    return String(s ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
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

    lines.push(`**Current Page:** ${idx.heading || idx.title || idx.pathname}`);
    lines.push(`- **URL:** \`${idx.url}\``);
    if (ids.length) lines.push(`- **Rock Context:** ${ids.join(" · ")}`);
    if (idx.breadcrumbs?.length) lines.push(`- **Path:** ${idx.breadcrumbs.join(" > ")}`);
    if (idx.activeModal) lines.push(`- **Open Dialog:** ${idx.activeModal}`);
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
          ? `options: ${f.options.slice(0, 6).join(", ")}${f.options.length > 6 ? "…" : ""}`
          : f.value
          ? `\`${f.value.slice(0, 48)}\``
          : f.placeholder
          ? `placeholder: ${f.placeholder.slice(0, 48)}`
          : "(empty)";
        lines.push(`| \`${f.ref}\` | ${escapeMdCell(f.label)}${f.required ? " *" : ""} | ${typeDesc} | ${escapeMdCell(detail)} |`);
      }
    }

    if (idx.links.length) {
      lines.push("", "**Visible Links**", "", "| Ref | Label | Destination |", "|---|---|---|");
      for (const l of idx.links.slice(0, 16)) {
        lines.push(`| \`${l.ref}\` | ${escapeMdCell(l.label)} | \`${escapeMdCell(l.href)}\` |`);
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
      `**Location:** ${idx.heading || idx.title || idx.pathname}`,
      `- **Full URL:** \`${idx.url}\``,
      `- **Route:** \`${idx.route}\``,
    ];
    if (idx.pageId) lines.push(`- **Page ID:** \`${idx.pageId}\``);
    if (idx.personId) lines.push(`- **Person ID:** \`${idx.personId}\``);
    if (idx.connectionRequestId) lines.push(`- **Connection Request ID:** \`${idx.connectionRequestId}\``);
    if (idx.workflowId) lines.push(`- **Workflow ID:** \`${idx.workflowId}\``);
    if (idx.groupId) lines.push(`- **Group ID:** \`${idx.groupId}\``);
    if (idx.blockId) lines.push(`- **Block ID:** \`${idx.blockId}\``);
    const qKeys = Object.keys(idx.queryParams || {});
    if (qKeys.length) {
      lines.push(`- **Query Params:** ${qKeys.map((k) => `\`${k}=${idx.queryParams[k]}\``).join(", ")}`);
    }
    if (idx.breadcrumbs?.length) lines.push(`- **Breadcrumbs:** ${idx.breadcrumbs.join(" > ")}`);
    if (idx.activeModal) lines.push(`- **Open Dialog:** ${idx.activeModal}`);
    return lines.join("\n");
  }

  function tryDeterministicCommand(rawPrompt) {
    const text = String(rawPrompt || "").trim();
    if (!text || text.length > 240) return null;

    const currentRoute = location.pathname + location.search;
    if (isFencedRoute(currentRoute)) {
      return {
        handled: true,
        local: true,
        fenced: true,
        reply: `Hearth is disabled on \`${currentRoute}\` in Phase 1. Giving, Finance, and Sunday Check-In remain strictly isolated.`,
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

    // 2. Direct browser navigation (`go back`, `open /Person/17009`)
    if (/^(?:go\s+back|back|previous\s+page|navigate\s+back)\.?$/i.test(text)) {
      return {
        handled: true,
        local: true,
        reply: "Returning to your previous Rock page.",
        domPlan: { steps: [{ type: "back" }] },
      };
    }
    const directNav = text.match(/^(?:go\s+to|navigate\s+to|open)\s+(\/[^\s]+)\.?$/i);
    if (directNav) {
      const check = validateSameOriginRoute(directNav[1]);
      if (!check.ok) {
        return { handled: true, local: true, fenced: true, reply: check.error };
      }
      return {
        handled: true,
        local: true,
        reply: `Opening \`${check.href}\`.`,
        domPlan: { steps: [{ type: "navigate", route: check.href }] },
      };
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
    domNotifyTimer = setTimeout(() => {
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

  let observerStarted = false;
  function startDomObserver() {
    if (observerStarted || !document.body) return;
    observerStarted = true;
    indexPage();
    bindWebFormsHook();
    window.addEventListener("load", bindWebFormsHook);
    window.addEventListener("popstate", notifyDomChanged);
    window.addEventListener("hashchange", notifyDomChanged);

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
            notifyDomChanged();
            break;
          }
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
    } catch {}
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
    dismissAllHelpers,
    showSpotlight,
    isGuidedMotionEnabled,
    setGuidedMotionEnabled,
    setFencedRoutes,
    isFencedRoute,
    startDomObserver,
    glideCursorTo,
    ensureElementUnobstructed,
    resetDrawerDodge,
  };
})();
