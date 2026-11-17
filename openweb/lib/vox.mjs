// VOX-style in-image units (the client's reference: VOX / Hybrid "Stripe" and "Full", e.g. Peugeot PL, Dabur Odomos).
//   Stripe — a thin clean white bar (about a quarter of the picture) slides up over the bottom of the article photo:
//            the brand's campaign photo edge to edge in the left cell, one big bold product name, one short line in
//            small capitals and a small rectangular button in the brand colour in the centre, the logo on the right.
//   Full   — the campaign visual takes over the whole picture for ~4 s with the product name and the button, then
//            collapses into the Stripe.
// Premium = real campaign imagery + crisp type + generous spacing: no particles, glows, loops or decoration. Motion is
// only the slide-up and a soft fade of the text. Same options as stripHtml (strip.mjs) plus campaignUrl (a frame of the
// brand's own TV ad, cover-cropped in its cell) and productName. A pack cut-out is never cropped: it sits contained on
// the white. The logo is shown exactly as supplied (logoMode: on a plate when it would not stand out on white).
// Every class and keyframe starts with "v", so the unit can sit next to the strip inside one shadow root.
import { logoMode, contrast, luminance } from "./strip.mjs";

export const VOX_VERSION = "vox.v1";
export const VOX_LAYOUTS = ["vox-stripe", "vox-full", "vox-break"];
export const VOX_FULL_MS = 4200;   // the takeover holds this long, then the host gets data-go2 and it collapses

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const hex = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(h || "").trim()); return m ? "#" + m[1].toLowerCase() : null; };

const UNIT = /^(\d+(\.\d+)?)?(cms?|mm|ml|ltr?|l|g|gm|kg|pcs?|pack|inch(es)?)$/i;
const fold = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
/** the model name as VOX shows it ("NOWY 2008"): without the brand, cut before the size, at most 3 words */
export function shortName(name, brand = "") {
  const all = String(name || "").trim().split(/\s+/).filter(Boolean);
  const b = new Set(fold(brand).split(/\s+/).filter(Boolean));
  let w = all.filter((x, i) => !(b.has(fold(x).replace(/[^\w-]/g, "")) && i < 3));
  const cut = w.findIndex((x, i) => i > 0 && UNIT.test(x.replace(/[^\w.]/g, "")));
  if (cut > 0) w = w.slice(0, cut);
  w = w.slice(0, 3);
  return w.length ? w.join(" ") : all.join(" ");
}

/** a product box in % of the frame ({x,y,w,h}), or null when missing / empty */
export function productBox(b) {
  if (!b || typeof b !== "object" || ![b.x, b.y, b.w, b.h].every((v) => Number.isFinite(+v))) return null;
  const n = (/** @type {any} */ v) => Math.max(0, Math.min(100, +v));
  const x = n(b.x), y = n(b.y), w = Math.min(n(b.w), 100 - x), h = Math.min(n(b.h), 100 - y);
  return w >= 2 && h >= 2 ? { x, y, w, h } : null;
}

/**
 * Where a cover-filled frame must sit so the whole product box (in % of the frame) stays inside the cell with a margin
 * (pad, a fraction of the cell's shorter side): { px, py } object-position in %, or null when no position keeps it whole
 * (the frame is then contained). Pure; fitVox runs the same sums inside the page.
 */
export function coverPosition(iw, ih, cw, ch, box, pad = 0.04) {
  if (!(iw > 0 && ih > 0 && cw > 0 && ch > 0) || !box) return null;
  const s = Math.max(cw / iw, ch / ih), DW = iw * s, DH = ih * s, m = Math.min(cw, ch) * pad;
  const axis = (/** @type {number} */ D, /** @type {number} */ c, /** @type {number} */ b0, /** @type {number} */ bl) => {
    const over = D - c, a = b0 / 100 * D, z = (b0 + bl) / 100 * D;
    if (over < 0.5) return a >= -0.5 && z <= D + 0.5 ? 50 : null;   // this axis is not cropped
    const lo = Math.max(0, (z + m - c) / over), hi = Math.min(1, (a - m) / over);
    if (lo > hi + 1e-9) return null;
    const want = ((a + z) / 2 - c / 2) / over;
    return Math.round(Math.max(lo, Math.min(hi, want)) * 1000) / 10;
  };
  const px = axis(DW, cw, box.x, box.w), py = axis(DH, ch, box.y, box.h);
  return px == null || py == null ? null : { px, py };
}

/** the shared parts of both formats */
function parts(o) {
  let c = hex(o.colour) || "#1d2b53";
  if (luminance(c) > 0.82) c = hex(o.accent) && luminance(hex(o.accent)) < 0.82 ? hex(o.accent) : "#141414";   // a near-white brand colour would vanish on white
  const ctaInk = contrast(c, "#ffffff") >= 3 ? "#ffffff" : "#141414";
  const name = o.productName ? shortName(o.productName, o.brand) : String(o.headline || o.brand || "").trim();
  const fx = Number.isFinite(+o.campaignFocus) ? Math.max(0, Math.min(100, Math.round(+o.campaignFocus))) : 50;   // where the product sits across the campaign frame
  const line = String(o.productName ? (o.headline || o.subline || "") : (o.subline || "")).trim();
  const campaign = !!o.campaignUrl;
  const pic = campaign ? o.campaignUrl : o.productUrl;
  const lmode = o.logoUrl ? logoMode({ kind: o.logoKind || "mark", ink: o.logoInk, behind: "#ffffff" }) : "text";
  const logo = o.logoUrl ? `<div class="vlg vlg-${lmode}"><img src="${esc(o.logoUrl)}" alt="${esc(o.brand)}"></div>` : `<div class="vlg vlg-text">${esc(o.brand)}</div>`;
  // a product photo or pack cut-out is always contained, with padding. A campaign frame is cover-filled only when the
  // vision call confirmed it holds no burnt-in text (campaignCrop) AND gave the product's box (campaignBox); fitVox then
  // checks on the page that the whole box stays inside the cell with a margin, else it contains the frame instead
  const box = campaign && o.campaignCrop === true ? productBox(o.campaignBox) : null;
  const crop = !!box;
  const cls = crop ? "vph-cover" : campaign ? "vph-fit" : "vph-pack";
  const cell = pic ? `<div class="vph ${cls}"><img src="${esc(pic)}" alt=""${crop ? ` data-box="${box.x},${box.y},${box.w},${box.h}" style="object-position:${fx}% 50%"` : ""}></div>` : "";
  const text = `<div class="vtx"><div class="vnm">${esc(name)}</div>${line ? `<div class="vln">${esc(line)}</div>` : ""}<div class="vcta">${esc(o.cta || "Shop now")}</div></div>`;
  return { c, ctaInk, cell, text, logo };
}

const BASE = (c, ctaInk) => `*{text-decoration:none!important;box-sizing:border-box}
:host{display:block}
.vw{position:absolute;inset:0;container-type:size;overflow:hidden;font-family:Poppins,system-ui,sans-serif;-webkit-font-smoothing:antialiased;color:#111}
.vph{position:absolute;overflow:hidden;background:#fff}
.vph img{display:block;width:100%;height:100%}
.vph-cover img{object-fit:cover;object-position:center}
.vph-fit{padding:4%}
.vph-fit img{object-fit:contain;object-position:center}
.vph-pack{padding:6%}
.vph-pack img{object-fit:contain;object-position:center}
.vtx{position:absolute;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;overflow:hidden}
.vnm{font-weight:700;font-size:var(--vfs,5.4cqw);line-height:1.02;letter-spacing:-.02em;text-transform:uppercase;color:#111;text-wrap:balance;max-width:100%;text-shadow:0 .1cqw 0 rgba(0,0,0,.04)}
.vln{margin-top:.55em;font-weight:500;font-size:var(--vfl,2.2cqw);line-height:1.2;letter-spacing:.12em;text-transform:uppercase;color:#555;max-width:100%}
.vcta{margin-top:var(--vgap,1.4cqw);flex:none;font-weight:600;font-size:var(--vfc,2.2cqw);line-height:1;letter-spacing:.06em;text-transform:uppercase;padding:.7em 1.3em;border-radius:.3cqw;background:${c};color:${ctaInk};white-space:nowrap;box-shadow:0 .2cqw .6cqw rgba(0,0,0,.12),inset 0 1px 0 rgba(255,255,255,.15)}
.vlg{position:absolute;display:flex;align-items:center;justify-content:center}
.vlg img{display:block;max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain}
.vlg-chip,.vlg-chipd{padding:.6cqw 1cqw;border-radius:.6cqw}
.vlg-chipd{background:#14171f}
.vlg-text{font-weight:700;font-size:4.2cqw;letter-spacing:.04em;color:${c}}
.vic{position:absolute;top:1cqw;right:1cqw;display:flex;gap:.8cqw;z-index:5}
.vic i{display:block;width:2.8cqw;height:2.8cqw;border-radius:50%;border:.15cqw solid #bbb;color:#888;font:600 1.8cqw/2.5cqw system-ui;font-style:normal;text-align:center;background:#fff}`;

/** the stripe's CSS; trigger = the host attribute that starts it (data-go, or data-go2 after a takeover) */
const STRIPE_CSS = (trigger) => `.vs{position:absolute;left:0;right:0;bottom:0;height:min(max(25cqh,24cqw),42cqh);background:linear-gradient(180deg,#ffffff 0%,#fafbfc 100%);box-shadow:0 -.4cqw 1.6cqw rgba(0,0,0,.16),0 -.1cqw 0 rgba(0,0,0,.04);transform:translateY(102%)}
.vs .vph{left:0;top:0;bottom:0;width:38%}
.vs .vtx{left:calc(38% + 3.4cqw);right:19cqw;top:3.2cqw;bottom:3.2cqw;opacity:0}
.vs .vlg{right:3.4cqw;width:12cqw;top:4.6cqw;bottom:4.6cqw}
.vs .vic{opacity:0}
:host([${trigger}]) .vs{animation:vsUp .6s cubic-bezier(.2,.8,.2,1) forwards}
:host([${trigger}]) .vs .vtx,:host([${trigger}]) .vs .vic{animation:vFade .5s .45s ease-out forwards}
@keyframes vsUp{to{transform:none}}
@keyframes vFade{to{opacity:1}}`;

const stripeBody = (p) => `<div class="vs">${p.cell}${p.text}${p.logo}<div class="vic"><i>i</i><i>&times;</i></div></div>`;

/**
 * The Stripe on its own. Starts on data-go.
 * @param {Record<string, any>} o stripHtml's options plus campaignUrl, productName
 */
export function voxStripeHtml(o) {
  const p = parts(o);
  return `<style>
${BASE(p.c, p.ctaInk)}
${STRIPE_CSS("data-go")}
</style>
<div class="vw vox-stripe" data-vox="stripe">${stripeBody(p)}</div>`;
}

/**
 * The Full takeover (campaign visual over the whole picture, product name, line and button) for VOX_FULL_MS, then it
 * collapses into the Stripe. Starts on data-go; the host sets data-go2 after data-go2 ms (mock.mjs goCreative).
 * @param {Record<string, any>} o stripHtml's options plus campaignUrl, productName
 */
export function voxFullHtml(o) {
  const p = parts(o);
  return `<style>
${BASE(p.c, p.ctaInk)}
.vf{position:absolute;inset:0;background:#fff;opacity:0;z-index:2}
.vf .vph{left:0;top:0;bottom:0;width:58%}
.vf .vtx{left:calc(58% + 4cqw);right:4cqw;top:15cqh;bottom:7cqh;--vfs:7.6cqw;--vfl:2.6cqw;--vfc:2.6cqw;--vgap:2.4cqw;opacity:0}
.vf .vlg{left:calc(58% + 4cqw);top:6cqh;height:11cqh;width:22cqw;justify-content:flex-start}
:host([data-go]) .vf{animation:vFade .5s ease-out forwards}
:host([data-go]) .vf .vtx{animation:vFade .6s .5s ease-out forwards}
:host([data-go2]) .vf{animation:vfShut .6s cubic-bezier(.4,0,.2,1) forwards}
@keyframes vfShut{from{opacity:1;clip-path:inset(0 0 0 0)}to{opacity:0;clip-path:inset(75% 0 0 0)}}
${STRIPE_CSS("data-go2")}
</style>
<div class="vw vox-full" data-vox="full"><div class="vf" data-go2="${VOX_FULL_MS}">${p.cell}${p.logo}${p.text}<div class="vic"><i>i</i><i>&times;</i></div></div>${stripeBody(p)}</div>`;
}

/**
 * Frame-break (learned from the VOX gallery — IKEA Kids, Exim Tours, Mlekpol, Pedigree): a band in the brand's own colour
 * slides up over the bottom of the article photo and the real pack rises out of it, over the band's top edge, into the
 * photo — big, whole, grounded by its shadow. The band carries the headline (the concept's line), the product name, the
 * button and the logo. Needs a clean pack cut-out (productMode alpha / plain-bg); the caller falls back otherwise.
 * Uses the stripe's classes (.vs, .vph, .vtx, .vlg) so fitVox, voxGeom and the QA checks measure it like a stripe.
 * @param {Record<string, any>} o stripHtml's options plus productName
 */
export function voxBreakHtml(o) {
  let c = hex(o.colour) || "#1d2b53";
  const ink = contrast(c, "#ffffff") >= 4.5 ? "#ffffff" : "#141414";
  const head = String(o.headline || "").trim(), name = o.productName ? shortName(o.productName, o.brand) : "";
  const big = head || name || o.brand, small = head && name && name.toLowerCase() !== head.toLowerCase() ? name : String(o.subline || "").trim();
  // the logo: straight on the brand colour when it stands out; else the brand's own reversed logo; else a small tab
  // (a logo whose colour was never measured is not trusted straight on the band: it could vanish into it)
  const direct = o.logoUrl && !!hex(o.logoInk) && logoMode({ kind: o.logoKind || "mark", ink: o.logoInk, behind: c }) === "colour";
  const logo = direct ? `<div class="vlg"><img src="${esc(o.logoUrl)}" alt="${esc(o.brand)}"></div>`
    : o.logoReverseUrl && ink === "#ffffff" ? `<div class="vlg"><img src="${esc(o.logoReverseUrl)}" alt="${esc(o.brand)}"></div>`
    : o.logoUrl ? `<div class="vlg vlg-tab"><img src="${esc(o.logoUrl)}" alt="${esc(o.brand)}"></div>` : `<div class="vlg vlg-text">${esc(o.brand)}</div>`;
  const cut = o.productMode === "alpha" || o.productMode === "plain-bg", stage = !cut && hex(o.productBg);   // how the picture can be shown
  const kind = cut ? "cut" : stage ? "arch" : "card";
  const pack = o.productUrl ? `<div class="vph vph-break vb-${kind}"${stage ? ` style="--stage:${stage}"` : ""}><img src="${esc(o.productUrl)}" alt=""></div>` : "";
  // the button sits under the logo in the side column (as in VOX's IKEA / Pedigree stripes), so the middle keeps two tiers
  const text = `<div class="vtx"><div class="vnm">${esc(big)}</div>${small ? `<div class="vln">${esc(small)}</div>` : ""}</div><div class="vside">${logo}<div class="vcta">${esc(o.cta || "Shop now")}</div></div>`;
  const side = o.side === "right" ? "right" : "left";   // the pack rises on the side of the photo that holds no face
  // Layout rules (the client's benchmark: a Hestio heater band on Mashable India). Everything is sized from ONE number,
  // the band height --bh, so logo, copy, button and pack keep their proportions on any photo size or shape:
  //   band   about a third of a landscape photo (at most 38%; taller on narrow photos, where the copy stacks)
  //   pad    13% of the band (at least the 3% safe margin the QA geometry check asks for)
  //   name   20% of the band, line 9.5%, button 11% (never under 10.5 px)
  //   logo   optical size: every logo covers about the same AREA as a square mark 30% of the band tall, inside
  //          max-height 36% of the band and max-width 22% of the photo. fitVox sizes it from its real shape, so it is
  //          never stretched, never a sliver, and a plate (when one is needed) hugs it instead of boxing a tiny logo
  //   pack   up to 1.85x the band tall, rising into the photo; its column is exactly as wide as the pack is drawn
  // A grid, not hand-placed boxes: [pack | copy | logo over button] on wide photos, [pack | logo / copy / button] on
  // narrow ones (container query), mirrored when the pack rises on the right. The i/x marks sit at the photo's top
  // corner, away from the pack. Motion is the slide-up and the pack's rise only: no glow, no float loop.
  return `<style>
${BASE(c, ink)}
.vs.vs-break{position:absolute;left:0;right:0;bottom:0;--bh:clamp(76px,max(28cqh,19cqw),38cqh);--p:max(3.2cqw,calc(var(--bh)*.13));--pw:26cqw;height:var(--bh);padding:var(--p);display:grid;grid-template-columns:var(--pw) minmax(0,1fr) auto;grid-template-rows:minmax(0,1fr) auto;grid-template-areas:"pack txt logo" "pack txt cta";column-gap:var(--p);row-gap:calc(var(--p)*.45);background:linear-gradient(105deg,rgba(255,255,255,.08),rgba(255,255,255,0) 45%,rgba(0,0,0,.12)),${c};box-shadow:inset 0 .12cqw 0 rgba(255,255,255,.25);overflow:visible;transform:translateY(102%)}
.vs.vs-break.r{grid-template-columns:auto minmax(0,1fr) var(--pw);grid-template-areas:"logo txt pack" "cta txt pack"}
/* the band's top edge melts softly into the photo instead of cutting it (short, so the photo stays in view) */
.vs.vs-break::before{content:"";position:absolute;left:0;right:0;bottom:100%;height:4.5cqh;background:linear-gradient(0deg,${c}59,${c}00);pointer-events:none}
.vs-break .vtx{grid-area:txt;position:relative;inset:auto;align-self:stretch;min-height:0;opacity:1}
.vs-break .vside{display:contents}
.vs-break .vside .vlg{grid-area:logo;position:relative;inset:auto;min-height:0;height:100%;align-self:start;justify-self:end;align-items:flex-start}
.vs-break.r .vside .vlg,.vs-break.r .vside .vcta{justify-self:start}
.vs-break .vside .vcta{grid-area:cta;justify-self:end;align-self:end;margin:0;font-size:max(10.5px,calc(var(--bh)*.11));white-space:nowrap;letter-spacing:.05em;padding:.62em 1.2em;max-width:100%}
.vs-break .vlg img{max-width:min(22cqw,calc(var(--bh)*1.3));max-height:min(100%,calc(var(--bh)*.36));width:auto;height:auto}
.vs-break .vlg-tab img{box-sizing:content-box;background:#fff;padding:calc(var(--bh)*.035) calc(var(--bh)*.055);border-radius:calc(var(--bh)*.05)}
.vs-break .vnm{text-transform:none;letter-spacing:-.02em;line-height:1.05;color:${ink};font-size:var(--vfs,calc(var(--bh)*.2));text-shadow:none}
.vs-break .vln{color:${ink};opacity:.85;letter-spacing:.06em;font-size:var(--vfl,calc(var(--bh)*.095));margin-top:.5em}
.vs-break .vcta{background:${ink};color:${c};border-radius:99cqw;box-shadow:0 .3cqw .9cqw rgba(0,0,0,.18)}
.vs-break .vlg-text{color:${ink};font-size:calc(var(--bh)*.17);letter-spacing:.01em}
/* the pack: placed over its own grid column, bottom-anchored, never cropped */
.vs-break .vph-break{position:absolute;left:var(--p);bottom:calc(var(--p)*.55);width:var(--pw);height:min(calc(var(--bh)*1.85),72cqh);padding:0;background:none;overflow:visible;opacity:0;transform:translateY(24%) scale(.94);transform-origin:50% 100%}
.vs-break.r .vph-break{left:auto;right:var(--p)}
.vs-break .vph-break img{object-fit:contain;object-position:50% 100%;filter:drop-shadow(0 1cqw 1.2cqw rgba(0,0,0,.3)) drop-shadow(0 .2cqw .3cqw rgba(0,0,0,.16))}
/* a photo on a plain background stands in an arch of that same colour; any other photo is a framed card */
.vs-break .vph-break.vb-arch{bottom:0;height:min(calc(var(--bh)*1.7),70cqh);padding:calc(var(--bh)*.1) calc(var(--bh)*.08) calc(var(--bh)*.05);background:var(--stage);border-radius:999px 999px 0 0;overflow:hidden;box-shadow:0 0 0 .35cqw rgba(255,255,255,.55),0 1.2cqw 2.6cqw rgba(0,0,0,.3)}
.vs-break .vph-break.vb-arch img{filter:none}
.vs-break .vph-break.vb-card{height:min(calc(var(--bh)*1.5),64cqh);background:#fff;border:.5cqw solid #fff;border-radius:1.6cqw;overflow:hidden;rotate:-2deg;box-shadow:0 1.2cqw 2.6cqw rgba(0,0,0,.34)}
.vs-break.r .vph-break.vb-card{rotate:2deg}
.vs-break .vph-break.vb-card img{object-fit:cover;object-position:50% 50%;filter:none}
.vox-break .vic{top:1cqw;right:1cqw;opacity:0}
.vox-break .vic i{width:max(14px,2.4cqw);height:max(14px,2.4cqw);font-size:max(9px,1.5cqw);line-height:1.5;opacity:.9}
/* narrow photos: the copy stacks beside the pack (declared last, so it wins over the wide rules) */
@container (aspect-ratio < 1.15){
.vs.vs-break{--bh:clamp(104px,max(32cqh,40cqw),46cqh);--p:max(3.2cqw,calc(var(--bh)*.09));--pw:34cqw;grid-template-columns:var(--pw) minmax(0,1fr);grid-template-rows:auto minmax(0,1fr) auto;grid-template-areas:"pack logo" "pack txt" "pack cta"}
.vs.vs-break.r{grid-template-columns:minmax(0,1fr) var(--pw);grid-template-areas:"logo pack" "txt pack" "cta pack"}
.vs-break .vside .vlg{height:calc(var(--bh)*.2)}
.vs-break .vside .vlg,.vs-break .vside .vcta{justify-self:start}}
.vs-break .vtx>*,.vs-break .vside>*{opacity:0}
:host([data-go]) .vs{animation:vsUp .55s cubic-bezier(.2,.8,.2,1) forwards}
:host([data-go]) .vs-break .vph-break{animation:vbRise .8s .3s cubic-bezier(.2,1.1,.35,1) forwards}
:host([data-go]) .vs-break .vnm{animation:vbIn .5s .55s ease-out forwards}
:host([data-go]) .vs-break .vln{animation:vbIn .5s .7s ease-out forwards}
:host([data-go]) .vs-break .vcta{animation:vbIn .5s .85s ease-out forwards}
:host([data-go]) .vs-break .vlg{animation:vbIn .5s .75s ease-out forwards}
:host([data-go]) .vox-break .vic{animation:vFade .4s 1s ease-out forwards}
@keyframes vsUp{to{transform:none}}
@keyframes vFade{to{opacity:1}}
@keyframes vbIn{to{opacity:1}}
@keyframes vbRise{to{opacity:1;transform:none}}
</style>
<div class="vw vox-break" data-vox="break"><div class="vs vs-break${side === "right" ? " r" : ""}">${pack}${text}</div><div class="vic" data-ui><i>i</i><i>&times;</i></div></div>`;
}

// Optical logo size (pure; fitVox and the expandables run the same sums in the page). Logos of different shapes look
// equally big when they cover the same AREA, not the same height: a square mark gets side h, a 5:1 wordmark gets
// h*sqrt(5) wide by h/sqrt(5) tall. Then it is scaled down (never stretched) to fit maxW x maxH. ar = width / height.
export function logoSize(ar, h, maxW, maxH) {
  const r = Math.sqrt(ar > 0 && Number.isFinite(ar) ? ar : 1), w = h * r, hh = h / r, k = Math.min(1, maxW / w, maxH / hh);
  return { w: Math.round(w * k * 10) / 10, h: Math.round(hh * k * 10) / 10 };
}

/** the creative for a layout ("vox-stripe" | "vox-full" | "vox-break") */
export const voxHtml = (layout, o) => layout === "vox-stripe" ? voxStripeHtml(o) : layout === "vox-break" ? voxBreakHtml(o) : voxFullHtml(o);

// Runs inside the page after the unit is placed (self-contained: it is stringified). The client's hard rule: text, logo
// and product are never cut, trimmed or overlapping. Every size starts at least 10 px (legible on a phone); then, in
// this order, until the column fits (name at most two lines, nothing past the column) and the logo, name, line and
// button each lie inside their bar with a 3% safe margin and touch neither each other nor the photo cell:
//   the name shrinks → the logo shrinks (scaled, so its aspect ratio is kept) → the line shrinks, then is dropped →
//   the button's text shrinks. Nothing is ever clipped; whatever still does not fit is reported on the host
//   (data-vox-fit="fail: …"), which the QA geometry check turns into a blocking issue.
/* global getComputedStyle, document, innerWidth, innerHeight, DOMMatrix, DOMRect */
export function fitVox(host) {
  const root = host.shadowRoot; if (!root) return;
  const vw = /** @type {HTMLElement|null} */ (root.querySelector(".vw")); if (!vw) return;
  const unit = vw.offsetWidth / 100 || 1, px10 = 10.1 / unit;   // 1cqw = the unit's width / 100; px10 = 10 px in cqw
  const R = (/** @type {Element} */ el) => el.getBoundingClientRect();
  const ink = (/** @type {Element} */ el) => { const r = document.createRange(); r.selectNodeContents(el); const b = r.getBoundingClientRect(); return b.width ? b : R(el); };
  const fails = [];
  // a cover-filled frame keeps the whole product box inside its cell (with a margin), else it is contained instead
  for (const img of /** @type {HTMLImageElement[]} */ ([...root.querySelectorAll(".vph-cover img")])) {
    const cell = /** @type {HTMLElement} */ (img.parentElement), b = String(img.dataset.box || "").split(",").map(Number);
    const iw = img.naturalWidth, ih = img.naturalHeight, cw = cell.clientWidth, ch = cell.clientHeight;
    let pos = null;
    if (b.length === 4 && b.every(Number.isFinite) && iw > 0 && ih > 0 && cw > 0 && ch > 0) {
      const s = Math.max(cw / iw, ch / ih), DW = iw * s, DH = ih * s, m = Math.min(cw, ch) * 0.04;
      const axis = (/** @type {number} */ D, /** @type {number} */ c, /** @type {number} */ b0, /** @type {number} */ bl) => {
        const over = D - c, a = b0 / 100 * D, z = (b0 + bl) / 100 * D;
        if (over < 0.5) return a >= -0.5 && z <= D + 0.5 ? 50 : null;
        const lo = Math.max(0, (z + m - c) / over), hi = Math.min(1, (a - m) / over);
        if (lo > hi + 1e-9) return null;
        return Math.round(Math.max(lo, Math.min(hi, ((a + z) / 2 - c / 2) / over)) * 1000) / 10;
      };
      const px = axis(DW, cw, b[0], b[2]), py = axis(DH, ch, b[1], b[3]);
      if (px != null && py != null) pos = px + "% " + py + "%";
    }
    if (pos) img.style.objectPosition = pos;
    else { cell.classList.remove("vph-cover"); cell.classList.add("vph-fit"); img.style.objectPosition = ""; delete img.dataset.box; }
  }
  // the frame-break band: the pack's column is as wide as the pack is drawn, and the logo gets its optical size
  for (const vs of /** @type {HTMLElement[]} */ ([...root.querySelectorAll(".vs-break")])) {
    const bh = vs.clientHeight, W = vw.offsetWidth, narrow = vw.offsetWidth / Math.max(1, vw.offsetHeight) < 1.15;
    const pk = /** @type {HTMLElement|null} */ (vs.querySelector(".vph-break.vb-cut")), pim = /** @type {HTMLImageElement|null} */ (pk && pk.querySelector("img"));
    if (pk && pim && pim.naturalWidth > 1 && pim.naturalHeight > 1) {
      const drawn = pk.clientHeight * pim.naturalWidth / pim.naturalHeight;
      vs.style.setProperty("--pw", Math.max(W * 0.12, Math.min(W * (narrow ? 0.34 : 0.3), drawn)).toFixed(1) + "px");
    }
    // a framed photo card takes the photo's own shape: its column is as wide as the card is drawn, and the card is no
    // taller than its width allows — the photo is shown whole, never cropped to fit a fixed box
    const ck = /** @type {HTMLElement|null} */ (vs.querySelector(".vph-break.vb-card")), cim = /** @type {HTMLImageElement|null} */ (ck && ck.querySelector("img"));
    if (ck && cim && cim.naturalWidth > 1 && cim.naturalHeight > 1) {
      const ar = cim.naturalWidth / cim.naturalHeight, bw = parseFloat(getComputedStyle(ck).borderLeftWidth) || 0;
      const maxH = ck.offsetHeight - 2 * bw, iw = Math.min(W * (narrow ? 0.34 : 0.32) - 2 * bw, maxH * ar), ih = iw / ar;
      ck.style.height = (ih + 2 * bw).toFixed(1) + "px";
      vs.style.setProperty("--pw", (iw + 2 * bw).toFixed(1) + "px");
    }
    // a photo on a plain background stands in an arch: a wide photo gets a wider arch (up to a third of the photo), so the
    // product is drawn as large as its shape allows instead of small in the middle of a narrow arch
    const ak = /** @type {HTMLElement|null} */ (vs.querySelector(".vph-break.vb-arch")), aim = /** @type {HTMLImageElement|null} */ (ak && ak.querySelector("img"));
    if (ak && aim && aim.naturalWidth > 1 && aim.naturalHeight > 1) {
      const acs = getComputedStyle(ak), padX = parseFloat(acs.paddingLeft) + parseFloat(acs.paddingRight), padY = parseFloat(acs.paddingTop) + parseFloat(acs.paddingBottom);
      const want = (ak.offsetHeight - padY) * aim.naturalWidth / aim.naturalHeight + padX, cap = W * (narrow ? 0.36 : 0.34);
      vs.style.setProperty("--pw", Math.max(W * 0.12, Math.min(cap, want)).toFixed(1) + "px");
    }
    const box = /** @type {HTMLElement|null} */ (vs.querySelector(".vlg")), li = /** @type {HTMLImageElement|null} */ (box && box.querySelector("img"));
    if (box && li && li.naturalWidth > 1 && li.naturalHeight > 1) {
      const cs = getComputedStyle(li), padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight), padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      const room = narrow ? bh * 0.2 : box.clientHeight || bh * 0.36;
      const maxH = Math.min(bh * 0.36, room) - padY, maxW = Math.min(W * 0.22, bh * 1.3) - padX;
      const r = Math.sqrt(li.naturalWidth / li.naturalHeight), base = bh * (narrow ? 0.2 : 0.3);
      let w = base * r, h = base / r; const k = Math.min(1, maxW / w, maxH / h); w *= k; h *= k;
      Object.assign(li.style, { width: w.toFixed(1) + "px", height: h.toFixed(1) + "px", maxWidth: "none", maxHeight: "none" });
    }
  }
  for (const tx of /** @type {HTMLElement[]} */ ([...root.querySelectorAll(".vtx")])) {
    const bar = /** @type {HTMLElement} */ (tx.parentElement);
    const nm = /** @type {HTMLElement|null} */ (tx.querySelector(".vnm")), ln = /** @type {HTMLElement|null} */ (tx.querySelector(".vln")), cta = /** @type {HTMLElement|null} */ (tx.querySelector(".vcta"));
    const lg = /** @type {HTMLElement|null} */ (bar.querySelector(":scope > .vlg, :scope > .vside > .vlg")), cell = bar.querySelector(":scope > .vph");
    if (!nm) continue;
    const size = (/** @type {HTMLElement|null} */ el) => (el ? parseFloat(getComputedStyle(el).fontSize) / unit : 0);
    const set = (/** @type {string} */ v, /** @type {number} */ f) => tx.style.setProperty(v, f.toFixed(2) + "cqw");
    for (const [v, el] of /** @type {[string, HTMLElement|null][]} */ ([["--vfs", nm], ["--vfl", ln], ["--vfc", cta]])) if (el && size(el) < px10) set(v, px10);
    const lines = (/** @type {HTMLElement} */ el) => el.offsetHeight / (parseFloat(getComputedStyle(el).lineHeight) || 1);
    // centred content overflows both ways and scrollHeight sees only the bottom: the letters are compared with the box too
    // (stricter than the gate's 15% em-box slack, so whatever the fitter accepts the gate accepts too)
    const letters = (/** @type {HTMLElement} */ el) => { const r = ink(el), g = 0.08 * parseFloat(getComputedStyle(el).fontSize); return { top: r.top + g, bottom: r.bottom - g }; };
    const outY = () => { const t = R(tx), a = letters(nm), z = ln && ln.isConnected ? letters(ln) : a; return a.top < t.top - 1 || Math.max(a.bottom, z.bottom) > t.bottom + 1; };
    const over = () => tx.scrollHeight > tx.clientHeight + 1 || tx.scrollWidth > tx.clientWidth + 1 || nm.scrollWidth > nm.clientWidth + 1 || (!!cta && cta.scrollWidth > cta.clientWidth + 1) || lines(nm) > 2.1 || outY();
    const clash = () => {
      const b = R(bar), m = b.width * 0.03, pic = cell ? R(cell) : null;
      const img = lg && lg.querySelector("img");
      // words are measured by their letters: the em-box (ascent + descent) is about 12% of the size taller than them top and bottom
      const glyph = (/** @type {HTMLElement} */ el) => { const r = ink(el), g = 0.12 * parseFloat(getComputedStyle(el).fontSize); return new DOMRect(r.left, r.top + g, r.width, Math.max(1, r.height - 2 * g)); };
      const boxes = /** @type {[string, DOMRect|null][]} */ ([["logo", lg ? (img ? R(img) : glyph(lg)) : null], ["name", glyph(nm)], ["line", ln && ln.isConnected ? glyph(ln) : null], ["button", cta ? R(cta) : null]]).filter((x) => x[1] && x[1].width > 0);
      const inside = (/** @type {DOMRect} */ r) => r.left >= b.left + m - 0.5 && r.right <= b.right - m + 0.5 && r.top >= b.top + m - 0.5 && r.bottom <= b.bottom - m + 0.5;
      const hit = (/** @type {DOMRect} */ a, /** @type {DOMRect} */ c) => Math.min(a.right, c.right) - Math.max(a.left, c.left) > 0.5 && Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top) > 0.5;
      for (let i = 0; i < boxes.length; i++) {
        const [k, r] = /** @type {[string, DOMRect]} */ (boxes[i]);
        if (!inside(r) || (k === "name" && !inside(ink(nm))) || (k === "line" && ln && !inside(ink(ln)))) return `the ${k} is outside the safe margin`;   // the margin is judged on the full letter box, as the QA check does
        if (pic && hit(r, pic)) return `the ${k} overlaps the photo`;
        for (let j = i + 1; j < boxes.length; j++) if (hit(r, /** @type {DOMRect} */ (boxes[j][1]))) return `the ${k} overlaps the ${boxes[j][0]}`;
      }
      return "";
    };
    const bad = () => over() || !!clash();
    for (let f = size(nm); over() && f > Math.max(2.6, px10); f -= 0.2) set("--vfs", Math.max(f - 0.2, px10));
    if (lg) for (let k = 0.95; clash() && k >= 0.5; k -= 0.05) lg.style.scale = k.toFixed(2);   // smaller, never cut or stretched
    if (ln && bad()) { for (let f = size(ln); bad() && f > Math.max(1.7, px10); f -= 0.1) set("--vfl", Math.max(f - 0.1, px10)); if (bad()) ln.remove(); }
    if (cta) for (let f = size(cta); bad() && f > Math.max(1.4, px10); f -= 0.1) set("--vfc", Math.max(f - 0.1, px10));
    if (cta && bad()) {   // a button wider than its column: its words wrap inside the button (never cut), and the name makes room
      Object.assign(cta.style, { whiteSpace: "normal", maxWidth: "100%", textAlign: "center", lineHeight: "1.15" });
      for (let f = size(nm); bad() && f > px10; f -= 0.2) set("--vfs", Math.max(f - 0.2, px10));
    }
    if (bad()) fails.push(clash() || "the copy does not fit its column");
  }
  host.dataset.voxFit = fails.length ? "fail: " + fails.join("; ") : "ok";
}

// Runs inside the page while the unit is recorded (self-contained): the boxes of the bar on screen (the takeover while it
// is shown, else the stripe once it is fully up), in the shape qa.geometryIssues reads. null while a part is moving.
export function voxGeom(host) {
  const root = host && host.shadowRoot; if (!root) return null;
  const vf = /** @type {HTMLElement|null} */ (root.querySelector(".vf")), vs = /** @type {HTMLElement|null} */ (root.querySelector(".vs"));
  const op = (/** @type {Element} */ el) => parseFloat(getComputedStyle(el).opacity);
  const busy = (/** @type {Animation} */ a) => { const t = /** @type {any} */ (a.effect)?.getComputedTiming?.(); return (a.playState === "running" || a.pending) && !!t && t.iterations !== Infinity && Number(a.currentTime ?? 0) < Number(t.endTime ?? 0); };
  if (vf && vf.getAnimations({ subtree: true }).some(busy)) return null;   // the takeover is fading in or collapsing
  if (vs && vs.getAnimations({ subtree: true }).some(busy)) return null;   // the stripe is sliding or fading in
  const bar = vf && op(vf) > 0.95 ? vf : vs; if (!bar) return null;
  const tx = bar.querySelector(".vtx"); if (!tx || op(tx) < 0.95) return null;
  if (bar === vs) { const t = getComputedStyle(vs).transform; if (t && t !== "none" && Math.abs(new DOMMatrix(t).f) > 1) return null; }
  const R = (/** @type {Element} */ el) => { const b = el.getBoundingClientRect(); return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }; };
  const ink = (/** @type {Element} */ el) => { const r = document.createRange(); r.selectNodeContents(el); const b = r.getBoundingClientRect(); return b.width ? { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) } : R(el); };
  const t = (/** @type {string} */ k, /** @type {Element|null} */ el, box = ink) => { if (!el) return null; const cs = getComputedStyle(el); return { k, text: (el.textContent || "").trim(), ...box(el), fs: parseFloat(cs.fontSize), color: cs.color }; };
  const lg = bar.querySelector(":scope > .vlg, :scope > .vside > .vlg"), img = lg && lg.querySelector("img"), cell = bar.querySelector(":scope > .vph");
  // the product on screen: the drawn picture when contained, the AI's product box when cover-filled
  const shown = (/** @type {Element} */ c) => {
    const im = /** @type {HTMLImageElement|null} */ (c.querySelector("img")); if (!im || !im.naturalWidth) return null;
    const b = im.getBoundingClientRect(), cs = getComputedStyle(im), iw = im.naturalWidth, ih = im.naturalHeight;
    const cover = cs.objectFit === "cover", s = cover ? Math.max(b.width / iw, b.height / ih) : Math.min(b.width / iw, b.height / ih);
    const DW = iw * s, DH = ih * s, [ox, oy] = (cs.objectPosition || "50% 50%").split(" ").map((v) => (parseFloat(v) || 0) / 100);
    const x0 = b.x + (b.width - DW) * ox, y0 = b.y + (b.height - DH) * oy;
    const k = cover ? String(im.dataset.box || "").split(",").map(Number) : [0, 0, 100, 100];
    if (k.length !== 4 || !k.every(Number.isFinite)) return { x: +x0.toFixed(1), y: +y0.toFixed(1), w: +DW.toFixed(1), h: +DH.toFixed(1) };   // a cover with no box: the whole frame (so a crop is caught)
    return { x: +(x0 + k[0] / 100 * DW).toFixed(1), y: +(y0 + k[1] / 100 * DH).toFixed(1), w: +(k[2] / 100 * DW).toFixed(1), h: +(k[3] / 100 * DH).toFixed(1) };
  };
  const bgc = String(getComputedStyle(bar).backgroundColor).match(/[\d.]+/g), opaque = bgc && (bgc[3] === undefined || +bgc[3] >= 0.9);
  const panelColour = opaque ? "#" + bgc.slice(0, 3).map((v) => (+v).toString(16).padStart(2, "0")).join("") : "#ffffff";
  return { kind: "vox", bar: bar === vf ? "full" : "stripe", card: R(bar), view: { w: innerWidth, h: innerHeight }, panelColour, fit: host.dataset.voxFit || "",
    texts: [t("headline", tx.querySelector(".vnm")), t("subline", tx.querySelector(".vln")), t("cta", bar.querySelector(".vcta"), R)].filter(Boolean),
    logo: lg ? (img ? R(img) : ink(lg)) : null, picture: cell ? R(cell) : null, productBox: cell ? shown(cell) : null };
}
