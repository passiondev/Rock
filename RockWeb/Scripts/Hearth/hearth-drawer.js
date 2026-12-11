// Passion OS Phase 1 Trojan Horse: Production Shadow DOM Hearth Drawer for Rock RMS v19.4.4
// Mounted on staging via RockWeb/Scripts/Hearth/hearth-loader.lava.html (role-gated to "Hearth Pilot").
// Isolated inside #hearth-root Shadow DOM so Rock's Bootstrap 3 CSS never leaks into Passion Liquid Glass.
(() => {
  if (document.getElementById("hearth-root")) return;

  const cfg = window.__HEARTH__ || {};
  const API_BASE = (cfg.apiBase || "/api/Hearth").replace(/\/+$/, "");
  const STORAGE_OPEN_KEY = "passion.hearth.open.v1";
  const STORAGE_MSGS_KEY = "passion.hearth.messages.v1";
  const STORAGE_RECT_KEY = "passion.hearth.windowRect.v1";
  const STORAGE_TIER_KEY = "passion.hearth.tier.v1";
  const DEFAULT_TIERS = [
    { id: "B", label: "B", description: "Fast" },
    { id: "A", label: "A", description: "Balanced" },
    { id: "S-", label: "S-", description: "Deep" },
    { id: "S+", label: "S+", description: "Max" },
  ];

  function loadStoredTier() {
    try {
      const v = localStorage.getItem(STORAGE_TIER_KEY);
      if (v && DEFAULT_TIERS.some((t) => t.id === v)) return v;
    } catch {}
    return "B";
  }

  function saveStoredTier(tier) {
    try {
      localStorage.setItem(STORAGE_TIER_KEY, tier);
    } catch {}
  }

  function defaultWindowRect() {
    const w = Math.min(430, Math.max(320, window.innerWidth - 24));
    const h = Math.max(420, window.innerHeight - 24);
    return { left: Math.max(12, window.innerWidth - w - 12), top: 12, width: w, height: h };
  }

  function clampWindowRect(r) {
    const minW = 320;
    const minH = 360;
    const maxW = Math.max(minW, window.innerWidth - 24);
    const maxH = Math.max(minH, window.innerHeight - 24);
    const width = Math.min(maxW, Math.max(minW, Number(r.width) || 430));
    const height = Math.min(maxH, Math.max(minH, Number(r.height) || (window.innerHeight - 24)));
    const left = Math.min(Math.max(12, window.innerWidth - width - 12), Math.max(12, Number(r.left) || 12));
    const top = Math.min(Math.max(12, window.innerHeight - height - 12), Math.max(12, Number(r.top) || 12));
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

  function defaultWelcome() {
    return [
      {
        role: "hearth",
        text: "I am Hearth, running inside CONNECT on your existing Rock session. I can read your current page, highlight buttons, fill forms live (stopping right before Save or Send), look up people and workflows, and propose approval-gated edits.",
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
    try {
      const compact = msgs.slice(-14).map((m) => ({
        role: m.role,
        tier: m.tier || null,
        text: m.text,
        fenced: !!m.fenced,
        securityBanner: m.securityBanner || null,
        copyText: m.copyText || null,
        cobrowseLog: m.cobrowseLog || [],
        approval: m.approval ? { ...m.approval } : null,
      }));
      sessionStorage.setItem(STORAGE_MSGS_KEY, JSON.stringify(compact));
    } catch {}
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
    open: loadStoredOpen(),
    tab: "chat",
    ctx: getLiveContext(),
    configured: true,
    tier: loadStoredTier(),
    defaultTier: "B",
    tiers: DEFAULT_TIERS,
    flags: null,
    staff: null,
    usage: null,
    tools: [],
    audit: [],
    busy: false,
    statusError: null,
    configNotice: null,
    messages: loadStoredMessages(),
  };

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderInlineMd(raw) {
    let s = esc(raw);
    const codeSlots = [];
    s = s.replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = codeSlots.length;
      codeSlots.push(`<code>${code}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });
    // Safe markdown links: relative paths (/...) or https:// only
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
      const cleanHref = href.replace(/&amp;/g, "&");
      if (/^\/(?!\/)/.test(cleanHref) || /^https:\/\//i.test(cleanHref)) {
        const target = /^https:\/\//i.test(cleanHref) ? ' target="_blank" rel="noopener noreferrer"' : "";
        return `<a class="md-link" href="${esc(cleanHref)}"${target}>${label}</a>`;
      }
      return label;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
    s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeSlots[Number(i)] || "");
    return s;
  }

  function isTableSep(line) {
    return /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);
  }

  function splitTableRow(line) {
    let trimmed = line.trim();
    if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
    if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
    return trimmed.split("|").map((c) => c.trim());
  }

  function renderMarkdown(text) {
    const src = String(text ?? "").replace(/\r\n/g, "\n");
    const lines = src.split("\n");
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Fenced code block
      if (/^\s*```/.test(line)) {
        const codeLines = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        out.push(`<pre class="md-pre"><code>${esc(codeLines.join("\n"))}</code></pre>`);
        continue;
      }

      // Blank line
      if (!line.trim()) {
        i++;
        continue;
      }

      // Horizontal rule
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
        out.push(`<hr class="md-hr" />`);
        i++;
        continue;
      }

      // Heading
      const hMatch = line.match(/^\s*(#{1,3})\s+(.+)$/);
      if (hMatch) {
        const lvl = hMatch[1].length;
        out.push(`<div class="md-h md-h${lvl}">${renderInlineMd(hMatch[2].trim())}</div>`);
        i++;
        continue;
      }

      // GFM Table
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

      // Unordered list
      if (/^\s*[-*•]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*•]\s+/, ""));
          i++;
        }
        out.push(`<ul class="md-list">${items.map((it) => `<li>${renderInlineMd(it)}</li>`).join("")}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
          i++;
        }
        out.push(`<ol class="md-list md-ol">${items.map((it) => `<li>${renderInlineMd(it)}</li>`).join("")}</ol>`);
        continue;
      }

      // Paragraph (collect consecutive plain lines)
      const para = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^\s*```/.test(lines[i]) &&
        !/^\s*(#{1,3})\s+/.test(lines[i]) &&
        !/^\s*([-*_])\1{2,}\s*$/.test(lines[i]) &&
        !/^\s*[-*•]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !(lines[i].includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1]))
      ) {
        para.push(renderInlineMd(lines[i]));
        i++;
      }
      out.push(`<p class="md-p">${para.join("<br />")}</p>`);
    }

    return out.join("");
  }

  function isFencedRoute(route) {
    const r = String(route || "").toLowerCase();
    return r.includes("/giving") || r.includes("/finance") || r.includes("/checkin") || r.includes("/check-in");
  }

  function screenLabel(ctx) {
    if (isFencedRoute(ctx.route)) return `${ctx.route} (FENCED)`;
    if (ctx.personId) return `Person #${ctx.personId}`;
    if (ctx.connectionRequestId) return `Connection #${ctx.connectionRequestId}`;
    if (ctx.workflowId) return `Workflow #${ctx.workflowId}`;
    if (ctx.pageId) {
      const cleanTitle = String(ctx.title || "").replace(/\s*\|\s*.*$/, "").trim();
      return cleanTitle ? `${cleanTitle} (Page #${ctx.pageId})` : `Page #${ctx.pageId}`;
    }
    const cleanTitle = String(ctx.title || "").replace(/\s*\|\s*.*$/, "").trim();
    return cleanTitle || ctx.route || "CONNECT";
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
        { label: "Diagnose workflows", prompt: "Check recent active workflows and any Rock exceptions related to this page." },
      ];
    }
    if (r.includes("shortlink")) {
      return [
        { label: "List recent shortlinks", prompt: "List the most recent Rock shortlinks." },
        { label: "Fill a new shortlink (stop before Save)", prompt: "Inspect this page and help me fill out a test shortlink form, stopping right before Save." },
        { label: "Test allowlist guard", prompt: "Propose a shortlink /test-phish pointing to https://evil.example/steal" },
      ];
    }
    if (ctx.workflowId || r.includes("workflow")) {
      return [
        { label: "Diagnose workflows & errors", prompt: "Diagnose active workflows and any recent ExceptionLog entries on this page." },
        { label: "Inspect page controls", prompt: "What buttons and inputs can I interact with on this screen?" },
      ];
    }
    if (r.includes("communication")) {
      return [
        { label: "Draft warm follow-up (stop before Send)", prompt: "Inspect the fields on this communication composer and help me draft a warm follow-up message, stopping right before Send." },
        { label: "Go back", prompt: "Go back to the previous page." },
      ];
    }
    return [
      { label: "Inspect this page", prompt: "What buttons, links, and form fields are on this Rock page right now?" },
      { label: "Check recent workflows", prompt: "Diagnose any active workflows and recent Rock exceptions." },
      { label: "Inspect page blocks", prompt: "Read the blocks and HTML/Lava content on this page if available." },
    ];
  }

  shadow.innerHTML = `
    <style>
      /* Hearth drawer: Fable 5.2 Warm Alabaster Liquid Glass */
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
        --surface-strong: rgb(255 255 255 / 0.92);
        --hairline: rgb(28 26 23 / 0.09);
        --hairline-strong: rgb(28 26 23 / 0.16);
        --wash: rgb(28 26 23 / 0.04);
        --wash-strong: rgb(28 26 23 / 0.07);
        --specular: rgb(255 255 255 / 0.95);
        --rim: rgb(255 255 255 / 0.38);
        --glow: rgb(255 255 255 / 0.5);
        --edge-shade: rgb(28 26 23 / 0.1);
        --add-wash: rgb(22 163 74 / 0.11);
        --del-wash: rgb(220 38 38 / 0.1);
        --warn-wash: rgb(217 119 6 / 0.14);
        --ember-wash: rgb(249 115 22 / 0.12);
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
        -moz-osx-font-smoothing: grayscale;
        text-rendering: optimizeLegibility;
      }

      @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
        :host {
          --panel-hi: rgb(253 251 247 / 0.86);
          --panel-lo: rgb(246 242 234 / 0.8);
        }
      }

      @supports (color: color-mix(in oklab, white, black)) {
        :host {
          --surface: color-mix(in oklab, white 72%, transparent);
          --surface-strong: color-mix(in oklab, white 92%, transparent);
          --hairline: color-mix(in oklab, var(--ink) 9%, transparent);
          --hairline-strong: color-mix(in oklab, var(--ink) 16%, transparent);
          --wash: color-mix(in oklab, var(--ink) 4%, transparent);
          --wash-strong: color-mix(in oklab, var(--ink) 7%, transparent);
          --specular: color-mix(in oklab, white 95%, transparent);
          --rim: color-mix(in oklab, white 38%, transparent);
          --glow: color-mix(in oklab, white 50%, transparent);
          --edge-shade: color-mix(in oklab, var(--ink) 10%, transparent);
          --add-wash: color-mix(in oklab, var(--add) 11%, transparent);
          --del-wash: color-mix(in oklab, var(--del) 10%, transparent);
          --warn-wash: color-mix(in oklab, var(--warn) 14%, transparent);
          --ember-wash: color-mix(in oklab, var(--ember) 12%, transparent);
          --cyan-ring: color-mix(in oklab, var(--cyan) 34%, transparent);
          --cyan-edge: color-mix(in oklab, var(--cyan) 72%, var(--ink));
        }
        @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
          :host {
            --panel-hi: color-mix(in oklab, color-mix(in oklab, var(--alabaster) 55%, white) 86%, transparent);
            --panel-lo: color-mix(in oklab, var(--alabaster) 80%, transparent);
          }
        }
      }

      @media (prefers-reduced-transparency: reduce) {
        :host {
          --panel-hi: #fdfbf7;
          --panel-lo: #f6f2ea;
          --surface: #ffffff;
          --surface-strong: #ffffff;
        }
      }

      * { box-sizing: border-box; }
      ::selection { background: var(--hairline-strong); }

      @keyframes enterUp {
        from { opacity: 0; transform: translateY(8px) scale(0.985); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      @keyframes emberBreathe {
        0%, 100% { box-shadow: 0 0 0 0 rgb(249 115 22 / 0.5); }
        50% { box-shadow: 0 0 0 6px rgb(249 115 22 / 0); }
      }
      @keyframes shimmerSweep {
        from { transform: translateX(-100%); }
        to { transform: translateX(100%); }
      }

      .fab:focus-visible,
      .head-tab:focus-visible,
      .icon-close:focus-visible,
      .btn:focus-visible,
      .chip:focus-visible,
      .send-btn:focus-visible {
        outline: 2px solid var(--ink);
        outline-offset: 2px;
      }

      /* ---------- Launcher ---------- */
      .fab {
        position: fixed;
        right: 22px;
        bottom: 22px;
        z-index: 99999;
        display: inline-flex;
        align-items: center;
        gap: 9px;
        height: 44px;
        padding: 0 15px 0 13px;
        border-radius: 999px;
        border: 0;
        background: linear-gradient(180deg, var(--panel-hi), var(--panel-lo));
        -webkit-backdrop-filter: blur(24px) saturate(150%);
        backdrop-filter: blur(24px) saturate(150%);
        box-shadow:
          inset 0 1px 0 var(--specular),
          0 0 0 1px var(--hairline),
          0 14px 32px -14px rgb(41 33 20 / 0.42);
        color: var(--ink);
        font: 600 13.5px/1 var(--font);
        letter-spacing: -0.01em;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
        transition: transform 320ms var(--spring), box-shadow 320ms var(--spring);
      }
      .fab:hover {
        transform: translateY(-1px);
        box-shadow:
          inset 0 1px 0 var(--specular),
          0 0 0 1px var(--hairline-strong),
          0 18px 36px -14px rgb(41 33 20 / 0.48);
      }
      .fab:active { transform: scale(0.96); transition-duration: 120ms; }
      .fab.hidden { display: none; }
      .fab kbd {
        font: 600 10.5px/1 var(--font);
        font-variant-numeric: tabular-nums;
        padding: 3px 5px;
        border-radius: 5px;
        background: var(--wash-strong);
        box-shadow: inset 0 -1px 0 var(--hairline);
        color: var(--ink-2);
      }
      .flame {
        display: inline-flex;
        border-radius: 50%;
        color: var(--ember);
      }
      .flame.busy { animation: emberBreathe 2.4s ease-in-out infinite; }

      /* ---------- Floating Movable / Resizable Window ---------- */
      .drawer {
        position: fixed;
        top: 12px;
        left: auto;
        right: 12px;
        width: 430px;
        height: calc(100vh - 24px);
        max-width: calc(100vw - 24px);
        max-height: calc(100vh - 24px);
        z-index: 100000;
        display: flex;
        flex-direction: column;
        isolation: isolate;
        border-radius: 22px;
        background:
          var(--grain) 0 0 / 160px 160px,
          radial-gradient(120% 150px at 50% 0%, var(--glow), transparent 72%),
          linear-gradient(180deg, var(--panel-hi), var(--panel-lo));
        -webkit-backdrop-filter: blur(28px) saturate(150%);
        backdrop-filter: blur(28px) saturate(150%);
        box-shadow:
          inset 0 0 0 1px var(--rim),
          0 0 0 1px var(--hairline),
          var(--ambient);
        overflow: hidden;
        visibility: visible;
        transform: scale(1) translateY(0);
        opacity: 1;
        transition:
          transform 360ms var(--spring),
          left 380ms var(--spring),
          top 380ms var(--spring),
          width 340ms var(--spring),
          height 340ms var(--spring),
          opacity 220ms ease,
          visibility 0s linear 0s;
      }
      .drawer.interacting {
        transition: none !important;
        user-select: none;
        -webkit-user-select: none;
      }
      .drawer::before {
        content: "";
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        height: 1px;
        z-index: 2;
        background: linear-gradient(90deg, transparent 0%, var(--specular) 18%, var(--specular) 82%, transparent 100%);
        pointer-events: none;
      }
      .drawer::after {
        content: "";
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 1px;
        z-index: 2;
        background: linear-gradient(90deg, transparent 0%, var(--edge-shade) 22%, var(--edge-shade) 78%, transparent 100%);
        pointer-events: none;
      }
      .drawer.closed {
        transform: scale(0.94) translateY(16px);
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        transition:
          transform 260ms var(--spring),
          opacity 180ms ease,
          visibility 0s linear 260ms;
      }

      /* 4 Corner Resize Handles */
      .resize-handle {
        position: absolute;
        width: 16px;
        height: 16px;
        z-index: 12;
        touch-action: none;
      }
      .resize-handle.nw { top: 0; left: 0; cursor: nwse-resize; }
      .resize-handle.ne { top: 0; right: 0; cursor: nesw-resize; }
      .resize-handle.sw { bottom: 0; left: 0; cursor: nesw-resize; }
      .resize-handle.se { bottom: 0; right: 0; cursor: nwse-resize; }
      .resize-handle.se::after {
        content: "";
        position: absolute;
        right: 5px;
        bottom: 5px;
        width: 7px;
        height: 7px;
        border-right: 1.5px solid var(--hairline-strong);
        border-bottom: 1.5px solid var(--hairline-strong);
        border-radius: 0 0 2px 0;
        pointer-events: none;
      }

      /* ---------- Header (Drag Handle) ---------- */
      .head {
        padding: 13px 12px 11px 16px;
        display: flex;
        align-items: center;
        gap: 8px;
        border-bottom: 1px solid var(--hairline);
        cursor: grab;
        user-select: none;
        -webkit-user-select: none;
        touch-action: none;
      }
      .head:active { cursor: grabbing; }
      .head button { cursor: pointer; }
      .head-title {
        font-size: 14.5px;
        font-weight: 650;
        letter-spacing: -0.02em;
        color: var(--ink);
      }
      .head-tabs {
        display: inline-flex;
        gap: 2px;
        margin-left: 8px;
        padding: 2px;
        border-radius: 10px;
        background: var(--wash);
        box-shadow: inset 0 0 0 1px var(--wash);
      }
      .head-tab {
        position: relative;
        height: 26px;
        padding: 0 10px 2px;
        border: 0;
        border-radius: 8px;
        background: transparent;
        color: var(--ink-3);
        font: 600 12px/1 var(--font);
        letter-spacing: -0.005em;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
        transition: color 180ms ease, background-color 180ms ease, box-shadow 180ms ease, transform 200ms var(--spring);
      }
      .head-tab::after {
        content: "";
        position: absolute;
        left: 50%;
        bottom: 3px;
        width: 14px;
        height: 2px;
        margin-left: -7px;
        border-radius: 999px;
        background: var(--cyan);
        opacity: 0;
        transform: scaleX(0.2);
        transition: transform 320ms var(--spring), opacity 160ms ease;
      }
      .head-tab:hover { color: var(--ink); }
      .head-tab:active { transform: scale(0.96); }
      .head-tab.active {
        color: var(--ink);
        background: var(--surface-strong);
        box-shadow: 0 0 0 1px var(--hairline), 0 1px 2px var(--wash-strong);
      }
      .head-tab.active::after { opacity: 1; transform: scaleX(1); }
      .spacer { flex: 1; }
      .icon-close {
        width: 30px;
        height: 30px;
        border: 0;
        border-radius: 10px;
        background: transparent;
        color: var(--ink-3);
        font: 400 16px/1 var(--font);
        cursor: pointer;
        display: inline-grid;
        place-items: center;
        -webkit-tap-highlight-color: transparent;
        transition: background-color 160ms ease, color 160ms ease, transform 200ms var(--spring);
      }
      .icon-close:hover { background: var(--wash-strong); color: var(--ink); }
      .icon-close:active { transform: scale(0.96); }

      /* ---------- Context strip ---------- */
      .ctx-strip {
        padding: 8px 16px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 11.5px;
        line-height: 1.4;
        font-variant-numeric: tabular-nums;
        color: var(--ink-2);
        background: var(--wash);
        border-bottom: 1px solid var(--hairline);
      }
      .ctx-pill {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        font-weight: 600;
        color: var(--ink);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .ctx-dot {
        flex: none;
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: var(--cyan);
        box-shadow: 0 0 0 3px rgb(0 206 255 / 0.18);
      }
      .ctx-dot.fenced {
        background: var(--del);
        box-shadow: 0 0 0 3px var(--del-wash);
      }
      .role-tag {
        flex: none;
        padding: 3px 7px;
        border-radius: 999px;
        box-shadow: inset 0 0 0 1px var(--hairline-strong);
        font-size: 10px;
        font-weight: 700;
        line-height: 1;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--ink-2);
      }

      /* ---------- Conversation ---------- */
      .body {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: 14px 16px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        scrollbar-width: thin;
        scrollbar-color: var(--hairline-strong) transparent;
        -webkit-mask-image: linear-gradient(180deg, transparent 0, #000 14px, #000 calc(100% - 14px), transparent 100%);
        mask-image: linear-gradient(180deg, transparent 0, #000 14px, #000 calc(100% - 14px), transparent 100%);
      }
      .body::-webkit-scrollbar { width: 8px; }
      .body::-webkit-scrollbar-thumb {
        border: 2px solid transparent;
        border-radius: 999px;
        background: var(--hairline-strong);
        background-clip: padding-box;
      }

      .fenced-banner {
        padding: 12px 14px;
        border-radius: 14px;
        background: var(--del-wash);
        border: 1px solid rgb(220 38 38 / 0.24);
        color: #7f1d1d;
        font-size: 12.5px;
        line-height: 1.5;
        animation: enterUp 420ms var(--spring) both;
      }
      .fenced-banner strong {
        display: block;
        margin-bottom: 3px;
        font-size: 13px;
        font-weight: 650;
        letter-spacing: -0.01em;
      }
      .setup-banner {
        padding: 12px 14px;
        border-radius: 14px;
        background: var(--warn-wash);
        border: 1px solid rgb(217 119 6 / 0.28);
        color: #78350f;
        font-size: 12px;
        line-height: 1.5;
        animation: enterUp 420ms var(--spring) both;
      }
      .setup-banner strong { display: block; margin-bottom: 3px; font-weight: 650; }

      .msg {
        padding: 11px 14px 12px;
        border-radius: 16px;
        font-size: 13px;
        line-height: 1.52;
        overflow-wrap: anywhere;
        animation: enterUp 420ms var(--spring) both;
      }
      .msg.user {
        white-space: pre-wrap;
      }
      /* Rich Markdown inside Hearth replies */
      .md-body { display: flex; flex-direction: column; gap: 7px; }
      .md-p { margin: 0; }
      .md-h { font-weight: 680; letter-spacing: -0.015em; color: var(--ink); margin: 4px 0 1px; }
      .md-h1 { font-size: 14.5px; }
      .md-h2 { font-size: 13.5px; }
      .md-h3 { font-size: 12.5px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--ink-2); }
      .md-hr { border: 0; height: 1px; background: var(--hairline); margin: 4px 0; }
      .md-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; }
      .md-list li { padding-left: 2px; }
      .md-body code {
        font-family: var(--mono);
        font-size: 11.5px;
        padding: 1px 5px;
        border-radius: 5px;
        background: var(--wash-strong);
        border: 1px solid var(--hairline);
        color: var(--ink);
      }
      .md-pre {
        margin: 0;
        padding: 9px 11px;
        border-radius: 10px;
        background: var(--wash-strong);
        border: 1px solid var(--hairline);
        overflow-x: auto;
        font-family: var(--mono);
        font-size: 11px;
        line-height: 1.5;
      }
      .md-pre code { padding: 0; border: 0; background: transparent; font-size: inherit; }
      .md-link {
        color: var(--cyan-edge);
        font-weight: 600;
        text-decoration: underline;
        text-underline-offset: 2px;
      }
      .md-link:hover { color: var(--ink); }
      .md-table-wrap {
        width: 100%;
        overflow-x: auto;
        border-radius: 10px;
        border: 1px solid var(--hairline-strong);
        background: var(--surface-strong);
      }
      .md-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 11.5px;
        line-height: 1.4;
        font-variant-numeric: tabular-nums;
      }
      .md-table th,
      .md-table td {
        padding: 6px 8px;
        text-align: left;
        border-bottom: 1px solid var(--hairline);
        vertical-align: top;
      }
      .md-table th {
        font-size: 10px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--ink-3);
        background: var(--wash);
        white-space: nowrap;
      }
      .md-table tr:last-child td { border-bottom: 0; }
      .motion-pill {
        height: 24px;
        padding: 0 8px;
        border-radius: 999px;
        border: 1px solid var(--hairline-strong);
        background: var(--surface);
        color: var(--ink-2);
        font: 650 10px/1 var(--font);
        letter-spacing: 0.04em;
        text-transform: uppercase;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        transition: background-color 160ms ease, color 160ms ease, border-color 160ms ease;
      }
      .motion-pill:hover { color: var(--ink); border-color: var(--ink-3); background: var(--surface-strong); }
      .motion-pill.fast { border-color: var(--cyan-edge); color: #06141a; background: rgb(0 206 255 / 0.16); }
      .msg.hearth {
        background: var(--surface);
        border: 1px solid var(--hairline);
        border-radius: 16px 16px 16px 5px;
        box-shadow: inset 0 1px 0 var(--specular);
        color: var(--ink);
      }
      .msg.hearth.fenced {
        background: var(--del-wash);
        border-color: rgb(220 38 38 / 0.3);
        box-shadow: none;
        color: #7f1d1d;
      }
      .msg.user {
        align-self: flex-end;
        max-width: 88%;
        background: var(--ink);
        color: var(--alabaster);
        border-radius: 16px 16px 5px 16px;
        box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.1);
      }
      .msg-badge {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        margin-bottom: 6px;
        font-size: 10px;
        font-weight: 700;
        line-height: 1;
        text-transform: uppercase;
        letter-spacing: 0.07em;
        color: var(--ink-3);
      }
      .sec-banner {
        margin-top: 8px;
        padding: 6px 9px;
        border-left: 2px solid var(--warn);
        border-radius: 0 7px 7px 0;
        background: var(--warn-wash);
        color: #8a4b0f;
        font-size: 11px;
        font-weight: 600;
        line-height: 1.4;
      }

      .thinking-bar {
        position: relative;
        display: flex;
        align-items: center;
        gap: 9px;
        min-height: 32px;
        padding: 8px 12px;
        border-radius: 12px;
        background: var(--wash);
        box-shadow: inset 0 0 0 1px var(--wash);
        color: var(--ink-2);
        font-size: 12px;
        font-weight: 500;
        line-height: 1.3;
        overflow: hidden;
        animation: enterUp 420ms var(--spring) both;
      }
      .thinking-bar::before {
        content: "";
        flex: none;
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: var(--ember);
        animation: emberBreathe 2.4s ease-in-out infinite;
      }
      .thinking-bar::after {
        content: "";
        position: absolute;
        inset: 0;
        background: linear-gradient(100deg, transparent 32%, var(--glow) 50%, transparent 68%);
        transform: translateX(-100%);
        animation: shimmerSweep 2.2s var(--spring) infinite;
        pointer-events: none;
      }

      .cobrowse-log {
        position: relative;
        margin-top: 8px;
        padding: 10px 12px 10px 15px;
        border-radius: 12px;
        background: var(--surface);
        border: 1px solid var(--hairline);
        color: var(--ink-2);
        font-family: var(--mono);
        font-size: 11px;
        line-height: 1.55;
        font-variant-numeric: tabular-nums;
        overflow-wrap: anywhere;
        animation: enterUp 420ms var(--spring) both;
      }
      .cobrowse-log::before {
        content: "";
        position: absolute;
        left: 0;
        top: 10px;
        bottom: 10px;
        width: 2px;
        border-radius: 999px;
        background: linear-gradient(180deg, var(--hairline-strong), var(--ember));
      }
      .cobrowse-log > div + div {
        margin-top: 5px;
        padding-top: 5px;
        border-top: 1px dashed var(--hairline-strong);
      }
      .cobrowse-log > div:last-child { color: var(--ink); }

      /* ---------- Approval cards ---------- */
      .approval-card {
        position: relative;
        margin-top: 10px;
        padding: 12px 12px 12px 15px;
        border-radius: 14px;
        border: 1px solid var(--hairline);
        background: var(--surface);
        box-shadow: inset 0 1px 0 var(--specular);
        display: flex;
        flex-direction: column;
        gap: 8px;
        transition: background-color 240ms ease, border-color 240ms ease;
      }
      .approval-card::before {
        content: "";
        position: absolute;
        left: 0;
        top: 12px;
        bottom: 12px;
        width: 2px;
        border-radius: 999px;
        background: var(--ember);
      }
      .approval-card.applied {
        border-color: rgb(22 163 74 / 0.28);
        background: var(--add-wash);
        box-shadow: none;
      }
      .approval-card.applied::before { background: var(--add); }
      .approval-title {
        font-size: 12.5px;
        font-weight: 650;
        letter-spacing: -0.01em;
        color: var(--ink);
      }
      .approval-sub {
        font-size: 11.5px;
        line-height: 1.45;
        color: var(--ink-2);
      }
      .diff-box {
        display: grid;
        gap: 2px;
        font-family: var(--mono);
        font-size: 11px;
        line-height: 1.55;
        font-variant-numeric: tabular-nums;
      }
      .diff-before,
      .diff-after {
        position: relative;
        padding: 5px 9px 5px 24px;
        border-left: 2px solid transparent;
        border-radius: 0 6px 6px 0;
        white-space: pre-wrap;
        word-break: break-word;
      }
      .diff-before::before,
      .diff-after::before {
        position: absolute;
        left: 8px;
        top: 5px;
        font-weight: 700;
        user-select: none;
      }
      .diff-before {
        background: var(--del-wash);
        border-left-color: var(--del);
        color: var(--ink-2);
      }
      .diff-before::before { content: "-"; color: var(--del); }
      .diff-after {
        background: var(--add-wash);
        border-left-color: var(--add);
        color: var(--ink);
      }
      .diff-after::before { content: "+"; color: var(--add); }
      .card-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 2px;
        flex-wrap: wrap;
      }

      /* ---------- Buttons ---------- */
      .btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 28px;
        padding: 0 12px;
        border-radius: 999px;
        border: 1px solid var(--hairline-strong);
        background: var(--surface-strong);
        color: var(--ink);
        font: 700 10.5px/1 var(--font);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        white-space: nowrap;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
        transition: transform 240ms var(--spring), background-color 160ms ease, border-color 160ms ease, filter 160ms ease;
      }
      .btn:hover { border-color: var(--ink-3); }
      .btn:active { transform: scale(0.96); transition-duration: 100ms; }
      .btn:disabled { opacity: 0.45; cursor: default; }
      .btn.primary {
        background: var(--cyan);
        border-color: var(--cyan-edge);
        box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.45);
        color: #06141a;
      }
      .btn.primary:hover { border-color: var(--cyan-edge); filter: brightness(1.05); }
      .btn.ghost {
        background: transparent;
        border-color: transparent;
        color: var(--ink-3);
      }
      .btn.ghost:hover { background: var(--wash-strong); border-color: transparent; color: var(--ink); }

      /* ---------- Dock ---------- */
      .dock {
        padding: 6px 16px 14px;
        display: flex;
        flex-direction: column;
        gap: 9px;
      }
      .dock-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .tier-picker {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding: 2px;
        border-radius: 999px;
        background: var(--wash);
        box-shadow: inset 0 0 0 1px var(--hairline);
      }
      .tier-btn {
        height: 22px;
        min-width: 26px;
        padding: 0 7px;
        border: 0;
        border-radius: 999px;
        background: transparent;
        color: var(--ink-3);
        font: 700 10.5px/1 var(--font);
        letter-spacing: 0.02em;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
        transition: background-color 160ms ease, color 160ms ease, box-shadow 160ms ease;
      }
      .tier-btn:hover { color: var(--ink); }
      .tier-btn.active {
        background: var(--surface-strong);
        color: var(--ink);
        box-shadow: 0 0 0 1px var(--hairline-strong), 0 1px 2px var(--wash-strong);
      }
      .chips-label {
        font-size: 10px;
        font-weight: 700;
        line-height: 1;
        text-transform: uppercase;
        letter-spacing: 0.07em;
        color: var(--ink-3);
      }
      .chips {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .chip {
        padding: 6px 11px;
        border-radius: 999px;
        border: 1px solid var(--hairline-strong);
        background: var(--surface);
        color: var(--ink);
        font: 550 11.5px/1.2 var(--font);
        font-variant-numeric: tabular-nums;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
        transition: transform 240ms var(--spring), border-color 160ms ease, background-color 160ms ease;
      }
      .chip:hover {
        transform: translateY(-1px);
        border-color: var(--ink-3);
        background: var(--surface-strong);
      }
      .chip:active { transform: scale(0.96); transition-duration: 100ms; }

      .composer-box {
        display: flex;
        align-items: flex-end;
        gap: 8px;
        padding: 6px 6px 6px 14px;
        border-radius: 20px;
        border: 1px solid var(--hairline-strong);
        background: var(--surface-strong);
        box-shadow: inset 0 1px 0 var(--specular);
        transition: border-color 180ms ease, box-shadow 240ms var(--spring);
      }
      .composer-box:focus-within {
        border-color: var(--ink);
        box-shadow: inset 0 1px 0 var(--specular), 0 0 0 3px var(--cyan-ring);
      }
      .composer-box textarea {
        flex: 1;
        min-width: 0;
        border: 0;
        outline: none;
        resize: none;
        background: transparent;
        font: 400 13px/1.45 var(--font);
        color: var(--ink);
        caret-color: var(--ink);
        padding: 6px 0;
        min-height: 24px;
        max-height: 110px;
      }
      .composer-box textarea::placeholder { color: var(--ink-3); opacity: 1; }
      .send-btn {
        width: 32px;
        height: 32px;
        flex: none;
        border-radius: 999px;
        border: 1px solid var(--cyan-edge);
        background: var(--cyan);
        box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.45);
        color: #06141a;
        display: inline-grid;
        place-items: center;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
        transition: transform 240ms var(--spring), background-color 160ms ease, border-color 160ms ease, color 160ms ease;
      }
      .send-btn:disabled {
        background: var(--wash-strong);
        border-color: var(--hairline);
        box-shadow: none;
        color: var(--ink-3);
        cursor: default;
      }
      .send-btn:not(:disabled):hover { transform: scale(1.05); }
      .send-btn:not(:disabled):active { transform: scale(0.96); transition-duration: 100ms; }

      /* ---------- Inspector tab ---------- */
      .insp-section {
        background: var(--surface);
        border: 1px solid var(--hairline);
        border-radius: 14px;
        box-shadow: inset 0 1px 0 var(--specular);
        padding: 11px 12px;
        animation: enterUp 420ms var(--spring) both;
      }
      .insp-title {
        margin-bottom: 8px;
        font-size: 10px;
        font-weight: 700;
        line-height: 1;
        text-transform: uppercase;
        letter-spacing: 0.07em;
        color: var(--ink-3);
      }
      .cfg-field {
        width: 100%;
        padding: 7px 10px;
        border-radius: 10px;
        border: 1px solid var(--hairline-strong);
        background: var(--surface-strong);
        color: var(--ink);
        font: 400 12px/1.3 var(--mono);
        margin-bottom: 8px;
        outline: none;
      }
      .cfg-field:focus { border-color: var(--ink); box-shadow: 0 0 0 2px var(--cyan-ring); }
      .tool-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 5px 0;
        font-size: 12px;
        line-height: 1.4;
        font-variant-numeric: tabular-nums;
        border-bottom: 1px solid var(--hairline);
      }
      .tool-row:last-child { border-bottom: 0; padding-bottom: 0; }
      .tag {
        flex: none;
        padding: 3px 7px;
        border-radius: 999px;
        font-size: 9.5px;
        font-weight: 700;
        line-height: 1;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        font-variant-numeric: tabular-nums;
      }
      .tag.ok { background: var(--add-wash); color: #166534; }
      .tag.no { background: var(--del-wash); color: #991b1b; }
      .tag.warn { background: var(--warn-wash); color: #8a4b0f; }
      .audit-row {
        padding: 6px 0;
        border-bottom: 1px solid var(--hairline);
        font-size: 11.5px;
        line-height: 1.45;
        font-variant-numeric: tabular-nums;
        color: var(--ink-2);
      }
      .audit-row:first-of-type { padding-top: 0; }
      .audit-row:last-child { border-bottom: 0; padding-bottom: 0; }
      .cache-line {
        margin-top: 3px;
        font-family: var(--mono);
        font-size: 10.5px;
        line-height: 1.5;
        color: var(--ink-3);
      }

      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after {
          animation: none !important;
          transition-duration: 120ms !important;
        }
        .drawer.closed { transform: none; }
      }
    </style>

    <button class="fab ${state.open ? "hidden" : ""}" id="hearth-fab" aria-label="Open Hearth">
      <span class="flame" id="fab-flame">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>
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
        <span class="flame" id="head-flame">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>
        </span>
        <span class="head-title">Hearth</span>
        <div class="head-tabs">
          <button class="head-tab active" data-tab="chat">Assistant</button>
          <button class="head-tab" data-tab="inspector">Under the Hood</button>
        </div>
        <span class="spacer"></span>
        <button class="motion-pill" id="btn-motion-mode" title="Toggle guided cursor & animations vs instant fast mode">Guided</button>
        <button class="icon-close" id="btn-close" title="Minimize to pill (⌘K) — session keeps running" aria-label="Minimize Hearth">&minus;</button>
      </header>
      <div class="ctx-strip">
        <span class="ctx-pill"><span class="ctx-dot" id="ctx-dot"></span><span id="ctx-label">CONNECT</span></span>
        <span class="role-tag" id="ctx-role">Rock Session</span>
      </div>
      <div class="body" id="hearth-body"></div>
      <div class="dock" id="hearth-dock">
        <div class="dock-row">
          <div class="chips-label">Context-Aware Actions</div>
          <div class="tier-picker" id="hearth-tiers" role="radiogroup" aria-label="Reasoning level"></div>
        </div>
        <div class="chips" id="hearth-chips"></div>
        <div class="composer-box">
          <textarea id="hearth-input" rows="1" placeholder="Ask Hearth about this Rock page…"></textarea>
          <button class="send-btn" id="hearth-send" disabled aria-label="Send">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 7-7 7 7"/><path d="M12 19V5"/></svg>
          </button>
        </div>
      </div>
    </aside>
  `;

  const fab = shadow.getElementById("hearth-fab");
  const drawer = shadow.getElementById("hearth-drawer");
  const headEl = shadow.getElementById("hearth-head");
  const bodyEl = shadow.getElementById("hearth-body");
  const dockEl = shadow.getElementById("hearth-dock");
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

  // Drag header to move Hearth freely
  headEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button, input, a")) return;
    e.preventDefault();
    savedRectBeforeDodge = null;
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...winRect };
    drawer.classList.add("interacting");

    const onMove = (ev) => {
      applyWindowRect({
        ...orig,
        left: orig.left + (ev.clientX - startX),
        top: orig.top + (ev.clientY - startY),
      }, false);
    };
    const onUp = () => {
      drawer.classList.remove("interacting");
      saveStoredRect(winRect);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });

  // Drag any of the 4 corners (nw, ne, sw, se) to resize Hearth freely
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
      const minW = 320;
      const minH = 360;
      drawer.classList.add("interacting");

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        let { left, top, width, height } = orig;

        if (dir.includes("e")) {
          width = Math.max(minW, orig.width + dx);
        }
        if (dir.includes("s")) {
          height = Math.max(minH, orig.height + dy);
        }
        if (dir.includes("w")) {
          const nextW = Math.max(minW, orig.width - dx);
          left = orig.left + (orig.width - nextW);
          width = nextW;
        }
        if (dir.includes("n")) {
          const nextH = Math.max(minH, orig.height - dy);
          top = orig.top + (orig.height - nextH);
          height = nextH;
        }
        applyWindowRect({ left, top, width, height }, false);
      };
      const onUp = () => {
        drawer.classList.remove("interacting");
        saveStoredRect(winRect);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
  });

  window.addEventListener("resize", () => applyWindowRect(winRect, false));

  function hearthHeaders() {
    return {
      "Content-Type": "application/json",
      "X-Hearth-Request": "1",
    };
  }

  function setOpen(val) {
    state.open = val;
    saveStoredOpen(val);
    drawer.classList.toggle("closed", !val);
    fab.classList.toggle("hidden", val);
    if (val) {
      void fetchStatus();
      setTimeout(() => inputEl.focus(), 180);
    }
  }

  async function fetchStatus() {
    try {
      const res = await fetch(`${API_BASE}/Status`, {
        method: "GET",
        credentials: "include",
        headers: { "X-Hearth-Request": "1" },
      });
      if (res.status === 401 || res.status === 403) {
        host.style.display = "none";
        return false;
      }
      if (!res.ok) {
        state.statusError = `Hearth API returned HTTP ${res.status}. Sign in to CONNECT and verify HearthController is deployed.`;
        render();
        return false;
      }
      const data = await res.json();
      if (!data.enabled) {
        host.style.display = "none";
        return false;
      }
      host.style.display = "";
      state.statusError = null;
      state.configured = !!data.configured;
      if (data.defaultTier) state.defaultTier = data.defaultTier;
      if (Array.isArray(data.tiers) && data.tiers.length) state.tiers = data.tiers;
      state.flags = data.flags || null;
      state.staff = data.staff || null;
      state.usage = data.usage || null;
      state.tools = data.tools || [];
      state.audit = data.audit || [];
      render();
      return true;
    } catch (err) {
      host.style.display = "none";
      return false;
    }
  }

  function isGuidedMotion() {
    return window.__HEARTH_DRIVER__?.isGuidedMotionEnabled ? window.__HEARTH_DRIVER__.isGuidedMotionEnabled() : true;
  }

  function syncMotionUi() {
    const btn = shadow.getElementById("btn-motion-mode");
    if (!btn) return;
    const guided = isGuidedMotion();
    btn.textContent = guided ? "Guided" : "Fast";
    btn.classList.toggle("fast", !guided);
    btn.title = guided
      ? "Guided Cursor ON: Hearth moves its cursor, clicks fields, and highlights controls. Click for Instant Fast Mode."
      : "Fast Mode ON: skips cursor & typing animations for instant actions. Click for Guided Cursor Mode.";
  }

  function render() {
    state.ctx = getLiveContext();
    const fenced = isFencedRoute(state.ctx.route);
    shadow.getElementById("ctx-label").textContent = screenLabel(state.ctx);
    shadow.getElementById("ctx-dot").classList.toggle("fenced", fenced);
    shadow.getElementById("ctx-role").textContent = state.staff?.roleLabel || "Rock Session";
    shadow.getElementById("head-flame").classList.toggle("busy", state.busy);
    shadow.getElementById("fab-flame").classList.toggle("busy", state.busy);
    syncMotionUi();

    shadow.querySelectorAll(".head-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === state.tab));

    if (state.tab === "inspector") {
      dockEl.style.display = "none";
      const u = state.usage;
      const usageHtml = u
        ? `
          <div class="insp-section">
            <div class="insp-title">Usage Telemetry (Level ${esc(state.tier)})</div>
            <div class="tool-row"><span>Today's Turns (${esc(u.dayUtc)})</span><strong>${esc(u.turns)}</strong></div>
            <div class="tool-row"><span>Tokens (In / Out / Cached)</span><strong>${esc(u.inputTokens)} / ${esc(u.outputTokens)} / ${esc(u.cacheReadTokens)}</strong></div>
            <div class="tool-row"><span>Estimated Spend / Daily Cap</span><strong>$${Number(u.estimatedUsd || 0).toFixed(4)} / $${Number(u.dailyCapUsd || 5).toFixed(2)}</strong></div>
            <div class="card-actions" style="margin-top:8px">
              <button class="btn ghost" id="btn-clear-chat">Reset Chat Session</button>
            </div>
          </div>
        `
        : "";

      const adminFlagsHtml =
        state.staff?.isAdmin && state.flags
          ? `
          <div class="insp-section">
            <div class="insp-title">Feature Flags (Per-Environment SystemSettings)</div>
            ${[
              { key: "enabled", label: "Master Enabled (Kill Switch)", val: !!state.flags.enabled },
              { key: "coBrowse", label: "Live DOM Co-Browsing & Form Fill", val: !!state.flags.coBrowse },
              { key: "writeApprovals", label: "Approval-Gated Server Writes", val: !!state.flags.writeApprovals },
              { key: "allowAdmins", label: "Auto-Enable Rock Admins", val: !!state.flags.allowAdmins },
            ]
              .map(
                (fl) => `
                <div class="tool-row">
                  <span>${esc(fl.label)}</span>
                  <button class="btn ${fl.val ? "primary" : ""}" data-flag-key="${fl.key}" data-flag-next="${fl.val ? "0" : "1"}">${fl.val ? "ON" : "OFF"}</button>
                </div>`
              )
              .join("")}
          </div>
        `
          : "";

      const adminConfigHtml = state.staff?.isAdmin
        ? `
          ${adminFlagsHtml}
          <div class="insp-section">
            <div class="insp-title">Admin Setup · API Key &amp; Default Level</div>
            <div style="font-size:11.5px;color:var(--ink-2);margin-bottom:8px">
              Status: <span class="tag ${state.configured ? "ok" : "warn"}">${state.configured ? "Encrypted Key Configured" : "Not Configured Yet"}</span>
            </div>
            <input class="cfg-field" id="cfg-apikey" type="password" placeholder="sk-ant-api03-… (stored encrypted in Rock SystemSettings)" autocomplete="off" />
            <select class="cfg-field" id="cfg-default-tier" aria-label="Default reasoning level">
              ${state.tiers.map((t) => `<option value="${esc(t.id)}" ${t.id === state.defaultTier ? "selected" : ""}>Default Level ${esc(t.label)} (${esc(t.description)})</option>`).join("")}
            </select>
            <div class="card-actions">
              <button class="btn primary" id="btn-save-cfg">Save Settings</button>
            </div>
            ${state.configNotice ? `<div class="cache-line" style="margin-top:6px;color:var(--ink)">${esc(state.configNotice)}</div>` : ""}
          </div>
        `
        : "";

      const guided = isGuidedMotion();
      const prefsHtml = `
        <div class="insp-section">
          <div class="insp-title">Co-Browse Preferences</div>
          <div class="tool-row">
            <span><strong>Guided Cursor &amp; Animations</strong><br/><span style="font-size:11px;color:var(--ink-3)">${guided ? "Shows Hearth's cursor gliding, clicking inputs, and dodging the drawer." : "Fast Mode: skips cursor movement and typing animations for instant execution."}</span></span>
            <button class="btn ${guided ? "primary" : ""}" id="btn-insp-motion">${guided ? "Guided" : "Fast"}</button>
          </div>
          <div class="card-actions" style="margin-top:8px">
            <button class="btn ghost" id="btn-clear-chat">Reset Chat Session</button>
          </div>
        </div>
      `;

      bodyEl.innerHTML = `
        ${prefsHtml}
        ${usageHtml}
        ${adminConfigHtml}
        <div class="insp-section">
          <div class="insp-title">Dynamic C(agent) &lt;= C(user) Tool Manifest</div>
          ${state.tools.length
            ? state.tools
                .map(
                  (t) => `
                  <div class="tool-row">
                    <span><strong>${esc(t.label)}</strong> <span style="color:var(--ink-3)">(${esc(t.name)})</span></span>
                    <span class="tag ${t.allowed ? "ok" : "no"}">${t.allowed ? "Allowed" : "Hidden"}</span>
                  </div>`
                )
                .join("")
            : `<div class="audit-row">Sign in to inspect authorized tools.</div>`}
        </div>
        <div class="insp-section">
          <div class="insp-title">Live HearthController Audit &amp; RockCache Log</div>
          ${state.audit.length
            ? state.audit
                .slice(0, 14)
                .map(
                  (a) => `
                  <div class="audit-row">
                    <div><span class="tag ${a.decision === "BLOCKED" || a.decision === "DENIED" || a.decision === "ERROR" ? "no" : a.decision === "APPROVAL_REQUIRED" ? "warn" : "ok"}">${esc(a.decision)}</span> <strong>${esc(a.tool_name)}</strong> · ${esc(a.actor_name)}</div>
                    <div style="color:var(--ink-2);margin-top:2px">${esc(a.detail)}</div>
                    ${a.cache_event ? `<div class="cache-line">Cache: ${esc(a.cache_event)}</div>` : ""}
                  </div>`
                )
                .join("")
            : `<div class="audit-row">No Hearth actions logged yet in this IIS AppDomain.</div>`}
        </div>
      `;

      bodyEl.querySelectorAll("[data-flag-key]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const key = btn.dataset.flagKey;
          const nextVal = btn.dataset.flagNext === "1";
          btn.disabled = true;
          try {
            const res = await fetch(`${API_BASE}/Configure`, {
              method: "POST",
              credentials: "include",
              headers: hearthHeaders(),
              body: JSON.stringify({ [key]: nextVal }),
            });
            const data = await res.json();
            if (res.ok && data.flags) {
              state.flags = data.flags;
            }
          } catch {}
          await fetchStatus();
        });
      });

      const saveBtn = shadow.getElementById("btn-save-cfg");
      if (saveBtn) {
        saveBtn.addEventListener("click", async () => {
          const apiKey = shadow.getElementById("cfg-apikey")?.value?.trim() || "";
          const defaultTier = shadow.getElementById("cfg-default-tier")?.value?.trim() || "";
          saveBtn.disabled = true;
          state.configNotice = "Saving encrypted setting…";
          render();
          try {
            const res = await fetch(`${API_BASE}/Configure`, {
              method: "POST",
              credentials: "include",
              headers: hearthHeaders(),
              body: JSON.stringify({ apiKey: apiKey || null, defaultTier: defaultTier || null }),
            });
            const data = await res.json();
            if (res.ok && data.ok) {
              state.configured = !!data.configured;
              state.defaultTier = data.defaultTier || state.defaultTier;
              state.configNotice = "Saved in Rock SystemSettings.";
            } else {
              state.configNotice = `Error: ${data.error || data.Message || res.status}`;
            }
          } catch (err) {
            state.configNotice = `Failed: ${err}`;
          }
          await fetchStatus();
        });
      }

      const inspMotionBtn = shadow.getElementById("btn-insp-motion");
      if (inspMotionBtn) {
        inspMotionBtn.addEventListener("click", () => {
          window.__HEARTH_DRIVER__?.setGuidedMotionEnabled(!isGuidedMotion());
          render();
        });
      }

      const clearBtn = shadow.getElementById("btn-clear-chat");
      if (clearBtn) {
        clearBtn.addEventListener("click", () => {
          state.messages = defaultWelcome();
          saveStoredMessages(state.messages);
          state.tab = "chat";
          render();
        });
      }
      return;
    }

    dockEl.style.display = fenced ? "none" : "flex";
    const msgsHtml = [];

    if (state.statusError) {
      msgsHtml.push(`<div class="fenced-banner"><strong>Hearth Connection Notice</strong>${esc(state.statusError)}</div>`);
    } else if (!state.configured) {
      msgsHtml.push(`
        <div class="setup-banner">
          <strong>Claude API Key Setup Needed</strong>
          ${state.staff?.isAdmin
            ? `Open <b>Under the Hood</b> above to paste Passion's Anthropic API key once (stored encrypted in Rock SystemSettings).`
            : `Ask a Rock Admin to paste Passion's Anthropic API key inside Under the Hood -> Admin Setup.`}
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
        extra += `<div class="card-actions" style="margin-top:8px"><button class="btn" data-copy-idx="${idx}">Copy to Clipboard</button></div>`;
      }
      if (m.approval) {
        const ap = m.approval;
        extra += `
          <div class="approval-card ${ap.applied ? "applied" : ""}">
            <div class="approval-title">${esc(ap.title)}</div>
            <div class="approval-sub">${esc(ap.summary)}</div>
            ${ap.beforeText || ap.afterText
              ? `
                <div class="diff-box">
                  ${ap.beforeText ? `<div class="diff-before">${esc(ap.beforeText)}</div>` : ""}
                  ${ap.afterText ? `<div class="diff-after">${esc(ap.afterText)}</div>` : ""}
                </div>`
              : ""}
            <div class="card-actions">
              ${ap.applied
                ? `<span class="tag ok">Applied &amp; Logged to Rock History</span>`
                : `<button class="btn primary" data-approve="${esc(ap.token)}" data-msg-idx="${idx}">Approve &amp; Apply</button>
                   <button class="btn ghost" data-dismiss-idx="${idx}">Cancel</button>`}
            </div>
          </div>
        `;
      }
      if (m.cobrowseLog && m.cobrowseLog.length) {
        extra += `
          <div class="cobrowse-log">
            ${m.cobrowseLog.map((line) => `<div>• ${esc(line)}</div>`).join("")}
          </div>
        `;
      }
      msgsHtml.push(`
        <div class="msg hearth ${m.fenced ? "fenced" : ""}">
          <div class="msg-badge">Hearth${m.tier ? ` · ${esc(m.tier)}` : ""}</div>
          <div class="md-body">${renderMarkdown(m.text)}</div>
          ${extra}
        </div>
      `);
    });

    if (state.busy) {
      msgsHtml.push(`<div class="thinking-bar" aria-label="Hearth is working">Working with Claude &amp; live Rock context…</div>`);
    }

    bodyEl.innerHTML = msgsHtml.join("");
    bodyEl.scrollTop = bodyEl.scrollHeight;

    bodyEl.querySelectorAll("[data-copy-idx]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const m = state.messages[Number(btn.dataset.copyIdx)];
        try {
          await navigator.clipboard.writeText(m.copyText);
        } catch {}
        btn.textContent = "Copied!";
        setTimeout(() => (btn.textContent = "Copy to Clipboard"), 1500);
      });
    });

    bodyEl.querySelectorAll("[data-approve]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const token = btn.dataset.approve;
        const idx = Number(btn.dataset.msgIdx);
        btn.disabled = true;
        btn.textContent = "Applying…";
        try {
          const res = await fetch(`${API_BASE}/Approve`, {
            method: "POST",
            credentials: "include",
            headers: hearthHeaders(),
            body: JSON.stringify({ token }),
          });
          const data = await res.json();
          if (data.tools) state.tools = data.tools;
          if (data.audit) state.audit = data.audit;
          if (res.ok && data.ok) {
            state.messages[idx].approval.applied = true;
            state.messages.push({
              role: "hearth",
              text: `${data.message}${data.cacheEvent ? `\nCache event: ${data.cacheEvent}` : ""}`,
            });
          } else {
            state.messages.push({
              role: "hearth",
              text: `Approval rejected: ${data.error || data.Message || res.status}`,
              fenced: true,
            });
          }
        } catch (err) {
          state.messages.push({ role: "hearth", text: `Approval error: ${err}`, fenced: true });
        }
        saveStoredMessages(state.messages);
        render();
      });
    });

    bodyEl.querySelectorAll("[data-dismiss-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.dismissIdx);
        state.messages[idx].approval = null;
        state.messages.push({ role: "hearth", text: "Canceled — zero changes written to Rock." });
        saveStoredMessages(state.messages);
        render();
      });
    });

    const tiersEl = shadow.getElementById("hearth-tiers");
    if (tiersEl) {
      tiersEl.innerHTML = state.tiers
        .map(
          (t) =>
            `<button class="tier-btn ${t.id === state.tier ? "active" : ""}" data-tier-id="${esc(t.id)}" role="radio" aria-checked="${t.id === state.tier}" title="Level ${esc(t.label)} — ${esc(t.description)}">${esc(t.label)}</button>`
        )
        .join("");
      tiersEl.querySelectorAll("[data-tier-id]").forEach((b) => {
        b.addEventListener("click", () => {
          state.tier = b.dataset.tierId;
          saveStoredTier(state.tier);
          render();
        });
      });
    }

    const chips = chipsForContext(state.ctx);
    chipsEl.innerHTML = chips.map((c, i) => `<button class="chip" data-chip-idx="${i}">${esc(c.label)}</button>`).join("");
    chipsEl.querySelectorAll(".chip").forEach((b) => {
      b.addEventListener("click", () => {
        const c = chips[Number(b.dataset.chipIdx)];
        void sendPrompt(c.prompt);
      });
    });
  }

  async function sendPrompt(text) {
    const clean = String(text || "").trim();
    if (!clean || state.busy) return;
    state.tab = "chat";
    state.messages.push({ role: "user", text: clean });
    saveStoredMessages(state.messages);
    inputEl.value = "";
    sendBtn.disabled = true;
    state.busy = true;
    render();

    try {
      const domSnapshot = window.__HEARTH_DRIVER__ ? window.__HEARTH_DRIVER__.inspectPage() : null;
      const ctx = getLiveContext();
      const historyPayload = state.messages
        .slice(0, -1)
        .slice(-8)
        .map((m) => ({ role: m.role === "user" ? "user" : "assistant", text: m.text }));

      const res = await fetch(`${API_BASE}/Chat`, {
        method: "POST",
        credentials: "include",
        headers: hearthHeaders(),
        body: JSON.stringify({
          prompt: clean,
          tier: state.tier,
          history: historyPayload,
          context: {
            route: ctx.route,
            pageId: ctx.pageId,
            personId: ctx.personId,
            connectionRequestId: ctx.connectionRequestId,
            workflowId: ctx.workflowId,
            dom: domSnapshot,
          },
        }),
      });

      const data = await res.json();
      if (data.usage) state.usage = data.usage;
      if (data.tools) state.tools = data.tools;
      if (data.audit) state.audit = data.audit;
      if (data.needsConfiguration) state.configured = false;

      const plannedLabels = (data.domPlan?.steps || []).map((s) => {
        if (s.type === "navigate") return `Opening ${s.route}…`;
        if (s.type === "back") return "Going back…";
        if (s.type === "click") return `Clicking "${s.target}"…`;
        if (s.type === "fill") return `Filling "${s.target}"…`;
        if (s.type === "stop_before_submit") return `Stopping before "${s.target}" for review`;
        return s.type;
      });
      const msgObj = {
        role: "hearth",
        tier: data.tier || state.tier,
        text: data.reply || data.error || data.Message || "Done.",
        fenced: !!data.fenced || !res.ok,
        securityBanner: data.securityBanner || null,
        copyText: data.copyText || null,
        approval: data.approval || null,
        cobrowseLog: plannedLabels.length ? plannedLabels : [],
      };
      state.messages.push(msgObj);
      saveStoredMessages(state.messages);
      render();

      if (data.domPlan && window.__HEARTH_DRIVER__) {
        const exec = await window.__HEARTH_DRIVER__.runPlan(data.domPlan);
        msgObj.cobrowseLog = exec.log || [];
        saveStoredMessages(state.messages);
      }
    } catch (err) {
      state.messages.push({ role: "hearth", text: `Error talking to HearthController: ${err}`, fenced: true });
      saveStoredMessages(state.messages);
    } finally {
      state.busy = false;
      render();
    }
  }

  fab.addEventListener("click", () => setOpen(true));
  shadow.getElementById("btn-close").addEventListener("click", () => setOpen(false));
  shadow.getElementById("btn-motion-mode").addEventListener("click", () => {
    window.__HEARTH_DRIVER__?.setGuidedMotionEnabled(!isGuidedMotion());
    render();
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
      if (d.side === "left") next.left = 12;
      if (d.side === "right") next.left = Math.max(12, window.innerWidth - (Number(d.width) || next.width) - 12);
      if (Number.isFinite(Number(d.x))) next.left = Number(d.x);
      if (Number.isFinite(Number(d.y))) next.top = Number(d.y);
      if (Number.isFinite(Number(d.width))) next.width = Number(d.width);
      if (Number.isFinite(Number(d.height))) next.height = Number(d.height);
      applyWindowRect(next, true);
    }
  });
  window.addEventListener("hearth:motion-changed", () => syncMotionUi());
  shadow.querySelectorAll(".head-tab").forEach((b) => {
    b.addEventListener("click", () => {
      state.tab = b.dataset.tab;
      if (state.tab === "inspector") void fetchStatus();
      render();
    });
  });

  inputEl.addEventListener("input", () => {
    sendBtn.disabled = !inputEl.value.trim() || state.busy;
  });
  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!sendBtn.disabled) void sendPrompt(inputEl.value);
    }
  });
  sendBtn.addEventListener("click", () => void sendPrompt(inputEl.value));

  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      setOpen(!state.open);
    }
  });

  window.addEventListener("hearth:dom-updated", () => {
    const nextCtx = getLiveContext();
    if (nextCtx.route !== state.ctx.route || nextCtx.pageId !== state.ctx.pageId) {
      state.ctx = nextCtx;
      if (state.open) render();
    }
  });

  // Always verify server-side Hearth Pilot / Rock Admin eligibility before revealing the Shadow DOM host.
  void fetchStatus();
})();
