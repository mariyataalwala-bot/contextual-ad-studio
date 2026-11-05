// Text layout gate for every ad MediaKart renders (In-Image strip, VOX units, director scenes, 2-in-1). The client's rule:
// text is a technical requirement, not a cosmetic one — every word stays whole inside the canvas and its safe margins,
// is never cut by a clipping box, an ellipsis or a line clamp, never overlaps other text, is never shrunk below a readable
// size, and has enough contrast with what is behind it. A creative that fails is not approved (qa.mjs turns these into
// blocking issues with the moment and a fix).
//
//   fixTextLayout(host)  — runs once in the page before recording: any text box whose words overflow their box or a
//                          clipping parent shrinks in 0.5 px steps, never below 10 px; whatever still overflows is left
//                          for the gate to report (nothing is ever clipped to make it "fit").
//   textLayout(host)     — runs in the page while the ad plays: measures every visible, settled text box (one that is not
//                          mid-animation) and returns the boxes plus their issues.
//   layoutIssues(samples)— in Node: the sampled reports → QA issues (deduplicated, earliest moment first).
// Both page functions are self-contained (they are stringified into the page) and work on a shadow root or a plain element.
/* global document, getComputedStyle, innerWidth, innerHeight, NodeFilter, DOMRect */

export const LAYOUT_CHECK_VERSION = "layout.v1";
export const MIN_TEXT_PX = 10;          // the least that is still readable on a phone
export const SAFE_MARGIN = 0.03;        // of the canvas's shorter side

/** @param {Element} host @param {{ minPx?: number }} [opts] @returns {{ shrunk: number, left: number }} */
export function fixTextLayout(host, opts) {
  const minPx = (opts && opts.minPx) || 10;
  const root = host && (host.shadowRoot || host); if (!root) return { shrunk: 0, left: 0 };
  const els = new Set();
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) { const p = n.parentElement; if (p && String(n.nodeValue).trim() && !/^(STYLE|SCRIPT|NOSCRIPT)$/.test(p.tagName)) els.add(p); }
  const clipper = (/** @type {Element} */ el) => { for (let a = el.parentElement; a && a !== host; a = a.parentElement) { const c = getComputedStyle(a); if (c.overflowX !== "visible" || c.overflowY !== "visible") return a; } return null; };
  const over = (/** @type {HTMLElement} */ el) => {
    const c = getComputedStyle(el), clip = clipper(el);
    const self = (c.overflowX !== "visible" || c.textOverflow === "ellipsis") && el.scrollWidth > el.clientWidth + 1;
    const clamp = c.webkitLineClamp && c.webkitLineClamp !== "none" && el.scrollHeight > el.clientHeight + 1;
    const parent = !!clip && (clip.scrollWidth > clip.clientWidth + 1 || clip.scrollHeight > clip.clientHeight + 1);
    return self || clamp || parent;
  };
  let shrunk = 0, left = 0;
  for (const el of /** @type {HTMLElement[]} */ ([...els])) {
    if (!over(el)) continue;
    let fs = parseFloat(getComputedStyle(el).fontSize);
    if (getComputedStyle(el).whiteSpace === "nowrap" && el.textContent.trim().includes(" ")) el.style.whiteSpace = "normal";
    while (over(el) && fs > minPx) { fs = Math.max(minPx, fs - 0.5); el.style.fontSize = fs + "px"; }
    if (over(el)) left++; else shrunk++;
  }
  return { shrunk, left };
}

/**
 * @param {Element} host the ad's host element (its shadow root is scanned when it has one)
 * @param {{ minPx?: number, margin?: number, area?: string }} [opts] area: a selector for the ad's canvas inside the root
 */
export function textLayout(host, opts) {
  const o = Object.assign({ minPx: 10, margin: 0.03, area: "" }, opts || {});
  const root = host && (host.shadowRoot || host); if (!root) return null;
  const R = (/** @type {DOMRect} */ b) => ({ x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) });
  const areaEl = o.area ? root.querySelector(o.area) : null;
  const hb = (areaEl || host).getBoundingClientRect();
  const cx0 = Math.max(0, hb.left), cy0 = Math.max(0, hb.top), cx1 = Math.min(innerWidth, hb.right), cy1 = Math.min(innerHeight, hb.bottom);
  if (cx1 - cx0 < 20 || cy1 - cy0 < 20) return { canvas: null, texts: [], issues: [] };
  const canvas = { x: cx0, y: cy0, w: cx1 - cx0, h: cy1 - cy0 }, m = Math.min(canvas.w, canvas.h) * o.margin;
  // what is moving right now (a finite animation still running): text in it is measured on a later sample
  // (an animation still waiting out its delay counts: its element sits in its "from" place, e.g. below a frame it will slide into)
  const moving = new Set();
  const anims = [...(/** @type {any} */ (root).getAnimations ? /** @type {any} */ (root).getAnimations(root.nodeType === 1 ? { subtree: true } : undefined) : []), ...(root !== host && host.getAnimations ? host.getAnimations() : [])];
  for (const a of /** @type {Animation[]} */ (anims)) {
    const t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null;
    const target = a.effect && /** @type {any} */ (a.effect).target;
    // "pending": created this frame and not yet applied (e.g. the instant a takeover starts to collapse)
    if (target && (a.playState === "running" || a.pending) && t && t.iterations !== Infinity && Number(a.currentTime ?? 0) < Number(t.endTime ?? 0)) moving.add(target);
  }
  const chain = (/** @type {Element} */ el) => { const out = []; for (let a = /** @type {Element|null} */ (el); a; a = a.parentElement || (/** @type {any} */ (a.getRootNode()).host) || null) { out.push(a); if (a === host) break; } return out; };
  const els = new Map();
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const p = n.parentElement; if (!p || !String(n.nodeValue).trim() || /^(STYLE|SCRIPT|NOSCRIPT|TITLE)$/.test(p.tagName)) continue;
    (els.get(p) || els.set(p, []).get(p)).push(n);
  }
  const block = (/** @type {Element} */ el) => { for (let a = /** @type {Element|null} */ (el); a && a !== host; a = a.parentElement) if (!/^inline/.test(getComputedStyle(a).display)) return a; return host; };
  const texts = [], issues = [];
  const p0 = (/** @type {Node[]} */ ns) => /** @type {Element} */ (ns[0].parentElement);
  const say = (/** @type {string} */ check, /** @type {string} */ severity, /** @type {string} */ text, /** @type {string} */ what, /** @type {string} */ fix) => issues.push({ check, severity, text, what, fix });
  for (const [el, nodes] of els) {
    const anc = chain(el);
    let op = 1, hidden = false, still = true;
    for (const a of anc) { const c = getComputedStyle(a); op *= parseFloat(c.opacity); if (c.display === "none" || c.visibility === "hidden") hidden = true; if (moving.has(a)) still = false; }
    if (hidden || op < 0.5) continue;
    const r = document.createRange(); r.setStartBefore(nodes[0]); r.setEndAfter(nodes[nodes.length - 1]);
    const b0 = r.getBoundingClientRect(); if (b0.width < 1 || b0.height < 1) continue;
    // tracked type adds its letter-spacing after the last letter too: that trailing space is empty, not words
    const ls = Math.max(0, parseFloat(getComputedStyle(p0(nodes)).letterSpacing) || 0);
    const b = ls ? new DOMRect(b0.left, b0.top, Math.max(1, b0.width - ls), b0.height) : b0;
    const cs = getComputedStyle(el), fs = parseFloat(cs.fontSize), text = nodes.map((x) => x.nodeValue).join("").replace(/\s+/g, " ").trim().slice(0, 80);
    // a control's glyph (the ad's ×, i or ▶ in a small round button) is an icon, not copy
    if (el.closest("[data-ui],[aria-hidden='true']") || (text.length <= 1 && b.width <= 28 && b.height <= 28)) continue;
    // its line box: the words' extent trimmed to the element's own box (big type set with tight leading has glyph boxes
    // taller than its lines; neighbouring lines are not "overlapping" because of that)
    const eb = el.getBoundingClientRect(), lx0 = Math.max(b.left, eb.left), ly0 = Math.max(b.top, eb.top), lx1 = Math.min(b.right, eb.right), ly1 = Math.min(b.bottom, eb.bottom);
    const g = 0.12 * fs, glyph = { x: b.left, y: b.top + g, w: b.width, h: Math.max(1, b.height - 2 * g) };   // the letters inside the em-box
    const line = lx1 - lx0 > 1 && ly1 - ly0 > 1 && /^(block|flex|grid|list-item|inline-block)/.test(cs.display) ? { x: lx0, y: Math.max(ly0, glyph.y), w: lx1 - lx0, h: Math.max(1, Math.min(ly1, glyph.y + glyph.h) - Math.max(ly0, glyph.y)) } : glyph;
    const box = R(b), item = { text, ...box, fs: +fs.toFixed(1), still, block: block(el), el, line };
    texts.push(item);
    if (!still) continue;
    // cut: the words run past a clipping parent, an ellipsis, or a line clamp
    // vertically the words' box is the font's em-box (ascent + descent), taller than the letters: allow that slack
    const vy = Math.max(1, 0.15 * fs);
    let cut = "", clipInfo = null;
    if (cs.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) cut = "it ends in an ellipsis";
    else if (cs.webkitLineClamp && cs.webkitLineClamp !== "none" && el.scrollHeight > el.clientHeight + 1) cut = "a line clamp hides its last line";
    else for (const a of anc) {   // its own box too: overflow:hidden on the text's element clips it as surely as a parent's
      const c = getComputedStyle(a); if (c.overflowX === "visible" && c.overflowY === "visible") continue;
      const k = a.getBoundingClientRect();
      if ((c.overflowX !== "visible" && (b.left < k.left - 1 || b.right > k.right + 1)) || (c.overflowY !== "visible" && (b.top < k.top - vy || b.bottom > k.bottom + vy))) {
        cut = "a box around it cuts it off";
        clipInfo = { by: (a.className && String(a.className)) || a.tagName, words: R(b), box: R(k), moving: moving.size, op: +op.toFixed(2) };
        break;
      }
    }
    if (cut) { say("text_clipped", "critical", text, `“${text}” is cut off — ${cut}`, "Shorten the line or let it wrap; never clip text to make it fit."); if (clipInfo) issues[issues.length - 1].detail = clipInfo; }
    if (b.left < canvas.x - 0.5 || b.top < canvas.y - vy || b.right > canvas.x + canvas.w + 0.5 || b.bottom > canvas.y + canvas.h + vy) say("outside_canvas", "critical", text, `“${text}” runs outside the ad`, "Keep every word inside the canvas.");
    else if (b.left < canvas.x + m - 0.5 || b.top < canvas.y + m - vy || b.right > canvas.x + canvas.w - m + 0.5 || b.bottom > canvas.y + canvas.h - m + vy) say("safe_margin", "critical", text, `“${text}” is inside the ${Math.round(m)} px safe margin`, "Move it in or reduce its size so it clears the margin.");
    if (fs < o.minPx - 0.05) say("too_small", "critical", text, `“${text}” is set at ${fs.toFixed(1)} px — too small to read on a phone`, `Give it more room or fewer words; never below ${o.minPx} px.`);
    // contrast: against the nearest solid background behind it; a picture or gradient behind it is reported instead
    const rgb = (/** @type {string} */ s) => { const v = String(s).match(/[\d.]+/g); return v ? v.map(Number) : null; };
    const lum = (/** @type {number[]} */ c) => { const f = (/** @type {number} */ x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
    // a plain colour gradient is judged by its worst colour; a picture (url) cannot be judged
    let bgs = null, onPicture = false;
    for (const a of anc) {
      const c = getComputedStyle(a), v = rgb(c.backgroundColor), im = c.backgroundImage;
      if (im && im !== "none") {
        const stops = /url\(/.test(im) ? [] : (im.match(/rgba?\([^)]*\)/g) || []).map(rgb).filter((x) => x && (x[3] === undefined || x[3] >= 0.9));
        if (stops.length && !/url\(/.test(im)) { bgs = stops; break; }
        if (!/url\(/.test(im) && v && (v[3] === undefined || v[3] >= 0.9)) { bgs = [v]; break; }   // a soft sheen over a solid colour
        onPicture = true; break;
      }
      if (v && (v[3] === undefined || v[3] >= 0.9)) { bgs = [v]; break; }
    }
    const fg = rgb(cs.color);
    if (bgs && fg) {
      const L1 = lum(fg), ratio = Math.min(...bgs.map((bg) => { const L2 = lum(bg); return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05); })), large = fs >= 24 || (fs >= 18.6 && parseInt(cs.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5)) say("contrast", "major", text, `“${text}” has weak contrast (${ratio.toFixed(1)}:1)`, `Use the opposite ink colour (needs ${large ? 3 : 4.5}:1).`);
    } else if (onPicture && (!cs.textShadow || cs.textShadow === "none")) say("contrast", "major", text, `“${text}” sits on a picture or gradient with no backing`, "Put the words on a solid panel (or a scrim) so they stay readable.");
  }
  // overlap: two separate text blocks whose words touch (lines of one heading are one block and may sit tight)
  const live = texts.filter((t) => t.still);
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const a = live[i], c = live[j];
    if (a.block === c.block || a.el.contains(c.el) || c.el.contains(a.el)) continue;
    const A = a.line, C = c.line;
    const ix = Math.min(A.x + A.w, C.x + C.w) - Math.max(A.x, C.x), iy = Math.min(A.y + A.h, C.y + C.h) - Math.max(A.y, C.y);
    if (ix > 1 && iy > 1 && ix * iy > 0.08 * Math.min(A.w * A.h, C.w * C.h)) say("text_overlap", "critical", a.text, `“${a.text}” overlaps “${c.text}”`, "Give each line its own space: shorten the copy or move one line.");
  }
  return { canvas, margin: +m.toFixed(1), texts: texts.map(({ el: _el, block: _block, line: _line, ...t }) => t), issues };
}

/** @typedef {{ check: string, severity: "critical"|"major"|"minor", t: number|null, what: string, fix: string, source: string }} Issue */
const QA_CHECK = { text_clipped: "safe_margins", outside_canvas: "safe_margins", safe_margin: "safe_margins", too_small: "text_overlap", text_overlap: "text_overlap", contrast: "text_overlap" };

/**
 * Sampled reports → QA issues: one per problem and text (the earliest moment, the later ones in `also`).
 * @param {{ t: number|null, geom?: any }[]} samples each geom may carry `layout` (a textLayout report)
 * @returns {(Issue & { also: (number|null)[], detail?: any })[]}
 */
export function layoutIssues(samples) {
  /** @type {Map<string, Issue & { also: (number|null)[], detail?: any }>} */
  const seen = new Map();
  for (const s of samples || []) for (const x of s?.geom?.layout?.issues || []) {
    const k = x.check + "|" + x.text, prev = seen.get(k);
    if (prev) { prev.also.push(s.t); continue; }
    seen.set(k, { check: QA_CHECK[/** @type {keyof typeof QA_CHECK} */ (x.check)] || "text_overlap", severity: x.severity, t: s.t, what: x.what, fix: x.fix, source: "layout", also: [], ...(x.detail ? { detail: x.detail } : {}) });
  }
  return [...seen.values()];
}

/** The in-page sampler: an existing geometry function (or none) plus the layout report, as one expression for page.evaluate. */
export function withLayout(geom = null, opts = {}) {
  return `((host) => { const g = ${geom ? `(${geom})(host)` : "null"}; const layout = (${textLayout})(host, ${JSON.stringify(opts)}); return g ? Object.assign({}, g, { layout }) : (layout ? { kind: "layout", layout } : null); })`;
}
