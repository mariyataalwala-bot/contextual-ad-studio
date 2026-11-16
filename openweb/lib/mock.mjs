// Mock renderer: opens the real article in a headless phone browser, places the supplied source creative in the
// matched slot (in-image over the lead image, in-scroll between paragraphs, interstitial, or a display box), and
// saves a screenshot plus an optional short scroll video. Everything happens in our own browser only — nothing
// is sent to the publisher or any ad server. Each mock keeps a JSON sidecar of its sources (no badge on the page itself).
import fs from "node:fs";
import path from "node:path";
import { fixTextLayout } from "./layout-check.mjs";

export class MockError extends Error { constructor(code, message) { super(message); this.code = code; } }

const TYPES = { ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
const MOBILE_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36";
export const CREATIVE_URL = "https://mk-mock.invalid/creative";
export const ASSET_URL = "https://mk-mock.invalid/asset/";   // pictures and fonts of an HTML creative, served from local files

// Runs inside the page. Other advertisers' slots and consent / app-install / sticky overlays would clutter the mock:
// hide them (never click them). Called before placing the creative and again right before capture, because
// publisher ads keep loading late.
export function tidyPage() {
  const vw = innerWidth, vh = innerHeight;
  const ADS = 'iframe, ins.adsbygoogle, [id^="div-gpt-ad"], [id*="google_ads"], [class*="ad-slot"], [class*="adslot"], [class*="ad-container"], [class*="advert"], [class~="ads"], [class^="ads-"], [class*=" ads-"], [class$="-ads"], [class*="-ads "], [id^="ads-"], [id*="-ads-"], [id*="_ads_"]' +
    // outstream video ad players from ad networks (Unibots, Adgebra, VDO.AI, Primis, Aniview, Connatix, EX.CO, Playwire)
    ', [id*="unibots"], [id^="div-ub-"], #ubVideo, [class*="unibots"], [id*="adgebra"], [class*="adgebra"], [id*="vdo_ai"], [id*="vdo-ai"], [class*="vdo_ai"], [id*="primis"], [class*="primis"], [id*="aniview"], [class*="aniview"], [id*="connatix"], [class*="connatix"], [id*="ex_co"], [class*="exco"], [id*="playwire"]';   // "ads" as its own word only (not "heads-", "threads-")
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(ADS))) if (!el.closest("#mk-slot") && !el.querySelector("#mk-slot")) el.style.setProperty("display", "none", "important");
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll("body *"))) {
    if (el.closest("#mk-slot") || el.querySelector("#mk-slot")) continue;   // never our own unit or its overlay
    const cs = getComputedStyle(el); if (cs.position !== "fixed" && cs.position !== "sticky") continue;
    const r = el.getBoundingClientRect(); if (r.width * r.height > vw * vh * 0.2 || (r.top > vh * 0.6 && r.height > 40)) el.style.setProperty("display", "none", "important");
  }
  // the empty boxes left where the page's own ads were ("ADVERTISEMENT" label + reserved height) collapse too
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll("body div, body span, body p, body section, body aside"))) {
    if (el.closest("#mk-slot") || el.children.length > 3 || !/^\s*advertisement\s*$/i.test(el.textContent || "")) continue;
    let box = el; while (box.parentElement && box.parentElement !== document.body && /^\s*advertisement\s*$/i.test(box.parentElement.textContent || "") && !box.parentElement.querySelector("img, #mk-slot")) box = box.parentElement;
    box.style.setProperty("display", "none", "important");
  }
  document.documentElement.style.setProperty("overflow", "auto", "important"); document.body.style.setProperty("overflow", "auto", "important");
}

// Runs inside the page. Returns the slot's document rectangle, or { error }.
// Starts the HTML creative: its unit (and a story's hook layer over the page) get data-go; a story then gets data-go2
// for its last act after the time it gives on its [data-go2]
export function goCreative() {
  const u = document.getElementById("mk-slot"), pg = document.getElementById("mk-page");
  u.setAttribute("data-go", ""); pg?.setAttribute("data-go", "");
  const ms = Number(/** @type {HTMLElement|null} */ (u.shadowRoot?.querySelector("[data-go2]"))?.dataset.go2);
  if (ms > 0) setTimeout(() => u.setAttribute("data-go2", ""), ms);
}

// Our unit lives in a shadow root on a custom <mk-unit> element (id "mk-slot") with !important inline styles, so the
// publisher's CSS cannot restyle, resize or hide the creative.
export function placeInPage({ format, src, isVideo, leadImage, html = null, strict = false }) {
  const vw = innerWidth, vh = innerHeight;
  const imp = (css) => css.split(";").map((d) => d.trim()).filter(Boolean).map((d) => d + " !important").join(";");
  const unit = (hostCss, innerCss, { close = true, caption = false, mediaCss = "" } = {}) => {
    const host = document.createElement("mk-unit"); host.id = "mk-slot"; host.setAttribute("style", imp(hostCss));
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>:host{display:block}.u{${innerCss}}img,video{display:block;width:100%;height:auto;${mediaCss}}
      .b{position:absolute;top:6px;left:6px;z-index:3;font:600 10px/1 system-ui,sans-serif;color:#fff;background:rgba(0,0,0,.55);padding:3px 6px;border-radius:4px;letter-spacing:.04em}
      .x{position:absolute;top:4px;right:6px;z-index:3;width:20px;height:20px;border-radius:50%;background:rgba(0,0,0,.55);color:#fff;font:600 15px/20px system-ui;text-align:center}
      .cap{font:600 10px/1 system-ui,sans-serif;letter-spacing:.12em;color:#888;text-align:center;padding:6px 0}</style>` +
      (caption ? `<div class="cap">ADVERTISEMENT</div>` : "") + `<div class="u"><span class="b">Ad</span>${close ? `<span class="x">×</span>` : ""}</div>`;
    const m = document.createElement(isVideo ? "video" : "img"); m.src = src; m.dataset.mkCreative = "1";
    if (isVideo) Object.assign(m, { muted: true, autoplay: true, loop: true, playsInline: true });
    root.querySelector(".u").prepend(m);
    return host;
  };
  const docRect = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; };
  const paragraphs = () => [.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll("article p, main p, p"))].filter((p) => p.innerText.trim().length >= 80 && p.getBoundingClientRect().width > vw * 0.5);
  let slot;
  if (format === "in-image") {
    const imgs = [...document.querySelectorAll("img")].filter((i) => { const r = i.getBoundingClientRect(); return r.width >= vw * 0.6 && r.height >= 120 && i.naturalWidth >= 300; });
    // the same picture in any size variant: file name without query and without a WordPress "-640x360" suffix
    // … and without size / format tokens inside the name ("w-1280,h-720,format-jpg,imgid-…" vs "w-412,imgid-…")
    const stem = (u) => { try { return decodeURIComponent(String(u).split("?")[0].split("/").pop()).replace(/-\d{2,4}x\d{2,4}(?=\.\w+$)/, "").split(",").filter((t) => !/^(w|h|q|c|dpr|fit|crop|format)-[\w.]+$/i.test(t)).join(",").toLowerCase(); } catch { return ""; } };
    const base = stem(leadImage || "");
    const same = (i) => !!base && [i.currentSrc, i.src, i.getAttribute("data-src"), ...(i.getAttribute("srcset") || "").split(",").map((x) => x.trim().split(" ")[0])].some((u) => u && stem(u) === base);
    const exact = imgs.find(same);
    if (strict && !exact) return { error: "SLOT_NOT_FOUND: the chosen picture is not rendered on the page" };
    const img = exact || imgs.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
    if (!img) return { error: "SLOT_NOT_FOUND: no lead image is rendered on the page" };
    // publishers animate article photos as they scroll in (Mid-day flips them over like a card, others slide or fade
    // them): the chosen picture and its containers are held still, so the photo — and the ad on it — stay put
    if (!document.getElementById("mk-hold")) { const st = document.createElement("style"); st.id = "mk-hold"; st.textContent = "[data-mk-hold]{transform:none!important;transition:none!important;animation:none!important;backface-visibility:visible!important;opacity:1!important;visibility:visible!important;filter:none!important;translate:none!important;rotate:none!important;scale:none!important}"; document.head.append(st); }
    img.setAttribute("data-mk-pic", "");   // the chosen photo, found again by the checks after recording
    for (let x = /** @type {HTMLElement} */ (img), d = 0; x && x !== document.body && d < 8; x = x.parentElement, d++) x.setAttribute("data-mk-hold", "");
    // anchored to the image's own block container, so it stays on the image if the page shifts (late ads, lazy images)
    let host = img.parentElement; while (host.parentElement && getComputedStyle(host).display === "inline") host = host.parentElement;
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    const hr = host.getBoundingClientRect(), ir = img.getBoundingClientRect();
    const over = `position:absolute;left:${ir.left - hr.left + host.scrollLeft}px;top:${ir.top - hr.top + host.scrollTop}px;width:${ir.width}px;height:${ir.height}px;overflow:hidden;z-index:2147483000;pointer-events:none;margin:0;padding:0;border:0`;
    if (html) {   // an HTML creative fills the image box itself (its strip, product and text are laid out inside)
      // a story creative carries a second part (after <!--mk-page-->) that flies over the page around the picture:
      // it sits on the page itself, over the picture's box but not clipped by it or by the publisher's containers
      const cut = html.indexOf("<!--mk-page-->"), own = cut < 0 ? html : html.slice(0, cut);
      const el = document.createElement("mk-unit"); el.id = "mk-slot"; el.setAttribute("style", imp(over + ";display:block"));
      el.attachShadow({ mode: "open" }).innerHTML = own; host.append(el);
      if (cut >= 0) {
        const bs = getComputedStyle(document.body).position === "static" ? null : document.body.getBoundingClientRect();
        const pg = document.createElement("mk-unit"); pg.id = "mk-page";
        pg.setAttribute("style", imp(`position:absolute;left:${ir.left + scrollX - (bs ? bs.left + scrollX : 0)}px;top:${ir.top + scrollY - (bs ? bs.top + scrollY : 0)}px;width:${ir.width}px;height:${ir.height}px;overflow:visible;z-index:2147483001;pointer-events:none;display:block;margin:0;padding:0;border:0`));
        pg.attachShadow({ mode: "open" }).innerHTML = html.slice(cut + 14); document.body.append(pg);
      }
    } else host.append(unit(over, "position:absolute;left:0;right:0;bottom:0;max-height:100%;overflow:hidden;box-shadow:0 -6px 18px rgba(0,0,0,.25)"));
    slot = { ...docRect(img), how: exact ? (leadImage && (html || strict) ? "the chosen article image" : "lead image (matches the article's declared image)") : "first large image on the page" };
  } else if (format === "in-scroll" || format === "display") {
    const ps = paragraphs(); const after = ps[Math.min(format === "display" ? 1 : 2, ps.length - 1)];
    if (!after) return { error: "SLOT_NOT_FOUND: no article paragraphs are rendered on the page" };
    const el = format === "display"
      ? unit("display:block;position:relative;width:300px;margin:18px auto;background:#f2f2f2;padding:0;border:0", "position:relative;width:300px;height:250px;overflow:hidden", { close: false, caption: true, mediaCss: "width:300px;height:250px;object-fit:contain" })
      : unit("display:block;position:relative;width:100%;margin:18px 0;background:#f2f2f2;padding:0;border:0", "position:relative;overflow:hidden", { close: false, caption: true });
    after.insertAdjacentElement("afterend", el);
    slot = { ...docRect(el), how: `after paragraph ${ps.indexOf(after) + 1}` };
  } else if (format === "interstitial") {
    document.body.append(unit("position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.82);display:grid;place-items:center;margin:0", "position:relative;width:88vw;max-height:86vh;overflow:hidden;border-radius:10px"));
    slot = { x: 0, y: scrollY, w: vw, h: vh, how: "full-screen interstitial" };
  } else return { error: `SLOT_NOT_FOUND: no mock layout for format ${format}` };
  return slot;
}

// Chrome DevTools screencast while `act` runs → [{ file, ts }] JPEG frames at device pixels.
export async function screencast(page, dir, act, size = { w: 824, h: 1830 }) {
  fs.mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page), frames = /** @type {any} */ ([]);
  cdp.on("Page.screencastFrame", (f) => {
    const file = path.join(dir, `f${String(frames.length).padStart(5, "0")}.jpg`);
    fs.writeFileSync(file, Buffer.from(f.data, "base64")); frames.push({ file, ts: f.metadata.timestamp });
    cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: size.w, maxHeight: size.h, everyNthFrame: 1 });
  try { await act(); } finally { await cdp.send("Page.stopScreencast").catch(() => {}); await cdp.detach().catch(() => {}); }
  frames.end = Date.now() / 1000;   // frames only arrive when the page changes: the last one is held until here
  return frames;
}

/**
 * An HTML creative (creativeHtml) is placed in a shadow root over the chosen image; its pictures and fonts come from
 * `assets` (name → local file, requested as ASSET_URL + name) and `fontsCss`. Its animation starts (data-go on the
 * unit) once the page has scrolled to it, and the recording then holds for holdMs. `strict`: fail rather than fall
 * back to another image when the chosen picture is not on the rendered page.
 * @param {{ articleUrl: string, leadImage?: string|null, creativeFile?: string|null, creativeHtml?: string|null, assets?: Record<string, string>, fontsCss?: string|null, fit?: Function|null, geom?: Function|string|null, fontFaces?: string[], holdMs?: number, navTimeoutMs?: number, strict?: boolean, format: string, outBase: string, video?: boolean, ffmpeg?: ((args: string[]) => Promise<any>)|null, chromium?: any }} opts
 */
/**
 * Our own copy of an article, for the phone recorder: the publisher's name, the headline, the chosen photo and the
 * article's own text. Used only when the publisher's page refuses the recording browser (HTTP 403 and the like) — the
 * result says so. Nothing is bypassed: the text and photo are what the reader already fetched.
 * @param {{ publisher?: string, headline: string, paragraphs?: string[], image: string, caption?: string|null, url?: string }} a
 */
export function articleCopyHtml(a) {
  const e = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const ps = (a.paragraphs || []).filter(Boolean), first = ps.slice(0, 1), rest = ps.slice(1, 10);
  let host = ""; try { host = new URL(a.url || "").host.replace(/^www\./, ""); } catch { /* no address */ }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(a.headline)}</title>
<style>*{box-sizing:border-box}html,body{margin:0;background:#fff;color:#1b1f27}body{font:17px/1.62 Georgia,"Times New Roman",serif}
.bar{display:flex;justify-content:space-between;align-items:center;padding:13px 18px;border-bottom:1px solid #e6e8ec;font:700 15px/1 system-ui,sans-serif}
.bar small{font-weight:500;color:#6b7280;font-size:12px}main{padding:0 18px 40px}h1{font:700 25px/1.24 Georgia,serif;margin:20px 0 10px}
.meta{font:13px/1.4 system-ui,sans-serif;color:#6b7280;margin:0 0 16px}figure{margin:0 -18px 6px}figure img{display:block;width:100%;height:auto}
figcaption{padding:8px 18px 0;font:12.5px/1.45 system-ui,sans-serif;color:#6b7280}p{margin:16px 0}
.note{margin:26px 0 0;padding-top:12px;border-top:1px solid #e6e8ec;font:12px/1.5 system-ui,sans-serif;color:#6b7280}</style></head>
<body><div class="bar"><span>${e(a.publisher || host || "Article")}</span><small>${e(host)}</small></div>
<main><h1>${e(a.headline)}</h1><p class="meta">${e(a.publisher || host)}</p>${first.map((p) => `<p>${e(p)}</p>`).join("")}
<figure><img src="${e(a.image)}" alt="">${a.caption ? `<figcaption>${e(a.caption)}</figcaption>` : ""}</figure>
${rest.map((p) => `<p>${e(p)}</p>`).join("")}<p class="note">Article text and photo as published by ${e(a.publisher || host)}. Shown here as a plain copy for this preview.</p></main></body></html>`;
}

export async function renderMock({ fallbackHtml = null, leadImageFile = null, articleUrl, leadImage, creativeFile = null, creativeHtml = null, assets = {}, fontsCss = null, fit = null, geom = null, fontFaces = [], holdMs = 4000, navTimeoutMs = 45000, strict = false, format, outBase, video = false, ffmpeg = null, chromium = null }) {
  const ext = creativeHtml ? ".html" : path.extname(creativeFile || "").toLowerCase(), type = creativeHtml ? "text/html" : TYPES[ext];
  if (!type) throw new MockError("CREATIVE_TYPE", `Unsupported creative file type ${ext}`);
  if (!creativeHtml && !fs.existsSync(creativeFile)) throw new MockError("CREATIVE_MISSING", "The source creative file is not in the creatives folder yet");
  if (creativeHtml && format !== "in-image") throw new MockError("CREATIVE_TYPE", "HTML creatives are laid out for in-image only");
  chromium = chromium || (await import("playwright")).chromium;
  const browser = await chromium.launch();
  const vdir = outBase + "_rec";
  try {
    const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: MOBILE_UA, locale: "en-IN",
    });
    if (!creativeHtml) await ctx.route(CREATIVE_URL + ext, (r) => r.fulfill({ status: 200, contentType: type, body: fs.readFileSync(creativeFile) }));
    for (const [name, file] of Object.entries(assets)) await ctx.route(ASSET_URL + name, (r) => r.fulfill({ status: 200, contentType: TYPES[path.extname(file).toLowerCase()] || (file.endsWith(".woff2") ? "font/woff2" : "application/octet-stream"), body: fs.readFileSync(file), headers: { "Access-Control-Allow-Origin": "*" } }));
    const page = await ctx.newPage();
    let pageKind = "article", pageWhy = "";
    const resp = await page.goto(articleUrl, { waitUntil: "domcontentloaded", timeout: navTimeoutMs }).catch((e) => { pageWhy = e.message.slice(0, 200); return null; });
    if (resp && resp.status() >= 400) pageWhy = `The article returned HTTP ${resp.status()} in the browser`;
    if (pageWhy) {
      // the publisher's page will not open in the recording browser: record on our own copy of the article (said in the result)
      if (!fallbackHtml) throw new MockError("PAGE_LOAD", pageWhy);
      pageKind = "copy";
      if (leadImage && leadImageFile && fs.existsSync(leadImageFile)) await ctx.route(leadImage, (r) => r.fulfill({ status: 200, contentType: TYPES[path.extname(leadImageFile).toLowerCase()] || "image/jpeg", body: fs.readFileSync(leadImageFile) }));
      await page.setContent(fallbackHtml, { waitUntil: "load", timeout: 20000 }).catch((e) => { throw new MockError("PAGE_LOAD", pageWhy + "; our own copy did not load either: " + e.message.slice(0, 120)); });
    }
    await page.waitForTimeout(2500);
    if (format === "in-image") {   // lead images often lazy-load: wait (up to 15 s) for a large decoded image before placing
      await page.waitForFunction(() => [...document.images].some((i) => { const r = i.getBoundingClientRect(); return r.width >= innerWidth * 0.6 && r.height >= 120 && i.complete && i.naturalWidth >= 300; }), null, { timeout: 15000 }).catch(() => {});
    }
    const careful = !!creativeHtml || strict;
    if (careful) {
      // a phone mock needs the phone layout: pages without a mobile viewport render the desktop site zoomed out,
      // and paywalled pages hide the article — both are reported so another article can be used
      const view = await page.evaluate(() => ({ w: innerWidth, wall: /requires a subscription|subscriber-only stor|subscribe to (continue|read)|to continue reading/i.test(document.body.innerText) }));
      if (view.w > 500) throw new MockError("NOT_MOBILE", `The page has no phone layout (it renders ${view.w} px wide)`);
      if (view.wall) throw new MockError("PAYWALL", "The article is behind a subscription wall on the page");
      // in-article pictures lazy-load as you scroll: pass down the page once so the chosen one is loaded
      for (let y = 0; y < 9000; y += 700) { const end = await page.evaluate((y) => { scrollTo(0, y); return y + innerHeight >= document.documentElement.scrollHeight; }, y); await page.waitForTimeout(160); if (end) break; }
      await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(700);
      if (fontsCss) { await page.addStyleTag({ content: fontsCss }); await page.evaluate((faces) => Promise.all([...["500", "600", "700"].map((w) => `${w} 20px Poppins`), ...faces].map((f) => document.fonts.load(f))).then(() => true, () => false), fontFaces); }
    }
    await page.evaluate(tidyPage);
    const slot = await page.evaluate(placeInPage, { format, src: CREATIVE_URL + ext, isVideo: type.startsWith("video"), leadImage, html: creativeHtml, strict });
    if (slot.error) throw new MockError("SLOT_NOT_FOUND", slot.error);
    // the creative must actually load and show — otherwise there is no mock to save
    const loaded = await page.waitForFunction(() => { const root = document.getElementById("mk-slot")?.shadowRoot; const m = /** @type {any} */ (root?.querySelector("[data-mk-creative]"));
      if (!m) { const ims = [...(root?.querySelectorAll("img") || [])]; return !!root && ims.every((i) => i.complete && i.naturalWidth > 0); }
      return m.tagName === "VIDEO" ? m.readyState >= 2 : m.complete && m.naturalWidth > 0; }, null, { timeout: 15000 }).then(() => true, () => false);
    if (!loaded) throw new MockError("CREATIVE_NOT_RENDERED", "The creative file did not load in the browser (corrupt or unsupported encoding?)");
    // every face the creative actually uses must have arrived before it is fitted: a font that swaps in later is wider or
    // narrower than the one the words were fitted with (a name ran 1.5 px past its column that way)
    await page.evaluate(() => Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))])).catch(() => null);
    if (fit) await page.evaluate(`(${fit})(document.getElementById("mk-slot"))`);
    // the last safety net for every HTML creative: words that still overflow their box shrink (never below 10 px); what
    // still does not fit is measured while it plays and blocks approval (layout-check.mjs)
    if (creativeHtml) await page.evaluate(`(${fixTextLayout})(document.getElementById("mk-slot"))`).catch(() => null);
    Object.assign(slot, await page.evaluate(() => { const u = document.getElementById("mk-slot"), r = (u.shadowRoot.querySelector(".u") || u).getBoundingClientRect(); return { w: r.width, h: r.height }; }));
    if (!(slot.w > 0 && slot.h > 0)) throw new MockError("CREATIVE_NOT_RENDERED", "The creative was placed but has no visible size on this page");
    await page.waitForTimeout(800);
    // an HTML creative: the picture ends up just above the middle of the screen, with article text above and below it
    const target = Math.max(0, careful ? slot.y + slot.h / 2 - 915 * 0.42 : slot.y - (format === "in-image" ? 140 : 90));
    if (careful) await page.evaluate((y) => scrollTo(0, Math.max(0, y - 1500)), target);   // start a little above it
    await page.evaluate(tidyPage);
    let frames = null;
    const geometry = /** @type {{ t: number, geom: any }[]} */ ([]);
    await page.evaluate(`setInterval(${tidyPage.toString()}, 250)`);   // publisher ads keep loading: keep them hidden while capturing
    if (video) {   // Chrome screencast at device resolution (824×1830): sharp, and animated creatives keep playing
      frames = await screencast(page, vdir, async () => {
        const rec0 = Date.now();
        await page.waitForTimeout(600);
        await page.evaluate((y) => new Promise((done) => {   // one smooth 2 s eased scroll down to the slot
          const y0 = scrollY, t0 = performance.now();
          const step = (t) => { const k = Math.min(1, (t - t0) / 2000); scrollTo(0, y0 + (y - y0) * (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2)); if (k < 1) requestAnimationFrame(step); else done(null); };
          requestAnimationFrame(step);
        }), target);
        if (creativeHtml) { await page.waitForTimeout(250); await page.evaluate(goCreative); }
        if (!geom) await page.waitForTimeout(holdMs);
        else for (const end = Date.now() + holdMs; Date.now() < end;) {   // the unit's boxes, sampled while it is on screen (QA geometry)
          await page.waitForTimeout(Math.min(700, Math.max(0, end - Date.now())));
          const g = await page.evaluate(`(${geom})(document.getElementById("mk-slot"))`).catch(() => null);
          if (g) geometry.push({ t: +((Date.now() - rec0) / 1000).toFixed(2), geom: g });
        }
      });
    }
    else {
      await page.evaluate((y) => scrollTo(0, y), target); await page.waitForTimeout(1500); await page.evaluate(tidyPage);
      if (creativeHtml) { await page.evaluate(goCreative); await page.waitForTimeout(holdMs); }
      await page.waitForTimeout(300);
    }
    if (careful) {
      // the page can still change while it is recorded (a late subscription wall, a script that blanks the article):
      // the unit must be on screen, not covered, and the article text still there — otherwise there is no mock
      const seen = await page.evaluate(() => {
        const u = document.getElementById("mk-slot"), r = u?.getBoundingClientRect();
        if (!u || !r.width || r.bottom < 0 || r.top > innerHeight || !u.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return "the unit is not visible on the page";
        // the article picture itself must still be there at full size, not flipped, slid or faded away by the page
        const pic = /** @type {HTMLElement|null} */ (document.querySelector("img[data-mk-pic]"));
        if (pic) { const pr = pic.getBoundingClientRect();
          if (pr.width < r.width * 0.9 || pr.height < r.height * 0.9 || !pic.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return "the article picture was moved or hidden by the page";
          for (let x = /** @type {HTMLElement|null} */ (pic); x && x !== document.body; x = x.parentElement) {   // turned over or mirrored (a flip keeps the same width)
            const t = getComputedStyle(x).transform; if (t && t !== "none") { const m = new DOMMatrix(t); if (m.a < 0.9 || Math.abs(m.b) > 0.15) return "the article picture was turned over by the page"; } } }
        const hit = document.elementFromPoint(r.left + r.width / 2, Math.max(1, Math.min(innerHeight - 2, r.top + r.height * 0.3)));
        if (!hit || !u.parentElement.contains(hit)) return "something on the page covers the picture";
        if (/requires a subscription|subscriber-only stor|subscribe to (continue|read)|to continue reading/i.test(document.body.innerText)) return "wall";
        if ([...document.querySelectorAll("p")].filter((p) => p.checkVisibility() && p.innerText.trim().length > 60).length < 2) return "the article text is no longer shown on the page";
        return null;
      });
      if (seen === "wall") throw new MockError("PAYWALL", "The article went behind a subscription wall while it was recorded");
      if (seen) throw new MockError("NOT_VISIBLE", `The recording is not usable: ${seen}`);
    }
    await page.screenshot({ path: outBase + ".png" });
    const out = { png: outBase + ".png", slot, geometry, viewport: "412×915 @2x (Android phone)", page: pageKind, pageWhy: pageWhy || null };
    await ctx.close();
    if (frames?.length && ffmpeg) {
      // variable-rate screencast frames → a constant 25 fps sequence (each tick shows the latest frame) → MP4
      const seq = path.join(vdir, "seq"); fs.mkdirSync(seq);
      const n = Math.max(1, Math.round((frames.end - frames[0].ts) * 25));
      for (let k = 0, j = 0; k < n; k++) {
        const t = frames[0].ts + k / 25; while (j + 1 < frames.length && frames[j + 1].ts <= t) j++;
        fs.copyFileSync(frames[j].file, path.join(seq, `s${String(k).padStart(5, "0")}.jpg`));
      }
      await ffmpeg(["-loglevel", "error", "-y", "-framerate", "25", "-i", path.join(seq, "s%05d.jpg"), "-vf", "scale=824:-2:flags=lanczos:in_range=pc:out_range=tv,format=yuv420p", "-c:v", "libx264", "-crf", "18", "-movflags", "+faststart", outBase + ".mp4"]);
      out.mp4 = outBase + ".mp4";
    }
    return out;
  } finally { await browser.close(); fs.rmSync(vdir, { recursive: true, force: true }); }
}
