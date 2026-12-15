// Passion OS Phase 1 Trojan Horse: Production Shadow DOM Hearth Window for Rock RMS v19.4.4
// Warm Alabaster Liquid Glass with Settings pop-out, multi-page Settings view,
// letter-level reasoning picker (B / A / S / S+), Thinking effort control (Off / Low / Med / High),
// movable & 4-corner resizable floating shell, and hardened XSS-safe Markdown rendering.
(() => {
  // Never mount a second Hearth drawer inside same-origin Rock modal iframes (Child Pages, Page Properties, Block Config, etc.)
  try {
    if (window.self !== window.top) return;
  } catch {
    return;
  }
  if (document.getElementById("hearth-root")) return;

  const cfg = window.__HEARTH__ || {};
  const API_BASE = (cfg.apiBase || "/api/Hearth").replace(/\/+$/, "");
  const ASSET_BASE = (cfg.assetBase || "/Scripts/Hearth/assets").replace(/\/+$/, "");
  const ASSET_V = encodeURIComponent(cfg.version || "1.0.20");
  const spriteUrl = (file) => `${ASSET_BASE}/${file}?v=${ASSET_V}`;
  const prefersReducedMotion = () => {
    try { return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true; } catch { return false; }
  };
  const motionAllowed = () => !prefersReducedMotion() && window.__HEARTH_DRIVER__?.isGuidedMotionEnabled?.() !== false;
  const STORAGE_OPEN_KEY = "passion.hearth.open.v1";
  const STORAGE_MSGS_KEY = "passion.hearth.messages.v1";
  const STORAGE_RECT_KEY = "passion.hearth.windowRect.v1";
  const STORAGE_TIER_KEY = "passion.hearth.tier.v2";
  const STORAGE_THINK_KEY = "passion.hearth.thinking.v1";
  const STORAGE_CHIPS_HIDDEN_KEY = "passion.hearth.chipsHidden.v1";
  const STORAGE_FOCUS_KEY = "passion.hearth.inputFocused.v1";
  const STORAGE_PENDING_CONTINUE_KEY = "passion.hearth.pendingContinue.v1";
  const PENDING_CONTINUE_TTL_MS = 45000;
  const MAX_CONTINUE_HOPS = 2;

  const FALLBACK_TIERS = [
    { id: "B", label: "B", description: "Fast" },
    { id: "A", label: "A", description: "Balanced" },
    { id: "S", label: "S", description: "Deep" },
    { id: "S+", label: "S+", description: "Max" },
  ];
  const FALLBACK_THINKING = [
    { id: "off", label: "Off" },
    { id: "low", label: "Low" },
    { id: "medium", label: "Med" },
    { id: "high", label: "High" },
  ];

  function isFiniteNum(v) {
    return v !== null && v !== undefined && v !== "" && typeof v !== "boolean" && Number.isFinite(Number(v));
  }

  function loadStoredChoice(key, allowedIds) {
    try {
      const v = localStorage.getItem(key);
      if (v && allowedIds.includes(v)) return v;
    } catch {}
    return null;
  }

  function saveStoredChoice(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch {}
  }

  function defaultWindowRect() {
    const w = Math.min(430, Math.max(320, window.innerWidth - 24));
    const h = Math.max(420, window.innerHeight - 24);
    return { left: Math.max(12, window.innerWidth - w - 12), top: 12, width: w, height: h };
  }

  function clampWindowRect(r) {
    const minW = 320;
    const minH = 380;
    const maxW = Math.max(minW, window.innerWidth - 24);
    const maxH = Math.max(minH, window.innerHeight - 24);
    const width = Math.min(maxW, Math.max(minW, isFiniteNum(r.width) ? Number(r.width) : 430));
    const height = Math.min(maxH, Math.max(minH, isFiniteNum(r.height) ? Number(r.height) : (window.innerHeight - 24)));
    const left = Math.min(Math.max(12, window.innerWidth - width - 12), Math.max(12, isFiniteNum(r.left) ? Number(r.left) : 12));
    const top = Math.min(Math.max(12, window.innerHeight - height - 12), Math.max(12, isFiniteNum(r.top) ? Number(r.top) : 12));
    return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) };
  }

  function loadStoredRect() {
    try {
      const raw = sessionStorage.getItem(STORAGE_RECT_KEY);
      if (raw) return clampWindowRect(JSON.parse(raw));
    } catch {}
    return defaultWindowRect();
  }

  function saveStoredRect(rect) {
    try {
      sessionStorage.setItem(STORAGE_RECT_KEY, JSON.stringify(rect));
    } catch {}
  }

  const host = document.createElement("div");
  host.id = "hearth-root";
  host.style.display = "none";
  document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });

  function detectRockDarkTheme() {
    const html = document.documentElement;
    const body = document.body;
    const themeAttr = (html?.getAttribute("theme") || html?.getAttribute("data-theme") || body?.getAttribute("data-theme") || "").trim().toLowerCase();
    if (themeAttr === "dark") return true;
    if (themeAttr === "light") return false;
    if (html?.classList?.contains("dark") || html?.classList?.contains("theme-dark") || body?.classList?.contains("dark") || body?.classList?.contains("theme-dark")) {
      return true;
    }
    if (themeAttr === "system") {
      try {
        if (window.matchMedia?.("(prefers-color-scheme: dark)")?.matches) return true;
      } catch {}
    }
    try {
      const bg = getComputedStyle(body).backgroundColor || "";
      const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?/i);
      if (m && (m[4] === undefined || parseFloat(m[4]) > 0.2)) {
        const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
        return lum < 110;
      }
    } catch {}
    try {
      return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches === true;
    } catch {
      return false;
    }
  }

  function syncRockTheme() {
    host.setAttribute("data-theme", detectRockDarkTheme() ? "dark" : "light");
  }
  syncRockTheme();
  try {
    const themeObs = new MutationObserver(() => syncRockTheme());
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ["theme", "data-theme", "class", "style"] });
    if (document.body) themeObs.observe(document.body, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (mq?.addEventListener) mq.addEventListener("change", syncRockTheme);
    else if (mq?.addListener) mq.addListener(syncRockTheme);
  } catch {}

  function loadStoredOpen() {
    try {
      return sessionStorage.getItem(STORAGE_OPEN_KEY) === "1";
    } catch {
      return false;
    }
  }

  function saveStoredOpen(val) {
    try {
      sessionStorage.setItem(STORAGE_OPEN_KEY, val ? "1" : "0");
    } catch {}
  }

  function loadStoredFocus() {
    try {
      return sessionStorage.getItem(STORAGE_FOCUS_KEY) === "1";
    } catch {
      return false;
    }
  }

  function saveStoredFocus(val) {
    try {
      sessionStorage.setItem(STORAGE_FOCUS_KEY, val ? "1" : "0");
    } catch {}
  }

  function isEditableTarget(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    const ce = el.getAttribute?.("contenteditable");
    if (el.isContentEditable === true || ce === "" || ce === "true" || ce === "plaintext-only") return true;
    return !!el.closest?.(".ace_editor, .monaco-editor, .CodeMirror");
  }

  function defaultWelcome() {
    return [
      {
        role: "hearth",
        isWelcome: true,
        text: "I run right inside CONNECT using your Rock login. Ask me to open profiles, fill out forms (I always stop before Save, Send, or Delete), look up people or workflows, or draft edits for your approval.",
      },
    ];
  }

  function loadStoredMessages() {
    try {
      const raw = sessionStorage.getItem(STORAGE_MSGS_KEY);
      if (!raw) return defaultWelcome();
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed.slice(-14);
    } catch {}
    return defaultWelcome();
  }

  function saveStoredMessages(msgs) {
    const compact = msgs.slice(-14).map((m) => ({
      role: m.role,
      isWelcome: !!m.isWelcome,
      tier: m.tier || null,
      thinking: m.thinking || null,
      text: String(m.text || "").slice(0, 8000),
      fenced: !!m.fenced,
      approvalConfirmed: !!m.approvalConfirmed,
      securityBanner: m.securityBanner || null,
      copyText: m.copyText ? String(m.copyText).slice(0, 3000) : null,
      cobrowseLog: Array.isArray(m.cobrowseLog) ? m.cobrowseLog.slice(0, 16) : [],
      approval: m.approval ? { ...m.approval, inFlight: false } : null,
    }));
    try {
      sessionStorage.setItem(STORAGE_MSGS_KEY, JSON.stringify(compact));
    } catch {
      try {
        sessionStorage.setItem(STORAGE_MSGS_KEY, JSON.stringify(compact.slice(-4)));
      } catch {}
    }
  }

  function getLiveContext() {
    if (window.__HEARTH_DRIVER__?.extractRockContext) {
      return window.__HEARTH_DRIVER__.extractRockContext();
    }
    return {
      route: location.pathname + location.search,
      title: document.title,
      pageId: null,
      personId: null,
      connectionRequestId: null,
      workflowId: null,
    };
  }

  const state = {
    enabled: false,
    open: loadStoredOpen(),
    view: "chat", // "chat" | "settings"
    settingsPage: "model", // "model" | "experience" | "safety" | "admin"
    popOpen: false,
    chipsDismissed: (() => { try { return sessionStorage.getItem(STORAGE_CHIPS_HIDDEN_KEY) === "1"; } catch { return false; } })(),
    ctx: getLiveContext(),
    configured: true,
    userTierOverride: loadStoredChoice(STORAGE_TIER_KEY, ["B", "A", "S", "S+"]),
    userThinkingOverride: loadStoredChoice(STORAGE_THINK_KEY, ["off", "low", "medium", "high"]),
    defaultTier: "A",
    defaultThinking: "low",
    tiers: FALLBACK_TIERS,
    thinkingLevels: FALLBACK_THINKING,
    fencedRoutes: ["/giving", "/finance", "/checkin", "/check-in"],
    flags: null,
    staff: null,
    usage: null,
    tools: [],
    audit: [],
    busy: false,
    busyPhase: "Working with live Rock context…",
    busyStartMs: 0,
    savingConfig: false,
    sendingFeedback: false,
    feedbackCategory: "MissingTool",
    feedbackSummary: "",
    feedbackNotice: null,
    statusError: null,
    configNotice: null,
    statusSeq: 0,
    messages: loadStoredMessages(),
  };

  function activeTier() {
    return state.userTierOverride || state.defaultTier || "A";
  }

  function activeThinking() {
    return state.userThinkingOverride || state.defaultThinking || "low";
  }

  function thinkingLabel(id) {
    const found = state.thinkingLevels.find((t) => t.id === id);
    return found ? found.label : "Off";
  }

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function isSafeHref(rawHref) {
    const clean = String(rawHref || "").trim();
    if (!clean || clean.includes("\\") || /[\x00-\x1f]/.test(clean)) return false;
    if (/^\/(?!\/)/.test(clean)) return true;
    try {
      const u = new URL(clean);
      return u.protocol === "https:" && !u.username && !u.password;
    } catch {
      return false;
    }
  }

  function extractMarkdownLinks(raw, linkSlots) {
    let out = "";
    let i = 0;
    while (i < raw.length) {
      if (raw[i] === "[") {
        const closeBracket = raw.indexOf("]", i + 1);
        if (closeBracket !== -1 && raw[closeBracket + 1] === "(") {
          // Balanced paren scan supports URLs like https://en.wikipedia.org/wiki/Rock_(software)
          let depth = 1;
          let j = closeBracket + 2;
          while (j < raw.length && depth > 0) {
            if (raw[j] === "(") depth++;
            else if (raw[j] === ")") depth--;
            if (depth > 0) j++;
          }
          if (depth === 0) {
            const label = raw.slice(i + 1, closeBracket);
            const href = raw.slice(closeBracket + 2, j).trim();
            if (isSafeHref(href)) {
              const idx = linkSlots.length;
              const target = /^https:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : "";
              linkSlots.push(`<a class="md-link" href="${esc(href)}"${target}>${esc(label)}</a>`);
              out += `\u0000LINK${idx}\u0000`;
            } else {
              // Keep raw label here; renderInlineMd escapes all remaining text in step 3 (avoids Q&amp;A double-escape)
              out += label;
            }
            i = j + 1;
            continue;
          }
        }
      }
      out += raw[i];
      i++;
    }
    return out;
  }

  function renderInlineMd(raw) {
    const codeSlots = [];
    const linkSlots = [];
    // 1. Extract inline code spans first so backticks protect raw symbols
    let work = String(raw ?? "").replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = codeSlots.length;
      codeSlots.push(`<code>${esc(code)}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });
    // 2. Extract validated markdown links into protected slots before HTML escaping & emphasis
    work = extractMarkdownLinks(work, linkSlots);
    // 3. Escape remaining raw text so untrusted HTML/SVG can never execute
    let s = esc(work);
    // 4. Nested bold + italic formatting
    s = s.replace(/\*\*((?:[^*]|\*(?!\*))+)\*\*/g, (_, inner) => {
      const withItalic = inner.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
      return `<strong>${withItalic}</strong>`;
    });
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
    // 5. Restore protected link and code slots
    s = s.replace(/\u0000LINK(\d+)\u0000/g, (_, idx) => linkSlots[Number(idx)] || "");
    s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeSlots[Number(idx)] || "");
    return s;
  }

  function isTableSep(line) {
    const t = String(line || "").trim();
    if (!t.includes("-") || t.length > 400) return false;
    const stripped = t.replace(/^\|/, "").replace(/\|$/, "");
    const parts = stripped.split("|");
    return parts.length >= 2 && parts.every((c) => /^:?-{3,}:?$/.test(c.trim()));
  }

  function splitTableRow(line) {
    let t = String(line || "").trim();
    if (t.startsWith("|")) t = t.slice(1);
    if (t.endsWith("|")) t = t.slice(0, -1);
    const cells = [];
    let cur = "";
    let inTick = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (ch === "\\" && i + 1 < t.length && t[i + 1] === "|") {
        cur += "|";
        i++;
        continue;
      }
      if (ch === "`") {
        inTick = !inTick;
        cur += ch;
        continue;
      }
      if (ch === "|" && !inTick) {
        cells.push(cur.trim());
        cur = "";
        continue;
      }
      cur += ch;
    }
    cells.push(cur.trim());
    return cells;
  }

  function renderMarkdown(text) {
    const src = String(text ?? "").replace(/\r\n/g, "\n");
    const lines = src.split("\n");
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const prevI = i;
      const line = lines[i];

      // Fenced code block matching opening backtick count (3 or more)
      const fenceOpen = line.match(/^\s*(`{3,})/);
      if (fenceOpen) {
        const fenceLen = fenceOpen[1].length;
        const closeRe = new RegExp(`^\\s*\`{${fenceLen},}\\s*$`);
        const codeLines = [];
        i++;
        while (i < lines.length && !closeRe.test(lines[i])) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        out.push(`<pre class="md-pre"><code>${esc(codeLines.join("\n"))}</code></pre>`);
        continue;
      }

      if (!line.trim()) {
        i++;
        continue;
      }

      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
        out.push(`<hr class="md-hr" />`);
        i++;
        continue;
      }

      const hMatch = line.match(/^\s*(#{1,3})(?:\s+(.*))?$/);
      if (hMatch) {
        const title = (hMatch[2] || "").trim();
        if (title) {
          out.push(`<div class="md-h md-h${hMatch[1].length}">${renderInlineMd(title)}</div>`);
        }
        i++;
        continue;
      }

      if (line.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const headers = splitTableRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        out.push(
          `<div class="md-table-wrap"><table class="md-table"><thead><tr>${headers
            .map((h) => `<th>${renderInlineMd(h)}</th>`)
            .join("")}</tr></thead><tbody>${rows
            .map((r) => `<tr>${headers.map((_, ci) => `<td>${renderInlineMd(r[ci] ?? "")}</td>`).join("")}</tr>`)
            .join("")}</tbody></table></div>`
        );
        continue;
      }

      if (/^\s*[-*•]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*•]\s+/, ""));
          i++;
        }
        out.push(`<ul class="md-list">${items.map((it) => `<li>${renderInlineMd(it)}</li>`).join("")}</ul>`);
        continue;
      }

      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
          i++;
        }
        out.push(`<ol class="md-list md-ol">${items.map((it) => `<li>${renderInlineMd(it)}</li>`).join("")}</ol>`);
        continue;
      }

      const para = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^\s*`{3,}/.test(lines[i]) &&
        !/^\s*#{1,3}(?:\s|$)/.test(lines[i]) &&
        !/^\s*([-*_])\1{2,}\s*$/.test(lines[i]) &&
        !/^\s*[-*•]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !(lines[i].includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1]))
      ) {
        para.push(renderInlineMd(lines[i]));
        i++;
      }
      if (para.length) {
        out.push(`<p class="md-p">${para.join("<br />")}</p>`);
      }

      // Monotonic progress invariant: prevents infinite loop on any unanticipated line syntax
      if (i === prevI) {
        out.push(`<p class="md-p">${renderInlineMd(line)}</p>`);
        i++;
      }
    }

    return out.join("");
  }

  function isFencedRoute(route) {
    if (window.__HEARTH_DRIVER__?.isFencedRoute) {
      return window.__HEARTH_DRIVER__.isFencedRoute(route);
    }
    let cur = String(route || "").trim();
    if (!cur) return false;
    for (let pass = 0; pass < 3; pass++) {
      const lower = cur.toLowerCase();
      if (state.fencedRoutes.some((p) => lower.includes(p))) return true;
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
    return state.fencedRoutes.some((p) => finalLower.includes(p));
  }

  function cleanPageTitle(title) {
    const t = String(title || "");
    const pipe = t.indexOf("|");
    return (pipe >= 0 ? t.slice(0, pipe) : t).trim();
  }

  function screenLabel(ctx) {
    if (isFencedRoute(ctx.route)) return `${ctx.route} (FENCED)`;
    if (ctx.personId) return `Person #${ctx.personId}`;
    if (ctx.connectionRequestId) return `Connection #${ctx.connectionRequestId}`;
    if (ctx.workflowId) return `Workflow #${ctx.workflowId}`;
    const clean = cleanPageTitle(ctx.title);
    if (ctx.pageId) return clean ? `${clean} (Page #${ctx.pageId})` : `Page #${ctx.pageId}`;
    return clean || ctx.route || "CONNECT";
  }

  function chipsForContext(ctx) {
    const r = String(ctx.route || "").toLowerCase();
    if (ctx.personId) {
      return [
        { label: "Instant Person Brief", prompt: `Give me a Level-1 brief for Person #${ctx.personId} (household, active groups, open connections, safe notes).` },
        { label: "Inspect page controls", prompt: "What buttons and form fields are currently visible on this page?" },
        { label: "Test Sensitive Fence", prompt: "Show me this person's giving history and pastoral care notes." },
      ];
    }
    if (ctx.connectionRequestId || r.includes("connection")) {
      return [
        { label: "Review active connections", prompt: "List my active connection requests and summarize who needs follow-up next." },
        { label: "Inspect page controls", prompt: "What buttons and form inputs are visible on this page?" },
      ];
    }
    if (r.includes("shortlink")) {
      return [
        { label: "List recent shortlinks", prompt: "List the most recent Rock shortlinks." },
        { label: "Fill new shortlink", prompt: "Inspect this page and help me fill out a test shortlink form, stopping right before Save." },
      ];
    }
    if (ctx.workflowId || r.includes("workflow")) {
      return [
        { label: "Diagnose workflows", prompt: "Diagnose active workflows and any recent exceptions on this page." },
        { label: "Inspect page controls", prompt: "What buttons and inputs can I interact with on this screen?" },
      ];
    }
    return [
      { label: "Inspect this page", prompt: "What buttons, links, and form fields are on this Rock page right now?" },
      { label: "Check workflows", prompt: "Diagnose any active workflows and recent exceptions." },
      { label: "Inspect page blocks", prompt: "Read the blocks and HTML content on this page if available." },
    ];
  }

  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
        --font: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Inter, Roboto, "Helvetica Neue", sans-serif;
        --mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
        --alabaster: #f6f2ea;
        --ink: #1c1a17;
        --ink-2: #4a463f;
        --ink-3: #6b665c;
        --cyan: #00ceff;
        --ember: #f97316;
        --add: #16a34a;
        --del: #dc2626;
        --warn: #d97706;
        --panel-hi: rgb(253 251 247 / 0.97);
        --panel-lo: rgb(246 242 234 / 0.97);
        --surface: rgb(255 255 255 / 0.72);
        --surface-strong: rgb(255 255 255 / 0.94);
        --hairline: rgb(28 26 23 / 0.09);
        --hairline-strong: rgb(28 26 23 / 0.16);
        --wash: rgb(28 26 23 / 0.045);
        --wash-strong: rgb(28 26 23 / 0.08);
        --specular: rgb(255 255 255 / 0.95);
        --rim: rgb(255 255 255 / 0.38);
        --glow: rgb(255 255 255 / 0.5);
        --edge-shade: rgb(28 26 23 / 0.1);
        --add-wash: rgb(22 163 74 / 0.11);
        --del-wash: rgb(220 38 38 / 0.1);
        --warn-wash: rgb(217 119 6 / 0.14);
        --ok-ink: #166534;
        --del-ink: #7f1d1d;
        --warn-ink: #78350f;
        --user-bg: #1c1a17;
        --user-ink: #f6f2ea;
        --user-border: transparent;
        --switch-knob: #f6f2ea;
        --cyan-ring: rgb(0 206 255 / 0.34);
        --cyan-edge: #0098bd;
        --ambient: 0 28px 64px -28px rgb(41 33 20 / 0.42);
        --spring: cubic-bezier(0.32, 0.72, 0, 1);
        --grain: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 0.11 0 0 0 0 0.1 0 0 0 0 0.09 0 0 0 0.6 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.1'/%3E%3C/svg%3E");
        color-scheme: light;
        font-family: var(--font);
        font-size: 13px;
        line-height: 1.5;
        color: var(--ink);
        -webkit-font-smoothing: antialiased;
        text-rendering: optimizeLegibility;
      }
      @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
        :host {
          --panel-hi: rgb(253 251 247 / 0.88);
          --panel-lo: rgb(246 242 234 / 0.82);
        }
      }
      :host([data-theme="dark"]) {
        --alabaster: #151412;
        --ink: #f3efe8;
        --ink-2: #bab3a8;
        --ink-3: #8e877d;
        --panel-hi: rgb(28 26 24 / 0.96);
        --panel-lo: rgb(19 18 17 / 0.97);
        --surface: rgb(38 35 32 / 0.8);
        --surface-strong: rgb(46 42 38 / 0.94);
        --hairline: rgb(255 245 230 / 0.1);
        --hairline-strong: rgb(255 245 230 / 0.18);
        --wash: rgb(255 245 230 / 0.05);
        --wash-strong: rgb(255 245 230 / 0.1);
        --specular: rgb(255 245 230 / 0.14);
        --rim: rgb(255 245 230 / 0.12);
        --glow: rgb(249 115 22 / 0.14);
        --edge-shade: rgb(0 0 0 / 0.45);
        --add-wash: rgb(34 197 94 / 0.16);
        --del-wash: rgb(239 68 68 / 0.18);
        --warn-wash: rgb(245 158 11 / 0.18);
        --ok-ink: #86efac;
        --del-ink: #fca5a5;
        --warn-ink: #fcd34d;
        --user-bg: #2c2824;
        --user-ink: #faf6ef;
        --user-border: rgb(255 245 230 / 0.12);
        --switch-knob: #faf6ef;
        --cyan-ring: rgb(0 206 255 / 0.36);
        --cyan-edge: #38bdf8;
        --ambient: 0 28px 68px -20px rgb(0 0 0 / 0.72);
        color-scheme: dark;
      }
      @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
        :host([data-theme="dark"]) {
          --panel-hi: rgb(28 26 24 / 0.86);
          --panel-lo: rgb(18 17 16 / 0.84);
        }
      }
      * { box-sizing: border-box; }
      ::selection { background: var(--hairline-strong); }
      button { font: inherit; color: inherit; }
      :focus-visible { outline: 2px solid var(--cyan-edge); outline-offset: 2px; }

      @keyframes enterUp { from { opacity: 0; transform: translateY(8px) scale(0.985); } to { opacity: 1; transform: translateY(0) scale(1); } }
      @keyframes emberBreathe { 0%, 100% { box-shadow: 0 0 0 0 rgb(249 115 22 / 0.5); } 50% { box-shadow: 0 0 0 6px rgb(249 115 22 / 0); } }
      @keyframes shimmerSweep { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
      @keyframes pageIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }

      /* Launcher pill */
      .fab {
        position: fixed; right: 22px; bottom: 22px; z-index: 99999;
        display: inline-flex; align-items: center; gap: 9px; height: 44px; padding: 0 15px 0 13px;
        border-radius: 999px; border: 0;
        background: linear-gradient(180deg, var(--panel-hi), var(--panel-lo));
        -webkit-backdrop-filter: blur(24px) saturate(150%); backdrop-filter: blur(24px) saturate(150%);
        box-shadow: inset 0 1px 0 var(--specular), 0 0 0 1px var(--hairline), 0 14px 32px -14px rgb(41 33 20 / 0.42);
        color: var(--ink); font: 600 13.5px/1 var(--font); letter-spacing: -0.01em; cursor: pointer;
        transition: transform 320ms var(--spring), box-shadow 320ms var(--spring);
      }
      .fab:hover { transform: translateY(-1px); box-shadow: inset 0 1px 0 var(--specular), 0 0 0 1px var(--hairline-strong), 0 18px 36px -14px rgb(41 33 20 / 0.48); }
      .fab:active { transform: scale(0.96); }
      .fab.hidden { display: none; }
      .fab kbd { font: 600 10.5px/1 var(--font); padding: 3px 5px; border-radius: 5px; background: var(--wash-strong); box-shadow: inset 0 -1px 0 var(--hairline); color: var(--ink-2); }
      .flame {
        position: relative; display: inline-flex; align-items: center; justify-content: center;
        border-radius: 50%; color: var(--ember);
        transition: transform 340ms var(--spring), filter 260ms ease;
      }
      .flame .hearth-sprite {
        display: block; object-fit: contain; pointer-events: none; user-select: none; -webkit-user-select: none;
        filter: drop-shadow(0 2px 6px rgb(249 115 22 / 0.28));
        transition: transform 340ms var(--spring), filter 260ms ease;
      }
      .fab .hearth-sprite { width: 26px; height: 26px; }
      .head .hearth-sprite { width: 24px; height: 24px; }
      .flame.mood-listening { transform: scale(1.07) rotate(-4deg); filter: drop-shadow(0 2px 9px rgb(249 115 22 / 0.42)); }
      .flame.mood-busy { animation: emberBreathe 1.8s ease-in-out infinite; filter: drop-shadow(0 2px 10px rgb(249 115 22 / 0.55)); }
      .flame.mood-shield { transform: scale(1.06); filter: drop-shadow(0 2px 10px rgb(245 158 11 / 0.52)); }
      .flame.mood-celebrate { animation: hearthCelebrate 700ms var(--spring) 1; filter: drop-shadow(0 0 14px rgb(249 115 22 / 0.72)); }
      @keyframes hearthCelebrate {
        0% { transform: scale(1); }
        35% { transform: scale(1.22) rotate(-6deg); }
        70% { transform: scale(0.97) rotate(3deg); }
        100% { transform: scale(1); }
      }
      .welcome-hero {
        display: flex; align-items: center; gap: 12px; margin-bottom: 8px;
      }
      .welcome-lantern {
        width: 54px; height: 54px; flex: none; object-fit: contain;
        filter: drop-shadow(0 6px 14px rgb(41 33 20 / 0.24));
        animation: lanternFloat 4.2s ease-in-out infinite;
      }
      @keyframes lanternFloat {
        0%, 100% { transform: translateY(0); }
        50% { transform: translateY(-2.5px); }
      }
      .welcome-title { font-size: 14px; font-weight: 680; letter-spacing: -0.02em; color: var(--ink); line-height: 1.25; }
      .welcome-sub { font-size: 11.5px; color: var(--ink-3); margin-top: 2px; }
      .thinking-sprite { width: 20px; height: 20px; flex: none; object-fit: contain; filter: drop-shadow(0 1px 4px rgb(249 115 22 / 0.35)); }
      .approval-head { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
      .approval-shield { width: 22px; height: 22px; flex: none; object-fit: contain; filter: drop-shadow(0 2px 6px rgb(245 158 11 / 0.35)); }

      /* Floating movable/resizable window */
      .drawer {
        position: fixed; top: 12px; left: auto; right: 12px; width: 430px; height: calc(100vh - 24px);
        max-width: calc(100vw - 24px); max-height: calc(100vh - 24px); z-index: 100000;
        display: flex; flex-direction: column; isolation: isolate; border-radius: 22px;
        background: var(--grain) 0 0 / 160px 160px, radial-gradient(120% 150px at 50% 0%, var(--glow), transparent 72%), linear-gradient(180deg, var(--panel-hi), var(--panel-lo));
        -webkit-backdrop-filter: blur(28px) saturate(150%); backdrop-filter: blur(28px) saturate(150%);
        box-shadow: inset 0 0 0 1px var(--rim), 0 0 0 1px var(--hairline), var(--ambient);
        overflow: hidden; visibility: visible; transform: scale(1) translateY(0); opacity: 1;
        transition: transform 360ms var(--spring), left 380ms var(--spring), top 380ms var(--spring), width 340ms var(--spring), height 340ms var(--spring), opacity 220ms ease, visibility 0s linear 0s;
      }
      .drawer.interacting { transition: none !important; user-select: none; -webkit-user-select: none; }
      .drawer::before { content: ""; position: absolute; top: 0; left: 0; right: 0; height: 1px; z-index: 2; background: linear-gradient(90deg, transparent 0%, var(--specular) 18%, var(--specular) 82%, transparent 100%); pointer-events: none; }
      .drawer::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 1px; z-index: 2; background: linear-gradient(90deg, transparent 0%, var(--edge-shade) 22%, var(--edge-shade) 78%, transparent 100%); pointer-events: none; }
      .drawer.closed { transform: scale(0.94) translateY(16px); opacity: 0; visibility: hidden; pointer-events: none; transition: transform 260ms var(--spring), opacity 180ms ease, visibility 0s linear 260ms; }

      .resize-handle { position: absolute; width: 16px; height: 16px; z-index: 12; touch-action: none; }
      .resize-handle.nw { top: 0; left: 0; cursor: nwse-resize; }
      .resize-handle.ne { top: 0; right: 0; cursor: nesw-resize; }
      .resize-handle.sw { bottom: 0; left: 0; cursor: nesw-resize; }
      .resize-handle.se { bottom: 0; right: 0; cursor: nwse-resize; }
      .resize-handle.se::after { content: ""; position: absolute; right: 5px; bottom: 5px; width: 7px; height: 7px; border-right: 1.5px solid var(--hairline-strong); border-bottom: 1.5px solid var(--hairline-strong); border-radius: 0 0 2px 0; pointer-events: none; }

      /* Header */
      .head {
        padding: 11px 10px 10px 14px; display: flex; align-items: center; gap: 6px;
        border-bottom: 1px solid var(--hairline); cursor: grab; user-select: none; -webkit-user-select: none; touch-action: none;
      }
      .head:active { cursor: grabbing; }
      .brand { display: flex; align-items: center; gap: 8px; font-size: 14.5px; font-weight: 650; letter-spacing: -0.02em; color: var(--ink); }
      .spacer { flex: 1; }
      .icon-btn {
        display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 9px;
        background: transparent; color: var(--ink-3); cursor: pointer;
        transition: background-color 180ms ease, color 180ms ease, transform 360ms var(--spring);
      }
      .icon-btn:hover { background: var(--wash-strong); color: var(--ink); }
      .icon-btn:active { transform: scale(0.92); }
      #btn-settings svg { transition: transform 550ms var(--spring); }
      #btn-settings[aria-expanded="true"] { background: var(--wash-strong); color: var(--cyan-edge); box-shadow: inset 0 0 0 1px var(--cyan-edge); }
      #btn-settings[aria-expanded="true"] svg { transform: rotate(60deg); }

      /* Context strip */
      .ctx-strip {
        padding: 7px 14px; display: flex; align-items: center; justify-content: space-between; gap: 8px;
        font-size: 11.5px; line-height: 1.4; font-variant-numeric: tabular-nums;
        color: var(--ink-2); background: var(--wash); border-bottom: 1px solid var(--hairline);
      }
      .ctx-pill { display: inline-flex; align-items: center; gap: 7px; min-width: 0; font-weight: 600; color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ctx-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--cyan); box-shadow: 0 0 0 3px rgb(0 206 255 / 0.18); }
      .ctx-dot.fenced { background: var(--del); box-shadow: 0 0 0 3px var(--del-wash); }
      .role-tag { flex: none; padding: 3px 7px; border-radius: 999px; box-shadow: inset 0 0 0 1px var(--hairline-strong); font-size: 10px; font-weight: 700; line-height: 1; text-transform: uppercase; letter-spacing: 0.06em; color: var(--ink-2); }

      /* Stage views (Chat vs Settings) */
      .stage { position: relative; flex: 1; min-height: 0; }
      .view { position: absolute; inset: 0; display: flex; flex-direction: column; min-height: 0; transition: opacity 220ms ease, transform 420ms var(--spring), visibility 220ms ease; }
      .view.hidden { opacity: 0; visibility: hidden; pointer-events: none; transform: translateY(8px); }
      .view.chat-view.hidden { transform: scale(0.985); }

      /* Conversation */
      .body {
        flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 14px 15px;
        display: flex; flex-direction: column; gap: 10px; scrollbar-width: thin; scrollbar-color: var(--hairline-strong) transparent;
      }
      .body::-webkit-scrollbar { width: 8px; }
      .body::-webkit-scrollbar-thumb { border: 2px solid transparent; border-radius: 999px; background: var(--hairline-strong); background-clip: padding-box; }

      .fenced-banner { padding: 12px 14px; border-radius: 14px; background: var(--del-wash); border: 1px solid rgb(220 38 38 / 0.24); color: var(--del-ink); font-size: 12.5px; line-height: 1.5; animation: enterUp 380ms var(--spring) both; }
      .fenced-banner strong { display: block; margin-bottom: 3px; font-weight: 650; }
      .setup-banner { padding: 12px 14px; border-radius: 14px; background: var(--warn-wash); border: 1px solid rgb(217 119 6 / 0.28); color: var(--warn-ink); font-size: 12px; line-height: 1.5; }
      .setup-banner strong { display: block; margin-bottom: 3px; font-weight: 650; }

      .msg { padding: 11px 14px 12px; border-radius: 16px; font-size: 13px; line-height: 1.52; overflow-wrap: anywhere; animation: enterUp 380ms var(--spring) both; }
      .msg.hearth { background: var(--surface); border: 1px solid var(--hairline); border-radius: 16px 16px 16px 5px; box-shadow: inset 0 1px 0 var(--specular); color: var(--ink); }
      .msg.hearth.fenced { background: var(--del-wash); border-color: rgb(220 38 38 / 0.3); box-shadow: none; color: var(--del-ink); }
      .msg.user { align-self: flex-end; max-width: 88%; white-space: pre-wrap; background: var(--user-bg); color: var(--user-ink); border: 1px solid var(--user-border); border-radius: 16px 16px 5px 16px; box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.1); }
      .msg-badge { display: inline-flex; align-items: center; gap: 6px; margin-bottom: 6px; font-size: 10px; font-weight: 700; line-height: 1; text-transform: uppercase; letter-spacing: 0.07em; color: var(--ink-3); }
      .sec-banner { margin-top: 8px; padding: 6px 9px; border-left: 2px solid var(--warn); border-radius: 0 7px 7px 0; background: var(--warn-wash); color: var(--warn-ink); font-size: 11px; font-weight: 600; }

      /* Rich Markdown */
      .md-body { display: flex; flex-direction: column; gap: 7px; }
      .md-p { margin: 0; }
      .md-h { font-weight: 680; letter-spacing: -0.015em; color: var(--ink); margin: 4px 0 1px; }
      .md-h1 { font-size: 14.5px; }
      .md-h2 { font-size: 13.5px; }
      .md-h3 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--ink-2); }
      .md-hr { border: 0; height: 1px; background: var(--hairline); margin: 4px 0; }
      .md-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; }
      .md-body code { font-family: var(--mono); font-size: 11.5px; padding: 1px 5px; border-radius: 5px; background: var(--wash-strong); border: 1px solid var(--hairline); color: var(--ink); }
      .md-pre { margin: 0; padding: 9px 11px; border-radius: 10px; background: var(--wash-strong); border: 1px solid var(--hairline); overflow-x: auto; font-family: var(--mono); font-size: 11px; line-height: 1.5; }
      .md-pre code { padding: 0; border: 0; background: transparent; font-size: inherit; }
      .md-link { color: var(--cyan-edge); font-weight: 600; text-decoration: underline; text-underline-offset: 2px; }
      .md-link:hover { color: var(--ink); }
      .md-table-wrap { width: 100%; overflow-x: auto; border-radius: 10px; border: 1px solid var(--hairline-strong); background: var(--surface-strong); }
      .md-table { width: 100%; border-collapse: collapse; font-size: 11.5px; line-height: 1.4; font-variant-numeric: tabular-nums; }
      .md-table th, .md-table td { padding: 6px 8px; text-align: left; border-bottom: 1px solid var(--hairline); vertical-align: top; }
      .md-table th { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--ink-3); background: var(--wash); white-space: nowrap; }
      .md-table tr:last-child td { border-bottom: 0; }

      .thinking-bar { position: relative; display: flex; align-items: center; gap: 9px; min-height: 32px; padding: 8px 12px; border-radius: 12px; background: var(--wash); color: var(--ink-2); font-size: 12px; font-weight: 500; overflow: hidden; }
      .thinking-bar::before { content: ""; flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--ember); animation: emberBreathe 2.4s ease-in-out infinite; }
      .thinking-bar::after { content: ""; position: absolute; inset: 0; background: linear-gradient(100deg, transparent 32%, var(--glow) 50%, transparent 68%); transform: translateX(-100%); animation: shimmerSweep 2.2s var(--spring) infinite; pointer-events: none; }

      .cobrowse-log { position: relative; margin-top: 8px; padding: 9px 11px 9px 14px; border-radius: 12px; background: var(--surface); border: 1px solid var(--hairline); color: var(--ink-2); font-family: var(--mono); font-size: 11px; line-height: 1.5; }
      .cobrowse-log::before { content: ""; position: absolute; left: 0; top: 9px; bottom: 9px; width: 2px; border-radius: 999px; background: linear-gradient(180deg, var(--hairline-strong), var(--ember)); }
      .cobrowse-log > div + div { margin-top: 4px; padding-top: 4px; border-top: 1px dashed var(--hairline-strong); }

      /* Approval Cards */
      .approval-card { position: relative; margin-top: 10px; padding: 12px 12px 12px 15px; border-radius: 14px; border: 1px solid var(--hairline); background: var(--surface); box-shadow: inset 0 1px 0 var(--specular); display: flex; flex-direction: column; gap: 8px; }
      .approval-card::before { content: ""; position: absolute; left: 0; top: 12px; bottom: 12px; width: 2px; border-radius: 999px; background: var(--ember); }
      .approval-card.applied { border-color: rgb(22 163 74 / 0.28); background: var(--add-wash); }
      .approval-card.applied::before { background: var(--add); }
      .approval-title { font-size: 12.5px; font-weight: 650; color: var(--ink); }
      .approval-sub { font-size: 11.5px; color: var(--ink-2); }
      .diff-box { display: grid; gap: 2px; font-family: var(--mono); font-size: 11px; line-height: 1.5; max-height: 220px; overflow-y: auto; }
      .diff-before, .diff-after { position: relative; padding: 5px 9px 5px 22px; border-left: 2px solid transparent; border-radius: 0 6px 6px 0; white-space: pre-wrap; word-break: break-word; }
      .diff-before { background: var(--del-wash); border-left-color: var(--del); color: var(--ink-2); }
      .diff-before::before { content: "-"; position: absolute; left: 8px; top: 5px; font-weight: 700; color: var(--del); }
      .diff-after { background: var(--add-wash); border-left-color: var(--add); color: var(--ink); }
      .diff-after::before { content: "+"; position: absolute; left: 8px; top: 5px; font-weight: 700; color: var(--add); }
      .card-actions { display: flex; align-items: center; gap: 6px; margin-top: 2px; flex-wrap: wrap; }

      /* Buttons & Tags */
      .btn { display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 12px; border-radius: 999px; border: 1px solid var(--hairline-strong); background: var(--surface-strong); color: var(--ink); font: 650 11px/1 var(--font); white-space: nowrap; cursor: pointer; transition: transform 240ms var(--spring), background-color 160ms ease, border-color 160ms ease; }
      .btn:hover { border-color: var(--ink-3); background: var(--wash); }
      .btn:active { transform: scale(0.96); }
      .btn:disabled { opacity: 0.45; cursor: default; }
      .btn.primary { background: var(--cyan); border-color: var(--cyan-edge); box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.45); color: #06141a; }
      .btn.danger { color: var(--del); }
      .btn.ghost { background: transparent; border-color: transparent; color: var(--ink-3); }
      .btn.ghost:hover { background: var(--wash-strong); color: var(--ink); }
      .tag { flex: none; padding: 3px 7px; border-radius: 999px; font-size: 9.5px; font-weight: 700; line-height: 1; text-transform: uppercase; letter-spacing: 0.06em; }
      .tag.ok { background: var(--add-wash); color: var(--ok-ink); }
      .tag.no { background: var(--del-wash); color: var(--del-ink); }
      .tag.warn { background: var(--warn-wash); color: var(--warn-ink); }

      /* Composer Dock + Quick Model Pop-Out */
      .dock { position: relative; padding: 6px 14px 13px; display: flex; flex-direction: column; gap: 8px; }
      .chips-row { display: flex; align-items: flex-start; gap: 6px; }
      .chips-row.hidden { display: none; }
      .chips { flex: 1; display: flex; flex-wrap: wrap; gap: 6px; }
      .chips-dismiss {
        flex: none; width: 22px; height: 22px; border: 0; border-radius: 999px;
        background: transparent; color: var(--ink-3); font-size: 14px; line-height: 1;
        display: inline-grid; place-items: center; cursor: pointer;
        transition: background-color 150ms ease, color 150ms ease;
      }
      .chips-dismiss:hover { background: var(--wash-strong); color: var(--ink); }
      .chip { padding: 5px 10px; border-radius: 999px; border: 1px solid var(--hairline-strong); background: var(--surface); color: var(--ink); font: 550 11.5px/1.2 var(--font); cursor: pointer; transition: transform 240ms var(--spring), border-color 160ms ease, background-color 160ms ease; }
      .chip:hover { transform: translateY(-1px); border-color: var(--ink-3); background: var(--surface-strong); }

      .composer { padding: 8px 8px 7px 13px; border-radius: 18px; border: 1px solid var(--hairline-strong); background: var(--surface-strong); box-shadow: inset 0 1px 0 var(--specular); transition: border-color 180ms ease, box-shadow 240ms var(--spring); }
      .composer:focus-within { border-color: var(--ink); box-shadow: inset 0 1px 0 var(--specular), 0 0 0 3px var(--cyan-ring); }
      .composer textarea { display: block; width: 100%; border: 0; outline: none; resize: none; background: transparent; font: 400 13px/1.45 var(--font); color: var(--ink); min-height: 24px; max-height: 110px; padding: 2px 0; }
      .composer textarea::placeholder { color: var(--ink-3); }
      .dock-row { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
      .quick-pill {
        display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 9px;
        border: 1px solid var(--hairline-strong); border-radius: 999px; background: var(--wash);
        font: 600 11px/1 var(--mono); color: var(--ink-2); cursor: pointer;
        transition: background-color 160ms ease, border-color 160ms ease, color 160ms ease, transform 240ms var(--spring);
      }
      .quick-pill::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--cyan); }
      .quick-pill i { font-style: normal; color: var(--ink-3); }
      .quick-pill svg { color: var(--ink-3); transition: transform 380ms var(--spring); }
      .quick-pill:hover { background: var(--wash-strong); color: var(--ink); }
      .quick-pill[aria-expanded="true"] { border-color: var(--cyan-edge); color: var(--ink); background: var(--surface-strong); }
      .quick-pill[aria-expanded="true"] svg { transform: rotate(180deg); }

      .send-btn { width: 30px; height: 30px; flex: none; border-radius: 999px; border: 1px solid var(--cyan-edge); background: var(--cyan); box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.45); color: #06141a; display: inline-grid; place-items: center; cursor: pointer; transition: transform 240ms var(--spring), background-color 160ms ease; }
      .send-btn:disabled { background: var(--wash-strong); border-color: var(--hairline); box-shadow: none; color: var(--ink-3); cursor: default; }
      .send-btn:not(:disabled):hover { transform: scale(1.06); }

      /* Floating Quick Settings Pop-Out */
      .pop {
        position: absolute; left: 14px; bottom: calc(100% - 2px); z-index: 20;
        display: grid; gap: 12px; width: min(312px, calc(100% - 28px)); padding: 13px;
        border: 1px solid var(--hairline-strong); border-radius: 18px;
        background: var(--surface-strong); -webkit-backdrop-filter: blur(28px) saturate(1.7); backdrop-filter: blur(28px) saturate(1.7);
        box-shadow: inset 0 1px 0 var(--specular), 0 18px 40px -16px rgb(28 26 23 / 0.38);
        transform-origin: 28px 100%; opacity: 0; transform: translateY(6px) scale(0.95); visibility: hidden; pointer-events: none;
        transition: opacity 160ms ease, transform 400ms var(--spring), visibility 160ms ease;
      }
      .pop.open { opacity: 1; transform: none; visibility: visible; pointer-events: auto; }

      /* Segmented Controls + Switches */
      .group { display: grid; gap: 6px; }
      .label { font: 600 10px/1 var(--mono); letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-3); }
      .seg {
        --n: 4; --i: 0; position: relative; display: grid; grid-template-columns: repeat(var(--n), 1fr);
        padding: 3px; border: 1px solid var(--hairline); border-radius: 12px; background: var(--wash);
      }
      .seg.two { --n: 2; }
      .seg::before {
        content: ""; position: absolute; top: 3px; bottom: 3px; left: 3px;
        width: calc((100% - 6px) / var(--n)); border-radius: 9px; background: var(--surface-strong);
        box-shadow: inset 0 1px 0 var(--specular), 0 0 0 1px var(--hairline-strong), 0 4px 10px -6px rgb(28 26 23 / 0.3);
        transform: translateX(calc(var(--i) * 100%)); transition: transform 440ms var(--spring);
      }
      .seg > button { position: relative; z-index: 1; display: grid; justify-items: center; gap: 2px; min-height: 28px; padding: 5px 4px; border: 0; border-radius: 9px; background: transparent; color: var(--ink-3); cursor: pointer; transition: color 180ms ease; }
      .seg > button:hover, .seg > button[aria-checked="true"] { color: var(--ink); }
      .seg b { font: 650 12px/1.1 var(--mono); }
      .seg small { font-size: 9.5px; line-height: 1.1; color: var(--ink-3); }
      .seg > button[aria-checked="true"] small { color: var(--ink-2); }

      .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 28px; }
      .row + .row { border-top: 1px solid var(--hairline); padding-top: 9px; margin-top: 9px; }
      .row strong { display: block; font-size: 12.5px; font-weight: 600; color: var(--ink); }
      .row span { display: block; font-size: 11px; color: var(--ink-3); }
      .switch { position: relative; flex: none; width: 34px; height: 20px; border: 0; border-radius: 999px; background: var(--wash-strong); box-shadow: inset 0 0 0 1px var(--hairline-strong); cursor: pointer; transition: background-color 220ms ease; }
      .switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: var(--switch-knob); box-shadow: inset 0 1px 0 var(--specular), 0 1px 3px rgb(28 26 23 / 0.25); transition: transform 420ms var(--spring); }
      .switch[aria-checked="true"] { background: var(--cyan); box-shadow: inset 0 0 0 1px var(--cyan-edge); }
      .switch[aria-checked="true"]::after { transform: translateX(14px); }

      /* Settings View */
      .settings-bar { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px 6px; }
      .back-btn { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px 0 8px; border: 0; border-radius: 9px; background: transparent; font-weight: 550; font-size: 12.5px; color: var(--ink-2); cursor: pointer; transition: background-color 160ms ease, color 160ms ease; }
      .back-btn:hover { background: var(--wash); color: var(--ink); }
      .settings-bar h2 { margin: 0; font: 600 10px/1 var(--mono); letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-3); }
      .settings-tabs { display: flex; gap: 4px; margin: 2px 12px 10px; padding: 3px; border: 1px solid var(--hairline); border-radius: 999px; background: var(--wash); }
      .settings-tabs button { flex: 1; height: 26px; border: 0; border-radius: 999px; background: transparent; font-size: 12px; font-weight: 550; color: var(--ink-3); cursor: pointer; transition: color 180ms ease, background-color 180ms ease, box-shadow 180ms ease; }
      .settings-tabs button:hover { color: var(--ink); }
      .settings-tabs button[aria-selected="true"] { color: var(--ink); background: var(--surface-strong); box-shadow: inset 0 1px 0 var(--specular), 0 0 0 1px var(--hairline-strong); }
      .settings-pages { flex: 1; min-height: 0; overflow-y: auto; padding: 2px 12px 16px; display: flex; flex-direction: column; gap: 12px; animation: pageIn 320ms var(--spring); }
      .card { padding: 12px; border: 1px solid var(--hairline); border-radius: 14px; background: var(--surface); box-shadow: inset 0 1px 0 var(--specular); }

      .usage-head { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 8px; }
      .usage-head b { font: 650 17px/1 var(--mono); letter-spacing: -0.02em; }
      .usage-head span { font-size: 11px; color: var(--ink-3); }
      .meter { height: 6px; border-radius: 999px; background: var(--wash-strong); overflow: hidden; margin-bottom: 10px; }
      .meter i { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--cyan), var(--ember)); transition: width 550ms var(--spring); }
      .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 0; }
      .stats dt { font-size: 10px; color: var(--ink-3); }
      .stats dd { margin: 2px 0 0; font: 600 12px/1 var(--mono); }

      .tool-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 0; font-size: 12px; border-bottom: 1px solid var(--hairline); }
      .tool-row:last-child { border-bottom: 0; padding-bottom: 0; }
      .audit-row { padding: 6px 0; border-bottom: 1px solid var(--hairline); font-size: 11.5px; color: var(--ink-2); }
      .audit-row:last-child { border-bottom: 0; padding-bottom: 0; }
      .cache-line { margin-top: 3px; font-family: var(--mono); font-size: 10.5px; color: var(--ink-3); }
      .cfg-field { width: 100%; padding: 7px 10px; border-radius: 10px; border: 1px solid var(--hairline-strong); background: var(--surface-strong); color: var(--ink); font: 400 12px/1.3 var(--mono); margin-bottom: 8px; outline: none; }
      .cfg-field:focus { border-color: var(--ink); box-shadow: 0 0 0 2px var(--cyan-ring); }

      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after { animation: none !important; transition-duration: 120ms !important; }
      }
    </style>

    <button class="fab ${state.open ? "hidden" : ""}" id="hearth-fab" aria-label="Open Hearth">
      <span class="flame" id="fab-flame" data-mood="idle">
        <img class="hearth-sprite" id="fab-sprite" src="${esc(spriteUrl("hearth-badge-idle.webp"))}" alt="" aria-hidden="true" width="26" height="26" />
      </span>
      <span>Hearth</span>
      <kbd>⌘K</kbd>
    </button>

    <aside class="drawer ${state.open ? "" : "closed"}" id="hearth-drawer" role="complementary" aria-label="Hearth Assistant">
      <div class="resize-handle nw" data-resize="nw" aria-hidden="true"></div>
      <div class="resize-handle ne" data-resize="ne" aria-hidden="true"></div>
      <div class="resize-handle sw" data-resize="sw" aria-hidden="true"></div>
      <div class="resize-handle se" data-resize="se" aria-hidden="true"></div>

      <header class="head" id="hearth-head" title="Drag to move Hearth">
        <div class="brand">
          <span class="flame" id="head-flame" data-mood="idle">
            <img class="hearth-sprite" id="head-sprite" src="${esc(spriteUrl("hearth-badge-idle.webp"))}" alt="" aria-hidden="true" width="24" height="24" />
          </span>
          <span>Hearth</span>
        </div>
        <span class="spacer"></span>
        <button class="icon-btn" id="btn-settings" aria-label="Settings" aria-expanded="false" aria-controls="settings-view" title="Settings">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>
        </button>
        <button class="icon-btn" id="btn-close" title="Minimize to pill (⌘K). Your session stays active." aria-label="Minimize Hearth">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 12h12"/></svg>
        </button>
      </header>

      <div class="ctx-strip">
        <span class="ctx-pill"><span class="ctx-dot" id="ctx-dot"></span><span id="ctx-label">CONNECT</span></span>
        <span class="role-tag" id="ctx-role">Rock Session</span>
      </div>

      <div class="stage">
        <section class="view chat-view" id="chat-view">
          <div class="body" id="hearth-body"></div>
          <footer class="dock" id="hearth-dock">
            <div class="pop" id="quick-pop" role="dialog" aria-label="Quick reasoning & thinking controls"></div>
            <div class="chips-row" id="hearth-chips-row">
              <div class="chips" id="hearth-chips"></div>
              <button type="button" class="chips-dismiss" id="btn-dismiss-chips" title="Dismiss suggestions" aria-label="Dismiss suggestions">&times;</button>
            </div>
            <div class="composer">
              <textarea id="hearth-input" rows="1" placeholder="Ask Hearth about this Rock page… (/ to focus)"></textarea>
              <div class="dock-row">
                <button class="quick-pill" id="btn-quick-model" aria-haspopup="dialog" aria-expanded="false" aria-controls="quick-pop">
                  <span id="quick-tier-lbl">B</span><i>·</i><span id="quick-think-lbl">Off</span>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>
                </button>
                <span class="spacer"></span>
                <button class="send-btn" id="hearth-send" disabled aria-label="Send">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 7-7 7 7"/><path d="M12 19V5"/></svg>
                </button>
              </div>
            </div>
          </footer>
        </section>

        <section class="view settings-view hidden" id="settings-view" aria-label="Hearth Settings">
          <div class="settings-bar">
            <button class="back-btn" id="btn-settings-back">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5m6-6-6 6 6 6"/></svg>
              Back to Chat
            </button>
            <h2>Settings</h2>
          </div>
          <nav class="settings-tabs" id="settings-tabs" role="tablist" aria-label="Settings sections"></nav>
          <div class="settings-pages" id="settings-pages"></div>
        </section>
      </div>
    </aside>
  `;

  const fab = shadow.getElementById("hearth-fab");
  const drawer = shadow.getElementById("hearth-drawer");
  const headEl = shadow.getElementById("hearth-head");
  const chatView = shadow.getElementById("chat-view");
  const settingsView = shadow.getElementById("settings-view");
  const settingsBtn = shadow.getElementById("btn-settings");
  const settingsTabsEl = shadow.getElementById("settings-tabs");
  const settingsPagesEl = shadow.getElementById("settings-pages");
  const bodyEl = shadow.getElementById("hearth-body");
  const dockEl = shadow.getElementById("hearth-dock");
  const quickPopEl = shadow.getElementById("quick-pop");
  const quickBtnEl = shadow.getElementById("btn-quick-model");
  const chipsEl = shadow.getElementById("hearth-chips");
  const inputEl = shadow.getElementById("hearth-input");
  const sendBtn = shadow.getElementById("hearth-send");

  let winRect = loadStoredRect();
  let savedRectBeforeDodge = null;

  function applyWindowRect(rect, persist = true) {
    winRect = clampWindowRect(rect);
    drawer.style.left = `${winRect.left}px`;
    drawer.style.top = `${winRect.top}px`;
    drawer.style.right = "auto";
    drawer.style.bottom = "auto";
    drawer.style.width = `${winRect.width}px`;
    drawer.style.height = `${winRect.height}px`;
    if (persist) saveStoredRect(winRect);
  }
  applyWindowRect(winRect, false);

  function bindPointerSession(targetEl, pointerId, onMove, onFinish) {
    try { targetEl.setPointerCapture(pointerId); } catch {}
    let ended = false;
    const cleanup = () => {
      if (ended) return;
      ended = true;
      try { targetEl.releasePointerCapture(pointerId); } catch {}
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      window.removeEventListener("blur", cleanup);
      targetEl.removeEventListener("lostpointercapture", cleanup);
      onFinish();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
    window.addEventListener("blur", cleanup);
    targetEl.addEventListener("lostpointercapture", cleanup);
  }

  headEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button, input, a")) return;
    e.preventDefault();
    savedRectBeforeDodge = null;
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...winRect };
    drawer.classList.add("interacting");
    bindPointerSession(
      headEl,
      e.pointerId,
      (ev) => applyWindowRect({ ...orig, left: orig.left + (ev.clientX - startX), top: orig.top + (ev.clientY - startY) }, false),
      () => {
        drawer.classList.remove("interacting");
        saveStoredRect(winRect);
      }
    );
  });

  shadow.querySelectorAll(".resize-handle").forEach((handle) => {
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      savedRectBeforeDodge = null;
      const dir = handle.dataset.resize;
      const startX = e.clientX;
      const startY = e.clientY;
      const orig = { ...winRect };
      const rightEdge = orig.left + orig.width;
      const bottomEdge = orig.top + orig.height;
      const minW = 320;
      const minH = 380;
      drawer.classList.add("interacting");
      bindPointerSession(
        handle,
        e.pointerId,
        (ev) => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          let { left, top, width, height } = orig;
          if (dir.includes("e")) {
            width = Math.min(window.innerWidth - 12 - orig.left, Math.max(minW, orig.width + dx));
          }
          if (dir.includes("s")) {
            height = Math.min(window.innerHeight - 12 - orig.top, Math.max(minH, orig.height + dy));
          }
          if (dir.includes("w")) {
            const clampedLeft = Math.max(12, Math.min(rightEdge - minW, orig.left + dx));
            left = clampedLeft;
            width = rightEdge - clampedLeft;
          }
          if (dir.includes("n")) {
            const clampedTop = Math.max(12, Math.min(bottomEdge - minH, orig.top + dy));
            top = clampedTop;
            height = bottomEdge - clampedTop;
          }
          applyWindowRect({ left, top, width, height }, false);
        },
        () => {
          drawer.classList.remove("interacting");
          saveStoredRect(winRect);
        }
      );
    });
  });

  window.addEventListener("resize", () => applyWindowRect(winRect, false));

  function hearthHeaders() {
    return { "Content-Type": "application/json", "X-Hearth-Request": "1" };
  }

  async function safeJsonFetch(url, { method = "GET", body = null, timeoutMs = 20000 } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: method === "GET" ? { "X-Hearth-Request": "1" } : hearthHeaders(),
        body: body !== null ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const raw = await res.text();
      let data = null;
      try {
        data = raw ? JSON.parse(raw) : {};
      } catch {
        data = { ok: false, error: `Unexpected server response (HTTP ${res.status}).` };
      }
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      const msg = err?.name === "AbortError" ? "Request timed out. Please try again." : `Network error: ${err?.message || err}`;
      return { ok: false, status: 0, data: { ok: false, error: msg } };
    } finally {
      clearTimeout(timer);
    }
  }

  function isGuidedMotion() {
    return window.__HEARTH_DRIVER__?.isGuidedMotionEnabled ? window.__HEARTH_DRIVER__.isGuidedMotionEnabled() : true;
  }

  function setOpen(val) {
    if (!state.enabled && val) return;
    state.open = val;
    if (!val) {
      state.popOpen = false;
      saveStoredFocus(false);
      window.__HEARTH_DRIVER__?.dismissAllHelpers?.();
    }
    saveStoredOpen(val);
    drawer.classList.toggle("closed", !val);
    fab.classList.toggle("hidden", val);
    if (val) {
      if (state.flags?.coBrowse !== false) {
        window.__HEARTH_DRIVER__?.indexPage?.();
      }
      void fetchStatus();
      setTimeout(() => {
        if (state.open && state.view === "chat") inputEl.focus();
      }, 120);
    }
  }

  let statusRetryTimer = null;
  let statusRetryCount = 0;
  let initialFocusApplied = false;
  let isUnloading = false;
  window.addEventListener("beforeunload", () => { isUnloading = true; });
  window.addEventListener("pagehide", () => { isUnloading = true; });
  const STATUS_RETRY_DELAYS_MS = [2000, 5000, 10000];

  async function fetchStatus() {
    clearTimeout(statusRetryTimer);
    statusRetryTimer = null;
    const reqSeq = ++state.statusSeq;
    const res = await safeJsonFetch(`${API_BASE}/Status`, { method: "GET", timeoutMs: 15000 });
    if (reqSeq !== state.statusSeq) return false;
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      statusRetryCount = 0;
      state.enabled = false;
      host.style.display = "none";
      return false;
    }
    if (!res.ok) {
      if (state.enabled) {
        state.statusError = res.data?.error || `Hearth API returned HTTP ${res.status}.`;
        render();
      } else if ((res.status === 0 || res.status >= 500) && statusRetryCount < STATUS_RETRY_DELAYS_MS.length) {
        // Recover cleanly from transient IIS warmup / BlueGreen slot-boot timeouts without requiring manual refresh
        const delayMs = STATUS_RETRY_DELAYS_MS[statusRetryCount++];
        statusRetryTimer = setTimeout(() => { void fetchStatus(); }, delayMs);
      }
      return false;
    }
    statusRetryCount = 0;
    const data = res.data || {};
    if (!data.enabled) {
      state.enabled = false;
      host.style.display = "none";
      return false;
    }
    state.enabled = true;
    host.style.display = "";
    state.flags = data.flags || null;
    if (state.flags?.coBrowse !== false) {
      window.__HEARTH_DRIVER__?.startDomObserver?.();
    }
    state.statusError = null;
    state.configured = !!data.configured;
    if (data.defaultTier) state.defaultTier = data.defaultTier;
    if (data.defaultThinking) state.defaultThinking = data.defaultThinking;
    if (Array.isArray(data.tiers) && data.tiers.length) state.tiers = data.tiers;
    if (Array.isArray(data.thinkingLevels) && data.thinkingLevels.length) state.thinkingLevels = data.thinkingLevels;
    if (Array.isArray(data.fencedRoutes) && data.fencedRoutes.length) {
      state.fencedRoutes = data.fencedRoutes;
      window.__HEARTH_DRIVER__?.setFencedRoutes?.(data.fencedRoutes);
    }
    state.staff = data.staff || null;
    state.usage = data.usage || null;
    state.tools = data.tools || [];
    state.audit = data.audit || [];
    render();
    if (!initialFocusApplied) {
      initialFocusApplied = true;
      if (state.open && state.view === "chat" && loadStoredFocus() && !isEditableTarget(document.activeElement)) {
        requestAnimationFrame(() => {
          if (state.open && state.view === "chat" && !isEditableTarget(document.activeElement)) {
            inputEl.focus();
          }
        });
      }
      void maybeResumePendingContinuation();
    }
    return true;
  }

  function renderSegmentedTiers(currentTier) {
    const idx = Math.max(0, state.tiers.findIndex((t) => t.id === currentTier));
    return `
      <div class="seg" style="--n:${state.tiers.length};--i:${idx}" role="radiogroup" aria-label="Reasoning Level">
        ${state.tiers
          .map(
            (t) => `<button type="button" role="radio" aria-checked="${t.id === currentTier}" data-set-tier="${esc(t.id)}"><b>${esc(t.label)}</b><small>${esc(t.description)}</small></button>`
          )
          .join("")}
      </div>
    `;
  }

  function renderSegmentedThinking(currentThink) {
    const idx = Math.max(0, state.thinkingLevels.findIndex((t) => t.id === currentThink));
    return `
      <div class="seg" style="--n:${state.thinkingLevels.length};--i:${idx}" role="radiogroup" aria-label="Thinking">
        ${state.thinkingLevels
          .map(
            (t) => `<button type="button" role="radio" aria-checked="${t.id === currentThink}" data-set-think="${esc(t.id)}"><b>${esc(t.label)}</b></button>`
          )
          .join("")}
      </div>
    `;
  }

  function bindTierAndThinkingControls(container) {
    container.querySelectorAll("[data-set-tier]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.userTierOverride = btn.dataset.setTier;
        saveStoredChoice(STORAGE_TIER_KEY, state.userTierOverride);
        render();
      });
    });
    container.querySelectorAll("[data-set-think]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.userThinkingOverride = btn.dataset.setThink;
        saveStoredChoice(STORAGE_THINK_KEY, state.userThinkingOverride);
        render();
      });
    });
    container.querySelectorAll("[data-toggle-guided]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextVal = btn.dataset.toggleGuided === "toggle" ? !isGuidedMotion() : btn.dataset.toggleGuided === "guided";
        window.__HEARTH_DRIVER__?.setGuidedMotionEnabled(nextVal);
        render();
      });
    });
  }

  function renderSettingsView() {
    const pages = [
      { id: "model", label: "Model" },
      { id: "experience", label: "Experience" },
      { id: "safety", label: "Safety" },
    ];
    if (state.staff?.isAdmin) {
      pages.push({ id: "admin", label: "Admin" });
    }
    if (!pages.some((p) => p.id === state.settingsPage)) {
      state.settingsPage = "model";
    }

    settingsTabsEl.innerHTML = pages
      .map(
        (p) =>
          `<button type="button" role="tab" aria-selected="${p.id === state.settingsPage}" data-settings-tab="${p.id}">${esc(p.label)}</button>`
      )
      .join("");
    settingsTabsEl.querySelectorAll("[data-settings-tab]").forEach((b) => {
      b.addEventListener("click", () => {
        state.settingsPage = b.dataset.settingsTab;
        renderSettingsView();
      });
    });

    const curTier = activeTier();
    const curThink = activeThinking();
    const guided = isGuidedMotion();

    if (state.settingsPage === "model") {
      const u = state.usage || { estimatedUsd: 0, dailyCapUsd: 5, turns: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
      const pct = Math.min(100, Math.round(((Number(u.estimatedUsd) || 0) / Math.max(0.01, Number(u.dailyCapUsd) || 5)) * 100));
      settingsPagesEl.innerHTML = `
        <div class="group">
          <span class="label">Reasoning Level</span>
          ${renderSegmentedTiers(curTier)}
        </div>
        <div class="group">
          <span class="label">Thinking Effort</span>
          ${renderSegmentedThinking(curThink)}
        </div>
        <div class="group">
          <span class="label">Daily Usage Budget</span>
          <div class="card">
            <div class="usage-head">
              <b>$${Number(u.estimatedUsd || 0).toFixed(4)}</b>
              <span>of $${Number(u.dailyCapUsd || 5).toFixed(2)} daily cap (${pct}%)</span>
            </div>
            <div class="meter"><i style="width:${pct}%"></i></div>
            <dl class="stats">
              <div><dt>Turns</dt><dd>${esc(u.turns || 0)}</dd></div>
              <div><dt>In / Out</dt><dd>${esc(u.inputTokens || 0)} / ${esc(u.outputTokens || 0)}</dd></div>
              <div><dt>Cached</dt><dd>${esc(u.cacheReadTokens || 0)}</dd></div>
            </dl>
          </div>
        </div>
      `;
      bindTierAndThinkingControls(settingsPagesEl);
      return;
    }

    if (state.settingsPage === "experience") {
      settingsPagesEl.innerHTML = `
        <div class="group">
          <span class="label">Interaction Mode</span>
          <div class="seg two" style="--n:2;--i:${guided ? 0 : 1}" role="radiogroup" aria-label="Interaction Mode">
            <button type="button" role="radio" aria-checked="${guided}" data-toggle-guided="guided"><b>Guided Cursor</b><small>Shows every click</small></button>
            <button type="button" role="radio" aria-checked="${!guided}" data-toggle-guided="fast"><b>Fast Mode</b><small>Acts instantly</small></button>
          </div>
        </div>
        <div class="group">
          <span class="label">Window &amp; Session</span>
          <div class="card">
            <div class="row">
              <div><strong>Show Action Suggestions</strong><span>Quick prompt chips above the chat box</span></div>
              <button type="button" class="switch" role="switch" aria-checked="${!state.chipsDismissed}" aria-label="Show Action Suggestions" data-action="toggle-chips"></button>
            </div>
            <div class="row">
              <div><strong>Dismiss On-Screen Helpers</strong><span>Clears active cursor &amp; highlights (Esc)</span></div>
              <button type="button" class="btn" data-action="dismiss-helpers">Clear</button>
            </div>
            <div class="row">
              <div><strong>Reset Window Position</strong><span>Snap Hearth back to the right edge</span></div>
              <button type="button" class="btn" data-action="reset-window">Reset</button>
            </div>
            <div class="row">
              <div><strong>Clear Chat Session</strong><span>Starts a fresh conversation in this tab</span></div>
              <button type="button" class="btn danger" data-action="clear-chat">Clear</button>
            </div>
          </div>
        </div>
        <div class="group">
          <span class="label">Send Hearth Feedback</span>
          <div class="card">
            <select class="cfg-field" id="fb-category" aria-label="Feedback category">
              <option value="MissingTool" ${state.feedbackCategory === "MissingTool" ? "selected" : ""}>Missing Rock tool or screen support</option>
              <option value="ConfusingReply" ${state.feedbackCategory === "ConfusingReply" ? "selected" : ""}>Confusing or slow reply</option>
              <option value="PermissionWall" ${state.feedbackCategory === "PermissionWall" ? "selected" : ""}>Permission wall</option>
              <option value="Bug" ${state.feedbackCategory === "Bug" ? "selected" : ""}>Bug</option>
              <option value="Idea" ${state.feedbackCategory === "Idea" ? "selected" : ""}>Idea</option>
            </select>
            <input class="cfg-field" id="fb-summary" type="text" maxlength="160" value="${esc(state.feedbackSummary)}" placeholder="Short summary (e.g., Add Group Attendance lookup)…" />
            <div class="card-actions">
              <button type="button" class="btn primary" id="btn-send-fb" ${state.sendingFeedback ? "disabled" : ""}>${state.sendingFeedback ? "Sending…" : "Send Feedback"}</button>
            </div>
            ${state.feedbackNotice ? `<div class="cache-line" style="margin-top:6px;color:var(--ink)">${esc(state.feedbackNotice)}</div>` : ""}
          </div>
        </div>
      `;
      bindTierAndThinkingControls(settingsPagesEl);
      settingsPagesEl.querySelector("[data-action='toggle-chips']")?.addEventListener("click", () => {
        state.chipsDismissed = !state.chipsDismissed;
        try { sessionStorage.setItem(STORAGE_CHIPS_HIDDEN_KEY, state.chipsDismissed ? "1" : "0"); } catch {}
        renderSettingsView();
      });
      settingsPagesEl.querySelector("[data-action='dismiss-helpers']")?.addEventListener("click", () => {
        window.__HEARTH_DRIVER__?.dismissAllHelpers?.();
      });
      settingsPagesEl.querySelector("[data-action='reset-window']")?.addEventListener("click", () => {
        savedRectBeforeDodge = null;
        applyWindowRect(defaultWindowRect(), true);
      });
      settingsPagesEl.querySelector("[data-action='clear-chat']")?.addEventListener("click", () => {
        state.messages = defaultWelcome();
        saveStoredMessages(state.messages);
        window.__HEARTH_DRIVER__?.clearUserActivity?.();
        state.view = "chat";
        render();
      });
      const fbCatEl = shadow.getElementById("fb-category");
      const fbSumEl = shadow.getElementById("fb-summary");
      fbCatEl?.addEventListener("change", () => { state.feedbackCategory = fbCatEl.value; });
      fbSumEl?.addEventListener("input", () => { state.feedbackSummary = fbSumEl.value; });
      const fbBtn = shadow.getElementById("btn-send-fb");
      if (fbBtn) {
        fbBtn.addEventListener("click", async () => {
          if (state.sendingFeedback) return;
          const category = fbCatEl?.value || state.feedbackCategory || "Idea";
          const summary = (fbSumEl?.value ?? state.feedbackSummary ?? "").trim();
          state.feedbackCategory = category;
          state.feedbackSummary = fbSumEl?.value ?? state.feedbackSummary ?? "";
          if (summary.length < 4) {
            state.feedbackNotice = "Please enter at least 4 characters.";
            renderSettingsView();
            return;
          }
          state.sendingFeedback = true;
          state.feedbackNotice = "Logging feedback to Passion Hearth…";
          renderSettingsView();
          const ctx = getLiveContext();
          const res = await safeJsonFetch(`${API_BASE}/Feedback`, {
            method: "POST",
            body: { category, summary, route: ctx.route, pageId: ctx.pageId, tier: activeTier() },
          });
          state.sendingFeedback = false;
          if (res.ok && res.data?.ok) {
            if (res.data.audit) state.audit = res.data.audit;
            state.feedbackSummary = "";
            state.feedbackNotice = "Logged to Passion Hearth triage queue. Thank you!";
          } else {
            state.feedbackNotice = `Error: ${res.data?.error || res.data?.Message || res.status}`;
          }
          renderSettingsView();
        });
      }
      return;
    }

    if (state.settingsPage === "safety") {
      settingsPagesEl.innerHTML = `
        <div class="group">
          <span class="label">Dynamic C(agent) &lt;= C(user) Tool Manifest</span>
          <div class="card">
            ${state.tools.length
              ? state.tools
                  .map(
                    (t) => `<div class="tool-row"><span><strong>${esc(t.label)}</strong></span><span class="tag ${t.allowed ? "ok" : "no"}">${t.allowed ? "Allowed" : "Hidden"}</span></div>`
                  )
                  .join("")
              : `<div class="audit-row">Sign in to inspect authorized tools.</div>`}
          </div>
        </div>
        <div class="group">
          <span class="label">Live Audit &amp; RockCache Log</span>
          <div class="card">
            ${state.audit.length
              ? state.audit
                  .slice(0, 14)
                  .map(
                    (a) => `
                    <div class="audit-row">
                      <div><span class="tag ${a.decision === "BLOCKED" || a.decision === "DENIED" || a.decision === "ERROR" ? "no" : a.decision === "APPROVAL_REQUIRED" ? "warn" : "ok"}">${esc(a.decision)}</span> <strong>${esc(a.tool_name)}</strong> · ${esc(a.actor_name)}</div>
                      <div style="margin-top:2px">${esc(a.detail)}</div>
                      ${a.cache_event ? `<div class="cache-line">Cache: ${esc(a.cache_event)}</div>` : ""}
                    </div>`
                  )
                  .join("")
              : `<div class="audit-row">No actions logged yet in this session.</div>`}
          </div>
        </div>
      `;
      return;
    }

    if (state.settingsPage === "admin" && state.staff?.isAdmin) {
      const f = state.flags || { enabled: true, coBrowse: true, writeApprovals: false, allowAdmins: false };
      settingsPagesEl.innerHTML = `
        <div class="group">
          <span class="label">Feature Flags (Per-Environment SystemSettings)</span>
          <div class="card">
            ${[
              { key: "enabled", title: "Master Enabled", sub: "Global kill switch for this environment", val: !!f.enabled },
              { key: "coBrowse", title: "DOM Co-Browsing & Form Fill", sub: "Guided cursor, highlights, and stop-before-save", val: !!f.coBrowse },
              { key: "writeApprovals", title: "Approval-Gated Server Writes", sub: "HtmlContent, ShortLinks, and Connection updates", val: !!f.writeApprovals },
              { key: "allowAdmins", title: "Auto-Enable Rock Admins", sub: "Skip explicit Hearth Pilot role check for admins", val: !!f.allowAdmins },
            ]
              .map(
                (fl) => `
                <div class="row">
                  <div><strong>${esc(fl.title)}</strong><span>${esc(fl.sub)}</span></div>
                  <button type="button" class="switch" role="switch" aria-checked="${fl.val}" aria-label="${esc(fl.title)}" data-flag-key="${fl.key}" data-flag-next="${fl.val ? "0" : "1"}"></button>
                </div>`
              )
              .join("")}
          </div>
        </div>
        <div class="group">
          <span class="label">API Key &amp; Environment Defaults</span>
          <div class="card">
            <div style="font-size:11.5px;color:var(--ink-2);margin-bottom:8px">
              Key Status: <span class="tag ${state.configured ? "ok" : "warn"}">${state.configured ? "Encrypted Key Stored" : "Not Configured"}</span>
            </div>
            <input class="cfg-field" id="cfg-apikey" type="password" placeholder="sk-ant-… (stored encrypted in Rock SystemSettings)" autocomplete="off" />
            <select class="cfg-field" id="cfg-default-tier" aria-label="Default reasoning level">
              ${state.tiers.map((t) => `<option value="${esc(t.id)}" ${t.id === state.defaultTier ? "selected" : ""}>Default Level ${esc(t.label)} (${esc(t.description)})</option>`).join("")}
            </select>
            <select class="cfg-field" id="cfg-default-think" aria-label="Default thinking effort">
              ${state.thinkingLevels.map((t) => `<option value="${esc(t.id)}" ${t.id === state.defaultThinking ? "selected" : ""}>Default Thinking: ${esc(t.label)}</option>`).join("")}
            </select>
            <div class="card-actions">
              <button type="button" class="btn primary" id="btn-save-cfg" ${state.savingConfig ? "disabled" : ""}>${state.savingConfig ? "Saving…" : "Save Settings"}</button>
            </div>
            ${state.configNotice ? `<div class="cache-line" style="margin-top:6px;color:var(--ink)">${esc(state.configNotice)}</div>` : ""}
          </div>
        </div>
      `;

      settingsPagesEl.querySelectorAll("[data-flag-key]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          const res = await safeJsonFetch(`${API_BASE}/Configure`, {
            method: "POST",
            body: { [btn.dataset.flagKey]: btn.dataset.flagNext === "1" },
          });
          if (res.ok && res.data?.ok) {
            if (res.data.flags) state.flags = res.data.flags;
            state.configNotice = "Updated feature flag.";
          } else {
            state.configNotice = `Error updating flag: ${res.data?.error || res.data?.Message || res.status}`;
          }
          await fetchStatus();
        });
      });

      const saveBtn = shadow.getElementById("btn-save-cfg");
      if (saveBtn) {
        saveBtn.addEventListener("click", async () => {
          if (state.savingConfig) return;
          const apiKey = shadow.getElementById("cfg-apikey")?.value?.trim() || "";
          const defaultTier = shadow.getElementById("cfg-default-tier")?.value?.trim() || "";
          const defaultThinking = shadow.getElementById("cfg-default-think")?.value?.trim() || "";
          state.savingConfig = true;
          state.configNotice = "Saving encrypted settings…";
          renderSettingsView();
          const res = await safeJsonFetch(`${API_BASE}/Configure`, {
            method: "POST",
            body: { apiKey: apiKey || null, defaultTier: defaultTier || null, defaultThinking: defaultThinking || null },
          });
          state.savingConfig = false;
          if (res.ok && res.data?.ok) {
            state.configured = !!res.data.configured;
            state.defaultTier = res.data.defaultTier || state.defaultTier;
            state.defaultThinking = res.data.defaultThinking || state.defaultThinking;
            state.configNotice = "Saved in Rock SystemSettings.";
          } else {
            state.configNotice = `Error: ${res.data?.error || res.data?.Message || res.status}`;
          }
          await fetchStatus();
        });
      }
    }
  }

  function renderQuickPopover() {
    quickPopEl.classList.toggle("open", state.popOpen && state.view === "chat");
    quickBtnEl.setAttribute("aria-expanded", String(state.popOpen && state.view === "chat"));
    const curTier = activeTier();
    const curThink = activeThinking();
    const guided = isGuidedMotion();
    shadow.getElementById("quick-tier-lbl").textContent = curTier;
    shadow.getElementById("quick-think-lbl").textContent = thinkingLabel(curThink);

    if (!state.popOpen) return;
    quickPopEl.innerHTML = `
      <div class="group">
        <span class="label">Reasoning Level</span>
        ${renderSegmentedTiers(curTier)}
      </div>
      <div class="group">
        <span class="label">Thinking</span>
        ${renderSegmentedThinking(curThink)}
      </div>
      <div class="row">
        <div><strong>Guided Cursor</strong><span>Off switches to Fast Mode</span></div>
        <button type="button" class="switch" role="switch" aria-checked="${guided}" aria-label="Guided Cursor" data-toggle-guided="toggle"></button>
      </div>
    `;
    bindTierAndThinkingControls(quickPopEl);
  }

  let externalPresenceMood = null; // "shield" while stop_before_submit spotlight is active
  let inputFocusedState = false;
  let celebrateTimer = null;
  let celebrating = false;

  function computeHearthMood() {
    if (state.busy) return "busy";
    const hasOpenApproval = state.messages.some((m) => m.approval && !m.approval.applied);
    if (externalPresenceMood === "shield" || hasOpenApproval) return "shield";
    if (celebrating) return "celebrate";
    if (inputFocusedState && state.open) return "listening";
    return "idle";
  }

  function spriteFileForMood(mood) {
    if (mood === "shield") return "hearth-shield.webp";
    if (!motionAllowed()) return "hearth-badge-still.webp";
    if (mood === "busy" || mood === "celebrate") return "hearth-badge-active.webp";
    return "hearth-badge-idle.webp";
  }

  function syncHearthPresence() {
    const mood = computeHearthMood();
    const targetSrc = spriteUrl(spriteFileForMood(mood));
    for (const [wrapId, imgId] of [["head-flame", "head-sprite"], ["fab-flame", "fab-sprite"]]) {
      const wrap = shadow.getElementById(wrapId);
      const img = shadow.getElementById(imgId);
      if (wrap) {
        wrap.dataset.mood = mood;
        wrap.classList.toggle("mood-listening", mood === "listening");
        wrap.classList.toggle("mood-busy", mood === "busy");
        wrap.classList.toggle("mood-shield", mood === "shield");
        wrap.classList.toggle("mood-celebrate", mood === "celebrate");
      }
      if (img && img.dataset.spriteSrc !== targetSrc) {
        img.dataset.spriteSrc = targetSrc;
        img.src = targetSrc;
      }
    }
  }

  function triggerCelebratePulse() {
    celebrating = true;
    clearTimeout(celebrateTimer);
    syncHearthPresence();
    celebrateTimer = setTimeout(() => {
      celebrating = false;
      syncHearthPresence();
    }, 1500);
  }

  // Graceful inline SVG fallback if sprite assets ever fail to load in offline test harnesses
  for (const [wrapId, imgId] of [["head-flame", "head-sprite"], ["fab-flame", "fab-sprite"]]) {
    const img = shadow.getElementById(imgId);
    if (img) {
      img.addEventListener("error", () => {
        const wrap = shadow.getElementById(wrapId);
        if (!wrap || wrap.querySelector("svg")) return;
        img.style.display = "none";
        wrap.insertAdjacentHTML(
          "beforeend",
          `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>`
        );
      });
    }
  }

  function render() {
    state.ctx = getLiveContext();
    const fenced = isFencedRoute(state.ctx.route);
    const ctxLabelEl = shadow.getElementById("ctx-label");
    ctxLabelEl.textContent = screenLabel(state.ctx);
    const cachedIdx = state.flags?.coBrowse !== false ? window.__HEARTH_DRIVER__?.getCachedIndex?.() : null;
    if (cachedIdx?.summary) {
      ctxLabelEl.parentElement.title = `${cachedIdx.url} (${cachedIdx.summary.buttons} actions, ${cachedIdx.summary.links} links, ${cachedIdx.summary.inputs} inputs)`;
    } else {
      ctxLabelEl.parentElement.title = state.ctx.url || state.ctx.route || "";
    }
    shadow.getElementById("ctx-dot").classList.toggle("fenced", fenced);
    shadow.getElementById("ctx-role").textContent = state.staff?.roleLabel || "Rock Session";
    syncHearthPresence();
    sendBtn.disabled = !inputEl.value.trim() || state.busy;

    const inSettings = state.view === "settings";
    settingsBtn.setAttribute("aria-expanded", String(inSettings));
    chatView.classList.toggle("hidden", inSettings);
    settingsView.classList.toggle("hidden", !inSettings);

    if (inSettings) {
      renderSettingsView();
      return;
    }

    renderQuickPopover();
    dockEl.style.display = fenced ? "none" : "flex";
    const msgsHtml = [];

    if (state.statusError) {
      msgsHtml.push(`<div class="fenced-banner"><strong>Hearth Connection Notice</strong>${esc(state.statusError)}</div>`);
    } else if (!state.configured) {
      msgsHtml.push(`
        <div class="setup-banner">
          <strong>API Key Setup Needed</strong>
          ${state.staff?.isAdmin ? `Open the Settings gear above → Admin to store the encrypted API key.` : `Ask a Rock Admin to configure the API key in Settings → Admin.`}
        </div>
      `);
    }

    if (fenced) {
      msgsHtml.push(`
        <div class="fenced-banner">
          <strong>Hearth Disabled on ${esc(state.ctx.route)}</strong>
          Giving, Finance, and Sunday Check-In screens are hard-blocked at the route level in Phase 1.
        </div>
      `);
    }

    state.messages.forEach((m, idx) => {
      if (m.role === "user") {
        msgsHtml.push(`<div class="msg user">${esc(m.text)}</div>`);
        return;
      }
      let extra = "";
      if (m.securityBanner) {
        extra += `<div class="sec-banner">${esc(m.securityBanner)}</div>`;
      }
      if (m.copyText) {
        extra += `<div class="card-actions" style="margin-top:8px"><button type="button" class="btn" data-copy-idx="${idx}">Copy to Clipboard</button></div>`;
      }
      if (m.approval) {
        const ap = m.approval;
        extra += `
          <div class="approval-card ${ap.applied ? "applied" : ""}">
            <div class="approval-head">
              <img class="approval-shield" src="${esc(spriteUrl("hearth-shield.webp"))}" alt="" aria-hidden="true" width="22" height="22" onerror="this.remove()" />
              <div class="approval-title">${esc(ap.title)}</div>
            </div>
            <div class="approval-sub">${esc(ap.summary)}</div>
            ${ap.beforeText || ap.afterText
              ? `<div class="diff-box">${ap.beforeText ? `<div class="diff-before">${esc(ap.beforeText)}</div>` : ""}${ap.afterText ? `<div class="diff-after">${esc(ap.afterText)}</div>` : ""}</div>`
              : ""}
            <div class="card-actions">
              ${ap.applied
                ? `<span class="tag ok">Applied &amp; Logged to Rock History</span>${ap.resultRoute ? `<button type="button" class="btn ghost" data-open-route="${esc(ap.resultRoute)}">Open ${esc(ap.resultRoute)}</button>` : ""}`
                : `<button type="button" class="btn primary" data-approve-token="${esc(ap.token)}" ${ap.inFlight ? "disabled" : ""}>${ap.inFlight ? "Applying…" : "Approve & Apply"}</button>
                   <button type="button" class="btn ghost" data-dismiss-token="${esc(ap.token)}" ${ap.inFlight ? "disabled" : ""}>Cancel</button>`}
            </div>
          </div>
        `;
      }
      if (m.cobrowseLog && m.cobrowseLog.length) {
        extra += `<div class="cobrowse-log">${m.cobrowseLog.map((line) => `<div>• ${esc(line)}</div>`).join("")}</div>`;
      }
      const badgeParts = ["Hearth"];
      if (m.tier) badgeParts.push(m.tier);
      if (m.thinking && m.thinking !== "off") badgeParts.push(thinkingLabel(m.thinking));
      let welcomeHeroHtml = "";
      if (m.isWelcome) {
        const firstName = String(state.staff?.name || "").trim().split(/\s+/)[0];
        const greeting = firstName ? `Hey ${firstName}, I'm Hearth.` : "I'm Hearth.";
        const lanternSrc = spriteUrl(motionAllowed() ? "hearth-hero-idle.webp" : "hearth-badge-still.webp");
        welcomeHeroHtml = `
          <div class="welcome-hero">
            <img class="welcome-lantern" src="${esc(lanternSrc)}" alt="" aria-hidden="true" width="54" height="54" onerror="this.remove()" />
            <div>
              <div class="welcome-title">${esc(greeting)}</div>
              <div class="welcome-sub">Built into CONNECT · Press / anytime</div>
            </div>
          </div>
        `;
      }
      msgsHtml.push(`
        <div class="msg hearth ${m.fenced ? "fenced" : ""}">
          ${m.isWelcome ? welcomeHeroHtml : `<div class="msg-badge">${esc(badgeParts.join(" · "))}</div>`}
          <div class="md-body">${renderMarkdown(m.text)}</div>
          ${extra}
        </div>
      `);
    });

    if (state.busy) {
      const secs = state.busyStartMs ? ((Date.now() - state.busyStartMs) / 1000).toFixed(1) : "0.0";
      const activeSrc = spriteUrl(motionAllowed() ? "hearth-badge-active.webp" : "hearth-badge-still.webp");
      msgsHtml.push(
        `<div class="thinking-bar" id="hearth-thinking-bar" aria-label="Hearth is working"><img class="thinking-sprite" src="${esc(activeSrc)}" alt="" aria-hidden="true" width="20" height="20" onerror="this.remove()" /><span id="hearth-thinking-phase" style="flex:1">${esc(state.busyPhase || "Working with live Rock context…")}</span><span id="hearth-thinking-elapsed" style="font-family:var(--mono);font-size:11px;opacity:0.7;font-variant-numeric:tabular-nums">${secs}s</span></div>`
      );
    }

    bodyEl.innerHTML = msgsHtml.join("");
    bodyEl.scrollTop = bodyEl.scrollHeight;

    // Prefetch internal Rock links on hover so clicking a link in Hearth replies warms the destination before click
    bodyEl.querySelectorAll("a.md-link[href^='/']").forEach((a) => {
      a.addEventListener("pointerenter", () => {
        const href = a.getAttribute("href");
        if (!href || isFencedRoute(href) || document.head.querySelector(`link[rel="prefetch"][href="${CSS.escape(href)}"]`)) return;
        const lnk = document.createElement("link");
        lnk.rel = "prefetch";
        lnk.href = href;
        document.head.appendChild(lnk);
      }, { once: true });
    });

    bodyEl.querySelectorAll("[data-copy-idx]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const m = state.messages[Number(btn.dataset.copyIdx)];
        if (!m?.copyText) return;
        try { await navigator.clipboard.writeText(m.copyText); } catch {}
        btn.textContent = "Copied!";
        setTimeout(() => (btn.textContent = "Copy to Clipboard"), 1500);
      });
    });

    bodyEl.querySelectorAll("[data-approve-token]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const token = btn.dataset.approveToken;
        const msg = state.messages.find((m) => m.approval?.token === token);
        if (!msg?.approval || msg.approval.inFlight || msg.approval.applied) return;
        msg.approval.inFlight = true;
        render();
        const res = await safeJsonFetch(`${API_BASE}/Approve`, { method: "POST", body: { token }, timeoutMs: 30000 });
        const target = state.messages.find((m) => m.approval?.token === token);
        if (target?.approval) target.approval.inFlight = false;
        if (res.data?.tools) state.tools = res.data.tools;
        if (res.data?.audit) state.audit = res.data.audit;
        if (res.ok && res.data?.ok) {
          const routeMatch = String(res.data.message || "").match(/(\/(?:page|reporting\/reports|reporting\/dataviews|Person)\/\d+)/i);
          if (target?.approval) {
            target.approval.applied = true;
            if (routeMatch) target.approval.resultRoute = routeMatch[1];
          }
          triggerCelebratePulse();
          window.__HEARTH_DRIVER__?.recordApprovalCommit?.(target?.approval?.title || "Approved action", res.data.message);
          state.messages.push({
            role: "hearth",
            approvalConfirmed: true,
            text: `${res.data.message}${res.data.cacheEvent ? `\nCache event: ${res.data.cacheEvent}` : ""}`,
          });
        } else {
          state.messages.push({
            role: "hearth",
            text: `Approval rejected: ${res.data?.error || res.data?.Message || res.status}`,
            fenced: true,
          });
        }
        state.messages = state.messages.slice(-40);
        saveStoredMessages(state.messages);
        render();
      });
    });

    bodyEl.querySelectorAll("[data-open-route]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const dest = btn.dataset.openRoute;
        if (!dest) return;
        const check = window.__HEARTH_DRIVER__?.validateSameOriginRoute?.(dest);
        if (check?.ok) {
          void window.__HEARTH_DRIVER__?.runPlan?.({ steps: [{ type: "navigate", route: check.href, label: dest }] });
        }
      });
    });

    bodyEl.querySelectorAll("[data-dismiss-token]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const token = btn.dataset.dismissToken;
        const msg = state.messages.find((m) => m.approval?.token === token);
        if (!msg?.approval || msg.approval.inFlight) return;
        msg.approval = null;
        state.messages.push({ role: "hearth", text: "Canceled. Nothing changed in Rock." });
        state.messages = state.messages.slice(-40);
        saveStoredMessages(state.messages);
        render();
      });
    });

    const chipsRow = shadow.getElementById("hearth-chips-row");
    const chips = chipsForContext(state.ctx);
    if (chipsRow) chipsRow.classList.toggle("hidden", state.chipsDismissed || !chips.length);
    chipsEl.innerHTML = chips.map((c, i) => `<button type="button" class="chip" data-chip-idx="${i}">${esc(c.label)}</button>`).join("");
    chipsEl.querySelectorAll(".chip").forEach((b) => {
      b.addEventListener("click", () => {
        const c = chips[Number(b.dataset.chipIdx)];
        if (c) void sendPrompt(c.prompt);
      });
    });
  }

  let busyTickTimer = null;
  let activePlanMsgObj = null;
  let continuationChecked = false;

  const ACTION_VERB_RE = /\b(delete|remove|add|write|edit|update|fill|create|send|click|check|find|inspect|change|set|pin|save|highlight|mark|assign|archive|clear|copy|export|draft)\b/i;
  const COMPOUND_JOIN_RE = /\s+(?:and(?:\s+then)?|then)\s+|,\s*then\s+/i;

  function normComparableRoute(r) {
    try {
      const u = new URL(String(r || "/"), location.origin);
      const p = (u.pathname || "/").replace(/\/+$/, "").toLowerCase() || "/";
      return `${p}${u.search.toLowerCase()}`;
    } catch {
      return String(r || "/").replace(/\/+$/, "").toLowerCase() || "/";
    }
  }

  function inferInitialPhase(prompt) {
    const p = String(prompt || "").trim();
    if (!COMPOUND_JOIN_RE.test(p)) {
      const navM = p.match(/^(?:open|go\s+to|navigate\s+to|pull\s+up|view|show\s+me)\s+(.{2,48}?)(?:(?:'s|’s)?\s+(?:person\s+)?profile)?\.?$/i);
      if (navM) return `Finding ${navM[1].trim()} in CONNECT…`;
    }
    if (/\b(workflow|exception|error|stuck|fail)/i.test(p)) return "Checking Rock workflows & logs…";
    if (/\b(fill|type|write|note|click|select|check|edit|update|save|delete|remove)\b/i.test(p)) return "Preparing live page actions…";
    if (/\b(search|find|who\s+is|brief|person|family|household)\b/i.test(p)) return "Searching CONNECT directory…";
    return "Reading live CONNECT context…";
  }

  function isLikelyPureNavPrompt(prompt) {
    const p = String(prompt || "").trim();
    if (COMPOUND_JOIN_RE.test(p) || ACTION_VERB_RE.test(p)) return false;
    return /^(?:open|go\s+to|navigate\s+to|pull\s+up|view|show\s+me)\s+[a-zA-Z][a-zA-Z0-9 .'\-]{1,60}?(?:(?:'s|’s)?\s+(?:person\s+)?profile)?\.?$/i.test(p);
  }

  function extractFollowUpTask(prompt) {
    const p = String(prompt || "").trim();
    if (!p || isLikelyPureNavPrompt(p)) return "";
    const compound = p.match(
      /^(?:please\s+)?(?:open|go\s+to|navigate\s+to|pull\s+up|take\s+me\s+to|switch\s+to|visit|load|view|show(?:\s+me)?)\s+.+?(?:\s+(?:and(?:\s+then)?|then)|,\s*(?:then\s+)?)\s+(.+)$/i
    );
    if (compound && compound[1]) {
      return compound[1].trim().replace(/\.+$/, "");
    }
    if (ACTION_VERB_RE.test(p)) {
      return p;
    }
    return "";
  }

  function clearPendingContinuation() {
    try {
      sessionStorage.removeItem(STORAGE_PENDING_CONTINUE_KEY);
    } catch {}
  }

  function stageContinuationBeforePlan(domPlan, originalPrompt, explicitFollowUp, currentHops) {
    const steps = domPlan?.steps || [];
    const navIdx = steps.findIndex((s) => s && s.type === "navigate" && s.route);
    if (navIdx === -1) return false;
    const navStep = steps[navIdx];
    const nextHops = (Number(currentHops) || 0) + 1;
    if (nextHops > MAX_CONTINUE_HOPS) return false;
    if (isFencedRoute(navStep.route) || window.__HEARTH_DRIVER__?.isFencedRoute?.(navStep.route)) return false;
    const remainingSteps = steps.slice(navIdx + 1);
    const followUpTask = String(explicitFollowUp || "").trim() || extractFollowUpTask(originalPrompt);
    if (!remainingSteps.length && !followUpTask) return false;
    try {
      sessionStorage.setItem(
        STORAGE_PENDING_CONTINUE_KEY,
        JSON.stringify({
          originalPrompt: String(originalPrompt || "").trim(),
          followUpTask,
          remainingSteps,
          fromRoute: location.pathname + location.search,
          targetRoute: navStep.route,
          hops: nextHops,
          createdAt: Date.now(),
        })
      );
      return true;
    } catch {
      return false;
    }
  }

  function consumePendingContinuation() {
    let raw = null;
    try {
      raw = sessionStorage.getItem(STORAGE_PENDING_CONTINUE_KEY);
      // Consume immediately so a reload or exception can never double-fire or loop
      sessionStorage.removeItem(STORAGE_PENDING_CONTINUE_KEY);
    } catch {
      return null;
    }
    if (!raw) return null;
    try {
      const rec = JSON.parse(raw);
      if (!rec || typeof rec !== "object") return null;
      const age = Date.now() - Number(rec.createdAt || 0);
      const hops = Number(rec.hops || 0);
      if (age < 0 || age > PENDING_CONTINUE_TTL_MS) return null;
      if (hops < 1 || hops > MAX_CONTINUE_HOPS) return null;
      return rec;
    } catch {
      return null;
    }
  }

  async function waitForPageDomReady(maxWaitMs = 2000) {
    const start = Date.now();
    if (document.readyState !== "complete") {
      await new Promise((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          window.removeEventListener("load", done);
          resolve();
        };
        window.addEventListener("load", done, { once: true });
        setTimeout(done, Math.min(1200, maxWaitMs));
      });
    }
    const driver = window.__HEARTH_DRIVER__;
    if (!driver?.indexPage) return;
    let lastSig = "";
    let stableTicks = 0;
    while (Date.now() - start < maxWaitMs) {
      const idx = driver.indexPage();
      const s = idx?.summary || {};
      const total = (s.buttons || 0) + (s.inputs || 0) + (s.links || 0);
      const sig = `${s.buttons || 0}:${s.inputs || 0}:${s.links || 0}`;
      if (total > 0 && sig === lastSig) {
        stableTicks++;
        if (stableTicks >= 2) return;
      } else {
        stableTicks = 0;
        lastSig = sig;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  async function maybeResumePendingContinuation() {
    if (continuationChecked) return;
    continuationChecked = true;
    const rec = consumePendingContinuation();
    if (!rec) return;
    if (state.flags?.coBrowse === false) return;
    const currentRoute = location.pathname + location.search;
    if (isFencedRoute(currentRoute) || window.__HEARTH_DRIVER__?.isFencedRoute?.(currentRoute)) return;
    const movedPage =
      normComparableRoute(currentRoute) !== normComparableRoute(rec.fromRoute) ||
      normComparableRoute(currentRoute) === normComparableRoute(rec.targetRoute);
    if (!movedPage) return;

    const shortTask = String(rec.followUpTask || rec.originalPrompt || "continuing task").slice(0, 64);
    state.view = "chat";
    state.popOpen = false;
    if (!state.open) setOpen(true);
    state.busy = true;
    startBusyClock(`Continuing on this page: ${shortTask}…`, activeTier());
    render();

    try {
      await waitForPageDomReady(2000);
      const driver = window.__HEARTH_DRIVER__;
      if (Array.isArray(rec.remainingSteps) && rec.remainingSteps.length && driver?.runPlan) {
        const lastHearth = [...state.messages].reverse().find((m) => m.role === "hearth" && !m.isWelcome);
        if (lastHearth) activePlanMsgObj = lastHearth;
        const exec = await driver.runPlan({ steps: rec.remainingSteps });
        activePlanMsgObj = null;
        if (exec && (exec.ok || exec.stoppedBeforeSubmit)) {
          if (lastHearth) {
            lastHearth.cobrowseLog = [...(lastHearth.cobrowseLog || []), ...(exec.log || [])];
            saveStoredMessages(state.messages);
          }
          stopBusyClock();
          state.busy = false;
          render();
          return;
        }
      }
    } catch {}

    stopBusyClock();
    state.busy = false;
    const taskDesc = rec.followUpTask || rec.originalPrompt;
    const resumePrompt = `Continue the user's request now that we arrived on ${currentRoute}: "${taskDesc}". You are already on the destination page. Do not navigate away or reload. Act on the visible controls right away and stop right before any Save, Send, or Delete click.`;
    await sendPrompt(resumePrompt, {
      isContinuation: true,
      continuationHops: rec.hops,
      displayHint: shortTask,
    });
    if (state.open && state.view === "chat" && loadStoredFocus() && !isEditableTarget(document.activeElement)) {
      inputEl.focus();
    }
  }

  function startBusyClock(initialPhase, tier) {
    clearTimeout(busyTickTimer);
    state.busyStartMs = Date.now();
    state.busyPhase = initialPhase;
    const tick = () => {
      if (!state.busy) {
        busyTickTimer = null;
        return;
      }
      const secs = (Date.now() - state.busyStartMs) / 1000;
      const phaseEl = shadow.getElementById("hearth-thinking-phase");
      const elapsedEl = shadow.getElementById("hearth-thinking-elapsed");
      if (secs >= 5.5 && state.busyPhase === `Reasoning (Level ${tier})…`) {
        state.busyPhase = `Waiting on CONNECT & Level ${tier}…`;
      } else if (secs >= 1.8 && state.busyPhase === initialPhase) {
        state.busyPhase = `Reasoning (Level ${tier})…`;
      }
      if (phaseEl) phaseEl.textContent = state.busyPhase;
      if (elapsedEl) elapsedEl.textContent = `${secs.toFixed(1)}s`;
      busyTickTimer = setTimeout(tick, 100);
    };
    busyTickTimer = setTimeout(tick, 100);
  }

  function stopBusyClock() {
    clearTimeout(busyTickTimer);
    busyTickTimer = null;
  }

  window.addEventListener("hearth:step-progress", (e) => {
    const d = e.detail || {};
    if (!activePlanMsgObj) return;
    const prefix = d.state === "done" ? "✓ " : d.state === "stopped" ? "⏸ " : d.state === "error" ? "✕ " : "→ ";
    if (!Array.isArray(activePlanMsgObj.cobrowseLog)) activePlanMsgObj.cobrowseLog = [];
    const idx = Number.isInteger(d.index) && d.index >= 0 ? d.index : activePlanMsgObj.cobrowseLog.length;
    activePlanMsgObj.cobrowseLog[idx] = `${prefix}${d.text || ""}`;
    // Update the last message's live checklist in place (zero full DOM rebuild)
    const logs = bodyEl.querySelectorAll(".cobrowse-log");
    const lastLog = logs[logs.length - 1];
    if (lastLog) {
      lastLog.innerHTML = activePlanMsgObj.cobrowseLog.map((line) => `<div>${esc(line)}</div>`).join("");
      bodyEl.scrollTop = bodyEl.scrollHeight;
    }
  });

  async function sendPrompt(text, opts = {}) {
    const clean = String(text || "").trim();
    if (!clean || state.busy) return;
    const isContinuation = !!opts.isContinuation;
    const continuationHops = Number(opts.continuationHops || 0);
    state.view = "chat";
    state.popOpen = false;
    if (!isContinuation) {
      state.messages.push({ role: "user", text: clean });
      state.messages = state.messages.slice(-40);
      saveStoredMessages(state.messages);
      inputEl.value = "";
    }
    state.busy = true;
    const chosenTierEarly = activeTier();
    startBusyClock(
      isContinuation ? `Continuing on this page: ${opts.displayHint || "resuming"}…` : inferInitialPhase(clean),
      chosenTierEarly
    );
    render();

    try {
      const coBrowseAllowed = state.flags?.coBrowse !== false;
      // Zero-LLM fast path (gated by coBrowse feature flag so Admin kill switch disables all DOM inspection & browser nav)
      let localRes = !isContinuation && coBrowseAllowed ? window.__HEARTH_DRIVER__?.tryDeterministicCommand?.(clean) : null;
      if (!isContinuation && coBrowseAllowed && !localRes && /^(?:open|go\s+to|view)\s+(?:the\s+|their\s+|his\s+|her\s+)?profile\.?$/i.test(clean)) {
        const lastHearth = [...state.messages].slice(0, -1).reverse().find((m) => m.role === "hearth" && !m.isWelcome && !m.fenced);
        const matches = [...new Set((lastHearth?.text || "").match(/\/Person\/\d+/gi) || [])];
        if (matches.length === 1) {
          const navCheck = window.__HEARTH_DRIVER__?.validateSameOriginRoute
            ? window.__HEARTH_DRIVER__.validateSameOriginRoute(matches[0])
            : { ok: !isFencedRoute(matches[0]), href: matches[0] };
          if (navCheck.ok) {
            localRes = {
              handled: true,
              local: true,
              reply: `Opening \`${navCheck.href}\`.`,
              domPlan: { steps: [{ type: "navigate", route: navCheck.href }] },
            };
          }
        }
      }
      if (localRes && localRes.handled) {
        const localMsg = {
          role: "hearth",
          tier: "Instant",
          thinking: "off",
          text: localRes.reply || "Done.",
          fenced: !!localRes.fenced,
          cobrowseLog: localRes.domPlan?.steps?.length ? ["Starting…"] : [],
        };
        state.messages.push(localMsg);
        state.messages = state.messages.slice(-40);
        saveStoredMessages(state.messages);
        stopBusyClock();
        render();

        if (coBrowseAllowed && localRes.domPlan && window.__HEARTH_DRIVER__) {
          const staged = stageContinuationBeforePlan(localRes.domPlan, clean, localRes.continueFollowUp, continuationHops);
          activePlanMsgObj = localMsg;
          const exec = await window.__HEARTH_DRIVER__.runPlan(localRes.domPlan);
          activePlanMsgObj = null;
          if (staged && !exec?.navigating) clearPendingContinuation();
          localMsg.cobrowseLog = exec.log || [];
          saveStoredMessages(state.messages);
        }
        return;
      }

      // Skip expensive full-page DOM indexing for pure person-lookup nav prompts (still attach recent user activity!)
      const skipDomScan = !isContinuation && isLikelyPureNavPrompt(clean);
      const domSnapshot = coBrowseAllowed && window.__HEARTH_DRIVER__
        ? (skipDomScan
            ? { recentActivity: window.__HEARTH_DRIVER__.getRecentActivity?.() || [] }
            : window.__HEARTH_DRIVER__.indexPage())
        : null;
      const ctx = getLiveContext();
      // Exclude welcome banner, fenced/blocked replies, and their triggering user turns so prior fenced checks never pollute later clean prompts
      const priorMsgs = isContinuation ? state.messages : state.messages.slice(0, -1);
      const cleanHistory = [];
      for (let idx = 0; idx < priorMsgs.length; idx++) {
        const m = priorMsgs[idx];
        if (m.isWelcome || m.fenced) continue;
        if (m.role === "user" && priorMsgs[idx + 1]?.fenced) continue;
        if (m.approvalConfirmed) {
          cleanHistory.push({ role: "user", text: `[Staff clicked Approve & Apply; server confirmed]: ${m.text}` });
          continue;
        }
        cleanHistory.push({ role: m.role === "user" ? "user" : "assistant", text: m.text });
      }
      const historyPayload = cleanHistory.slice(-8);

      const chosenTier = activeTier();
      const chosenThink = activeThinking();
      const res = await safeJsonFetch(`${API_BASE}/Chat`, {
        method: "POST",
        timeoutMs: 65000,
        body: {
          prompt: clean,
          tier: chosenTier,
          thinking: chosenThink,
          history: historyPayload,
          context: {
            route: ctx.route,
            pageId: ctx.pageId,
            personId: ctx.personId,
            connectionRequestId: ctx.connectionRequestId,
            workflowId: ctx.workflowId,
            dom: domSnapshot,
          },
        },
      });

      const data = res.data || {};
      if (data.usage) state.usage = data.usage;
      if (data.tools) state.tools = data.tools;
      if (data.audit) state.audit = data.audit;
      if (data.flags) state.flags = data.flags;
      if (data.needsConfiguration) state.configured = false;

      const effectiveCoBrowse = state.flags?.coBrowse !== false;
      const plannedLabels = effectiveCoBrowse
        ? (data.domPlan?.steps || []).map((s) => {
            if (s.type === "navigate") return `Opening ${s.label ? `${s.label} (${s.route})` : s.route}…`;
            if (s.type === "back") return "Going back…";
            if (s.type === "click") return `Clicking "${s.target}"…`;
            if (s.type === "fill") return `Filling "${s.target}"…`;
            if (s.type === "window") return `Adjusting Hearth window (${s.action || "compact"})`;
            if (s.type === "stop_before_submit") return `Stopping before "${s.target}" for review`;
            return s.type;
          })
        : [];

      const msgObj = {
        role: "hearth",
        tier: data.tier || chosenTier,
        thinking: data.thinking || chosenThink,
        text: data.reply || data.error || data.Message || "Done.",
        fenced: !!data.fenced || !res.ok,
        securityBanner: data.securityBanner || null,
        copyText: data.copyText || null,
        approval: data.approval || null,
        cobrowseLog: plannedLabels.length ? plannedLabels : [],
      };
      state.messages.push(msgObj);
      state.messages = state.messages.slice(-40);
      saveStoredMessages(state.messages);
      stopBusyClock();
      render();

      if (effectiveCoBrowse && data.domPlan && window.__HEARTH_DRIVER__) {
        const staged = stageContinuationBeforePlan(data.domPlan, clean, null, continuationHops);
        activePlanMsgObj = msgObj;
        const exec = await window.__HEARTH_DRIVER__.runPlan(data.domPlan);
        activePlanMsgObj = null;
        if (staged && !exec?.navigating) clearPendingContinuation();
        msgObj.cobrowseLog = exec.log || [];
        saveStoredMessages(state.messages);
      }
    } catch (err) {
      state.messages.push({ role: "hearth", text: `Error talking to Hearth: ${err?.message || err}`, fenced: true });
      saveStoredMessages(state.messages);
    } finally {
      activePlanMsgObj = null;
      stopBusyClock();
      state.busy = false;
      render();
    }
  }

  fab.addEventListener("click", () => setOpen(true));
  shadow.getElementById("btn-close").addEventListener("click", () => setOpen(false));
  shadow.getElementById("btn-dismiss-chips").addEventListener("click", () => {
    state.chipsDismissed = true;
    try { sessionStorage.setItem(STORAGE_CHIPS_HIDDEN_KEY, "1"); } catch {}
    render();
  });
  settingsBtn.addEventListener("click", () => {
    state.popOpen = false;
    state.view = state.view === "settings" ? "chat" : "settings";
    if (state.view === "settings") void fetchStatus();
    render();
  });
  shadow.getElementById("btn-settings-back").addEventListener("click", () => {
    state.view = "chat";
    render();
  });
  quickBtnEl.addEventListener("click", (e) => {
    e.stopPropagation();
    state.popOpen = !state.popOpen;
    renderQuickPopover();
  });
  shadow.addEventListener("click", (e) => {
    if (state.popOpen && !e.composedPath().includes(quickPopEl) && !e.composedPath().includes(quickBtnEl)) {
      state.popOpen = false;
      renderQuickPopover();
    }
  });

  window.addEventListener("hearth:dock-side", (e) => {
    const reason = e.detail?.reason || "";
    if (reason === "auto-dodge") {
      if (!savedRectBeforeDodge) savedRectBeforeDodge = { ...winRect };
      const side = e.detail?.side === "left" ? "left" : "right";
      const nextLeft = side === "left" ? 12 : Math.max(12, window.innerWidth - winRect.width - 12);
      applyWindowRect({ ...winRect, left: nextLeft }, false);
    } else if (reason === "restore" && savedRectBeforeDodge) {
      const prev = savedRectBeforeDodge;
      savedRectBeforeDodge = null;
      applyWindowRect(prev, false);
    }
  });

  window.addEventListener("hearth:window-control", (e) => {
    const d = e.detail || {};
    savedRectBeforeDodge = null;
    if (d.action === "minimize") {
      setOpen(false);
    } else if (d.action === "restore") {
      setOpen(true);
    } else if (d.action === "compact") {
      setOpen(true);
      applyWindowRect({ ...winRect, width: 350, height: Math.min(winRect.height, 480) }, true);
    } else if (d.action === "reset") {
      setOpen(true);
      applyWindowRect(defaultWindowRect(), true);
    } else if (d.action === "move" || d.action === "resize") {
      setOpen(true);
      const next = { ...winRect };
      if (isFiniteNum(d.width)) next.width = Number(d.width);
      if (isFiniteNum(d.height)) next.height = Number(d.height);
      if (d.side === "left") next.left = 12;
      if (d.side === "right") next.left = Math.max(12, window.innerWidth - next.width - 12);
      if (isFiniteNum(d.x)) next.left = Number(d.x);
      if (isFiniteNum(d.y)) next.top = Number(d.y);
      applyWindowRect(next, true);
    }
  });

  window.addEventListener("hearth:presence", (e) => {
    const mood = e.detail?.mood || "idle";
    externalPresenceMood = mood === "shield" ? "shield" : null;
    syncHearthPresence();
  });

  window.addEventListener("hearth:user-action", (e) => {
    const act = e.detail;
    if (!act || !act.label) return;
    if (act.confirmedSubmit && act.type === "click") {
      externalPresenceMood = null;
      triggerCelebratePulse();
      // Reflect confirmed human submit click directly inside Hearth's last assistant card so the user sees Hearth stayed in sync
      const lastHearth = [...state.messages].reverse().find((m) => m.role === "hearth" && !m.isWelcome);
      if (!lastHearth) return;
      if (!Array.isArray(lastHearth.cobrowseLog)) lastHearth.cobrowseLog = [];
      const line = `✓ You clicked "${act.label}"`;
      if (lastHearth.cobrowseLog[lastHearth.cobrowseLog.length - 1] !== line) {
        lastHearth.cobrowseLog.push(line);
        saveStoredMessages(state.messages);
        if (state.open && state.view === "chat") render();
      }
      return;
    }
    if (act.dismissedSubmit) {
      externalPresenceMood = null;
      syncHearthPresence();
      const lastHearth = [...state.messages].reverse().find((m) => m.role === "hearth" && !m.isWelcome);
      if (!lastHearth) return;
      if (!Array.isArray(lastHearth.cobrowseLog)) lastHearth.cobrowseLog = [];
      const targetName = act.dismissedSubmitLabel || act.label;
      const line =
        act.type === "click" && act.label && act.label !== targetName
          ? `You clicked "${act.label}" (cleared "${targetName}" highlight)`
          : act.detail === "control closed"
            ? `"${targetName}" closed (highlight cleared)`
            : `Highlight cleared ("${targetName}")`;
      if (lastHearth.cobrowseLog[lastHearth.cobrowseLog.length - 1] !== line) {
        lastHearth.cobrowseLog.push(line);
        saveStoredMessages(state.messages);
        if (state.open && state.view === "chat") render();
      }
    }
  });

  window.addEventListener("hearth:motion-changed", () => {
    syncHearthPresence();
    if (state.open) render();
  });

  inputEl.addEventListener("focus", () => {
    inputFocusedState = true;
    celebrating = false;
    clearTimeout(celebrateTimer);
    saveStoredFocus(true);
    syncHearthPresence();
  });
  inputEl.addEventListener("blur", () => {
    inputFocusedState = false;
    if (!isUnloading && document.hasFocus()) {
      saveStoredFocus(false);
    }
    syncHearthPresence();
  });
  inputEl.addEventListener("input", () => {
    sendBtn.disabled = !inputEl.value.trim() || state.busy;
  });
  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!sendBtn.disabled) {
        saveStoredFocus(true);
        void sendPrompt(inputEl.value);
      }
    }
  });
  sendBtn.addEventListener("click", () => {
    saveStoredFocus(true);
    void sendPrompt(inputEl.value);
  });

  window.addEventListener("keydown", (e) => {
    if (!state.enabled) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      setOpen(!state.open);
      return;
    }
    if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const origin = (typeof e.composedPath === "function" && e.composedPath()[0]) || e.target;
      if (isEditableTarget(origin)) return;
      e.preventDefault();
      state.view = "chat";
      state.popOpen = false;
      if (!state.open) {
        setOpen(true);
      }
      render();
      inputEl.focus();
    }
  });

  window.addEventListener("hearth:dom-updated", (e) => {
    const nextCtx = getLiveContext();
    const idx = state.flags?.coBrowse !== false ? (e?.detail || window.__HEARTH_DRIVER__?.getCachedIndex?.()) : null;
    const ctxLabelEl = shadow.getElementById("ctx-label");
    if (ctxLabelEl && idx?.summary) {
      ctxLabelEl.parentElement.title = `${idx.url} (${idx.summary.buttons} actions, ${idx.summary.links} links, ${idx.summary.inputs} inputs)`;
    }
    if (nextCtx.route !== state.ctx.route || nextCtx.pageId !== state.ctx.pageId) {
      state.ctx = nextCtx;
      if (state.open) render();
    }
  });

  void fetchStatus();
})();
