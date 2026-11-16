// Expandable ad formats — GumGum-style high-impact inventory
// Formats: In-Screen Expandable Corner, Velocity (scroll-powered), Hang Time (sticky inline), Desktop Skin
// Each format: preview HTML/CSS, interaction logic, and recorder-ready output
//
// Reference: https://gumgum.com/gallery — premium contextual ad formats that earn attention without interrupting

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const hex = (c, d) => (/^#[0-9a-f]{6}$/i.test(String(c || "")) ? c : d);
const lum = (h) => { const n = parseInt(h.slice(1), 16), f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(n >> 16 & 255) + 0.7152 * f(n >> 8 & 255) + 0.0722 * f(n & 255); };
const inkOn = (bg) => (lum(bg) > 0.38 ? "#101828" : "#ffffff");
const mixHex = (a, b, t) => { const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); const x = p(a), y = p(b); return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join(""); };

// Optical logo size, the same rule as the In-Image band (vox.mjs logoSize): a logo covers about the area of a square
// mark h px a side, scaled down (never stretched) to fit maxW x maxH, so wide wordmarks and square marks look equally big.
const logoAttrs = (h, maxW, maxH) => ` data-logo-h="${h}" data-logo-mw="${maxW}" data-logo-mh="${maxH}"`;
export const LOGO_FIT_JS = `(function(){function fit(i){var w=i.naturalWidth,h=i.naturalHeight;if(!(w>1&&h>1))return;var r=Math.sqrt(w/h),b=+i.dataset.logoH,W=b*r,H=b/r,k=Math.min(1,i.dataset.logoMw/W,i.dataset.logoMh/H);i.style.width=(W*k).toFixed(1)+"px";i.style.height=(H*k).toFixed(1)+"px";i.style.objectFit="contain";}document.querySelectorAll("img[data-logo-h]").forEach(function(i){i.complete?fit(i):i.addEventListener("load",function(){fit(i);});});})();`;

export const EXPANDABLE_FORMATS = ["corner", "velocity", "hangtime", "skin"];

/**
 * @typedef {{ brand: string, product?: string, colour?: string, accent?: string, logo?: string, productImage?: string,
 *   headline?: string, subline?: string, cta?: string, ctaUrl?: string, video?: { src?: string, poster?: string },
 *   backgroundImage?: string, fontFamily?: string }} ExpandableInput
 */

// ============================================================================
// 1. IN-SCREEN EXPANDABLE CORNER
// Compact corner unit that expands on hover/click to reveal full creative
// ============================================================================
/**
 * @param {ExpandableInput} o
 * @returns {{ css: string, html: string, js: string }}
 */
export function cornerExpandable(o) {
  const bg = hex(o.colour, "#0b1220"), acc = hex(o.accent, "#2563eb");
  const ink = inkOn(bg), f1 = mixHex(bg, "#ffffff", 0.08), f2 = mixHex(bg, "#000000", 0.15);
  const btnInk = inkOn(acc);
  const ff = o.fontFamily ? `'${o.fontFamily.replace(/[^\w -]/g, "")}',system-ui,sans-serif` : "system-ui,sans-serif";

  const css = `
.exp-corner{position:fixed;right:16px;bottom:16px;z-index:2147483640;font-family:${ff};-webkit-font-smoothing:antialiased}
.exp-corner *{box-sizing:border-box}
.ec-collapsed{width:72px;height:72px;border-radius:50%;background:linear-gradient(135deg,${f1},${bg});box-shadow:0 4px 20px rgba(0,0,0,.35),0 0 0 1px rgba(255,255,255,.08) inset;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:transform .25s cubic-bezier(.2,.8,.2,1),box-shadow .25s;overflow:hidden}
.ec-collapsed:hover{transform:scale(1.08);box-shadow:0 8px 32px rgba(0,0,0,.45),0 0 0 1px rgba(255,255,255,.12) inset}
.ec-collapsed img{width:52px;height:52px;object-fit:contain}
.ec-collapsed .ec-pulse{position:absolute;inset:0;border-radius:50%;border:2px solid ${acc};opacity:0;animation:ecPulse 2s ease-out infinite}
.ec-expanded{position:absolute;right:0;bottom:0;width:340px;background:linear-gradient(165deg,${f1} 0%,${bg} 50%,${f2} 100%);border-radius:16px;box-shadow:0 8px 40px rgba(0,0,0,.5),0 0 0 1px rgba(255,255,255,.06) inset;overflow:hidden;opacity:0;transform:scale(.6) translateY(20px);transform-origin:bottom right;pointer-events:none;transition:opacity .35s,transform .4s cubic-bezier(.2,1.1,.3,1)}
.exp-corner.open .ec-collapsed{opacity:0;pointer-events:none;transform:scale(.5)}
.exp-corner.open .ec-expanded{opacity:1;transform:none;pointer-events:auto}
.ec-close{position:absolute;top:10px;right:10px;width:28px;height:28px;border-radius:50%;border:0;background:rgba(0,0,0,.4);color:#fff;font:500 18px/26px system-ui;cursor:pointer;z-index:2;transition:background .2s}
.ec-close:hover{background:rgba(0,0,0,.6)}
.ec-media{position:relative;width:100%;aspect-ratio:16/9;background:#000}
.ec-media img,.ec-media video{width:100%;height:100%;object-fit:cover}
.ec-body{padding:16px 18px 18px;color:${ink}}
.ec-logo{height:28px;margin-bottom:12px;object-fit:contain;object-position:left}
.ec-headline{margin:0 0 6px;font:700 17px/1.2 ${ff};letter-spacing:-.01em;color:${ink}}
.ec-subline{margin:0 0 14px;font:400 13px/1.45 ${ff};opacity:.8}
.ec-cta{display:inline-flex;align-items:center;gap:6px;padding:10px 20px;border-radius:99px;border:0;background:${acc};color:${btnInk};font:600 13px/1 ${ff};cursor:pointer;transition:transform .2s,box-shadow .2s;box-shadow:0 4px 12px ${acc}44}
.ec-cta:hover{transform:translateY(-2px);box-shadow:0 6px 20px ${acc}55}
.ec-cta svg{width:14px;height:14px}
.ec-tag{position:absolute;top:10px;left:10px;font:500 9px/1 system-ui;letter-spacing:.1em;text-transform:uppercase;color:rgba(255,255,255,.7);background:rgba(0,0,0,.35);padding:4px 8px;border-radius:4px;-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}
@keyframes ecPulse{0%{transform:scale(1);opacity:.6}100%{transform:scale(1.5);opacity:0}}
`;

  const arrow = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 8h10M9 4l4 4-4 4"/></svg>`;
  const media = o.video?.src
    ? `<video src="${esc(o.video.src)}" poster="${esc(o.video.poster || "")}" muted playsinline loop></video>`
    : o.backgroundImage ? `<img src="${esc(o.backgroundImage)}" alt="">` : o.productImage ? `<img src="${esc(o.productImage)}" alt="${esc(o.product || "")}">` : "";

  const html = `
<div class="exp-corner" id="expCorner">
  <div class="ec-collapsed" id="ecToggle">
    ${o.logo ? `<img${logoAttrs(36, 52, 52)} src="${esc(o.logo)}" alt="${esc(o.brand)}">` : `<span style="color:${ink};font:700 11px/1 ${ff};text-align:center">${esc(o.brand)}</span>`}
    <span class="ec-pulse"></span>
  </div>
  <div class="ec-expanded">
    <button class="ec-close" id="ecClose">&times;</button>
    <span class="ec-tag">Ad</span>
    <div class="ec-media">${media}</div>
    <div class="ec-body">
      ${o.logo ? `<img class="ec-logo"${logoAttrs(30, 140, 40)} src="${esc(o.logo)}" alt="${esc(o.brand)}">` : ""}
      ${o.headline ? `<h3 class="ec-headline">${esc(o.headline)}</h3>` : ""}
      ${o.subline ? `<p class="ec-subline">${esc(o.subline)}</p>` : ""}
      ${o.cta ? `<button class="ec-cta">${esc(o.cta)} ${arrow}</button>` : ""}
    </div>
  </div>
</div>`;

  const js = `(function(){
  const wrap=document.getElementById("expCorner"),toggle=document.getElementById("ecToggle"),close=document.getElementById("ecClose");
  const vid=wrap.querySelector("video");
  toggle.onclick=()=>{wrap.classList.add("open");if(vid)vid.play().catch(()=>{});};
  close.onclick=(e)=>{e.stopPropagation();wrap.classList.remove("open");if(vid)vid.pause();};
})();`;

  return { css, html, js };
}

// ============================================================================
// 2. VELOCITY — Scroll-powered animation unit
// Activates and animates as user scrolls through content
// ============================================================================
/**
 * @param {ExpandableInput} o
 * @returns {{ css: string, html: string, js: string }}
 */
export function velocityUnit(o) {
  const bg = hex(o.colour, "#0b1220"), acc = hex(o.accent, "#2563eb");
  const ink = inkOn(bg), f1 = mixHex(bg, "#ffffff", 0.06);
  const btnInk = inkOn(acc);
  const ff = o.fontFamily ? `'${o.fontFamily.replace(/[^\w -]/g, "")}',system-ui,sans-serif` : "system-ui,sans-serif";

  const css = `
.exp-velocity{position:relative;width:100%;margin:32px 0;font-family:${ff};-webkit-font-smoothing:antialiased}
.exp-velocity *{box-sizing:border-box}
.ev-wrap{position:relative;width:100%;max-width:728px;margin:0 auto;border-radius:16px;overflow:hidden;background:linear-gradient(160deg,${f1} 0%,${bg} 100%);box-shadow:0 4px 24px rgba(0,0,0,.25)}
.ev-inner{display:flex;align-items:stretch;min-height:180px;transform:translateY(30px);opacity:0;transition:transform .8s cubic-bezier(.2,.8,.2,1),opacity .6s}
.ev-wrap.in-view .ev-inner{transform:none;opacity:1}
.ev-media{flex:0 0 45%;position:relative;overflow:hidden}
.ev-media img,.ev-media video{width:100%;height:100%;object-fit:cover;transform:scale(1.15);transition:transform 1.2s cubic-bezier(.2,.6,.2,1)}
.ev-wrap.in-view .ev-media img,.ev-wrap.in-view .ev-media video{transform:scale(1)}
.ev-content{flex:1;padding:24px 28px;display:flex;flex-direction:column;justify-content:center;color:${ink}}
.ev-logo{height:26px;margin-bottom:14px;object-fit:contain;object-position:left;opacity:0;transform:translateX(-20px);transition:opacity .5s .2s,transform .6s .2s cubic-bezier(.2,.8,.2,1)}
.ev-wrap.in-view .ev-logo{opacity:1;transform:none}
.ev-headline{margin:0 0 8px;font:700 20px/1.2 ${ff};letter-spacing:-.015em;opacity:0;transform:translateY(15px);transition:opacity .5s .3s,transform .6s .3s cubic-bezier(.2,.8,.2,1)}
.ev-wrap.in-view .ev-headline{opacity:1;transform:none}
.ev-subline{margin:0 0 16px;font:400 13px/1.5 ${ff};opacity:0;transform:translateY(15px);transition:opacity .5s .4s,transform .6s .4s cubic-bezier(.2,.8,.2,1)}
.ev-wrap.in-view .ev-subline{opacity:.85;transform:none}
.ev-cta{display:inline-flex;align-items:center;gap:6px;padding:10px 22px;border-radius:99px;border:0;background:${acc};color:${btnInk};font:600 13px/1 ${ff};cursor:pointer;box-shadow:0 4px 14px ${acc}44;opacity:0;transform:translateY(10px);transition:opacity .5s .5s,transform .6s .5s cubic-bezier(.2,.8,.2,1)}
.ev-wrap.in-view .ev-cta{opacity:1;transform:none}
.ev-cta:hover{box-shadow:0 6px 20px ${acc}66}
.ev-tag{position:absolute;top:12px;left:12px;font:500 9px/1 system-ui;letter-spacing:.1em;text-transform:uppercase;color:rgba(255,255,255,.75);background:rgba(0,0,0,.4);padding:4px 8px;border-radius:4px;z-index:2}
.ev-progress{position:absolute;bottom:0;left:0;height:3px;background:${acc};width:0;transition:width .1s linear}
`;

  const media = o.video?.src
    ? `<video src="${esc(o.video.src)}" poster="${esc(o.video.poster || "")}" muted playsinline loop></video>`
    : o.productImage ? `<img src="${esc(o.productImage)}" alt="${esc(o.product || "")}">` : "";

  const html = `
<div class="exp-velocity" id="expVelocity">
  <div class="ev-wrap" id="evWrap">
    <span class="ev-tag">Ad</span>
    <div class="ev-inner">
      <div class="ev-media">${media}</div>
      <div class="ev-content">
        ${o.logo ? `<img class="ev-logo"${logoAttrs(30, 150, 38)} src="${esc(o.logo)}" alt="${esc(o.brand)}">` : ""}
        ${o.headline ? `<h3 class="ev-headline">${esc(o.headline)}</h3>` : ""}
        ${o.subline ? `<p class="ev-subline">${esc(o.subline)}</p>` : ""}
        ${o.cta ? `<button class="ev-cta">${esc(o.cta)}</button>` : ""}
      </div>
    </div>
    <div class="ev-progress" id="evProgress"></div>
  </div>
</div>`;

  const js = `(function(){
  const wrap=document.getElementById("evWrap"),progress=document.getElementById("evProgress");
  const vid=wrap.querySelector("video");
  const obs=new IntersectionObserver((entries)=>{
    entries.forEach(e=>{
      if(e.isIntersecting){wrap.classList.add("in-view");if(vid)vid.play().catch(()=>{});}
      else{wrap.classList.remove("in-view");if(vid)vid.pause();}
    });
  },{threshold:[0,.25,.5,.75,1]});
  obs.observe(wrap);
  window.addEventListener("scroll",()=>{
    const rect=wrap.getBoundingClientRect(),vh=window.innerHeight;
    const pct=Math.max(0,Math.min(1,(vh-rect.top)/(vh+rect.height)));
    progress.style.width=(pct*100)+"%";
  },{passive:true});
})();`;

  return { css, html, js };
}

// ============================================================================
// 3. HANG TIME — Sticky inline unit with 1000px footprint
// Appears to "hang" as user scrolls, staying visible longer
// ============================================================================
/**
 * @param {ExpandableInput} o
 * @returns {{ css: string, html: string, js: string }}
 */
export function hangTimeUnit(o) {
  const bg = hex(o.colour, "#0b1220"), acc = hex(o.accent, "#2563eb");
  const ink = inkOn(bg), f1 = mixHex(bg, "#ffffff", 0.05), f2 = mixHex(bg, "#000000", 0.12);
  const btnInk = inkOn(acc);
  const ff = o.fontFamily ? `'${o.fontFamily.replace(/[^\w -]/g, "")}',system-ui,sans-serif` : "system-ui,sans-serif";

  const css = `
.exp-hangtime{position:relative;width:100%;height:1000px;margin:40px 0;font-family:${ff};-webkit-font-smoothing:antialiased}
.exp-hangtime *{box-sizing:border-box}
.ht-sticky{position:sticky;top:50%;transform:translateY(-50%);width:100%;max-width:400px;margin:0 auto}
.ht-card{position:relative;aspect-ratio:9/16;border-radius:20px;overflow:hidden;background:linear-gradient(170deg,${f1} 0%,${bg} 45%,${f2} 100%);box-shadow:0 12px 48px rgba(0,0,0,.4),0 0 0 1px rgba(255,255,255,.05) inset}
.ht-media{position:absolute;inset:0}
.ht-media video{width:100%;height:100%;object-fit:cover}
.ht-overlay{position:absolute;inset:0;background:linear-gradient(180deg,transparent 30%,${bg}cc 70%,${bg}f0 100%);display:flex;flex-direction:column;justify-content:flex-end;padding:28px;color:${ink}}
.ht-logo{height:32px;margin-bottom:16px;object-fit:contain;object-position:left;opacity:0;transform:translateY(20px)}
.ht-headline{margin:0 0 10px;font:700 24px/1.15 ${ff};letter-spacing:-.02em;opacity:0;transform:translateY(20px)}
.ht-subline{margin:0 0 20px;font:400 14px/1.5 ${ff};opacity:0;transform:translateY(20px)}
.ht-cta{display:inline-flex;align-items:center;gap:8px;padding:14px 28px;border-radius:99px;border:0;background:${acc};color:${btnInk};font:600 14px/1 ${ff};cursor:pointer;box-shadow:0 6px 20px ${acc}55;opacity:0;transform:translateY(20px);transition:transform .2s,box-shadow .2s}
.ht-cta:hover{transform:translateY(-2px);box-shadow:0 8px 28px ${acc}66}
.ht-tag{position:absolute;top:14px;left:14px;font:500 9px/1 system-ui;letter-spacing:.12em;text-transform:uppercase;color:rgba(255,255,255,.8);background:rgba(0,0,0,.4);padding:5px 10px;border-radius:6px;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
.ht-close{position:absolute;top:14px;right:14px;width:32px;height:32px;border-radius:50%;border:0;background:rgba(0,0,0,.4);color:#fff;font:500 20px/30px system-ui;cursor:pointer;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
.ht-timeline{position:absolute;left:14px;top:50%;height:120px;margin-top:-60px;width:3px;border-radius:2px;background:rgba(255,255,255,.15)}
.ht-timeline i{position:absolute;top:0;left:0;width:100%;background:${acc};border-radius:2px;height:0;transition:height .1s linear}
.ht-card.in-view .ht-logo{opacity:1;transform:none;transition:opacity .6s .1s,transform .7s .1s cubic-bezier(.2,.8,.2,1)}
.ht-card.in-view .ht-headline{opacity:1;transform:none;transition:opacity .6s .2s,transform .7s .2s cubic-bezier(.2,.8,.2,1)}
.ht-card.in-view .ht-subline{opacity:.85;transform:none;transition:opacity .6s .3s,transform .7s .3s cubic-bezier(.2,.8,.2,1)}
.ht-card.in-view .ht-cta{opacity:1;transform:none;transition:opacity .6s .4s,transform .7s .4s cubic-bezier(.2,.8,.2,1)}
`;

  const media = o.video?.src
    ? `<video src="${esc(o.video.src)}" poster="${esc(o.video.poster || "")}" muted playsinline loop></video>`
    : "";

  const html = `
<div class="exp-hangtime" id="expHangtime">
  <div class="ht-sticky">
    <div class="ht-card" id="htCard">
      <div class="ht-media">${media}</div>
      <div class="ht-overlay">
        ${o.logo ? `<img class="ht-logo"${logoAttrs(34, 170, 44)} src="${esc(o.logo)}" alt="${esc(o.brand)}">` : ""}
        ${o.headline ? `<h3 class="ht-headline">${esc(o.headline)}</h3>` : ""}
        ${o.subline ? `<p class="ht-subline">${esc(o.subline)}</p>` : ""}
        ${o.cta ? `<button class="ht-cta">${esc(o.cta)}</button>` : ""}
      </div>
      <span class="ht-tag">Ad</span>
      <button class="ht-close">&times;</button>
      <div class="ht-timeline"><i id="htProgress"></i></div>
    </div>
  </div>
</div>`;

  const js = `(function(){
  const wrap=document.getElementById("expHangtime"),card=document.getElementById("htCard"),prog=document.getElementById("htProgress");
  const vid=card.querySelector("video");
  const obs=new IntersectionObserver((entries)=>{
    entries.forEach(e=>{
      if(e.isIntersecting){card.classList.add("in-view");if(vid)vid.play().catch(()=>{});}
      else{card.classList.remove("in-view");if(vid)vid.pause();}
    });
  },{threshold:.3});
  obs.observe(card);
  window.addEventListener("scroll",()=>{
    const rect=wrap.getBoundingClientRect(),h=wrap.offsetHeight,vh=window.innerHeight;
    const start=vh,end=-h;
    const pct=Math.max(0,Math.min(1,(start-rect.top)/(start-end)));
    prog.style.height=(pct*100)+"%";
  },{passive:true});
  card.querySelector(".ht-close").onclick=()=>wrap.remove();
})();`;

  return { css, html, js };
}

// ============================================================================
// 4. DESKTOP SKIN — Full-page wrapper/background
// Brand surrounds the content area
// ============================================================================
/**
 * @param {ExpandableInput} o
 * @returns {{ css: string, html: string, js: string }}
 */
export function skinUnit(o) {
  const bg = hex(o.colour, "#0b1220"), acc = hex(o.accent, "#2563eb");
  const ink = inkOn(bg);
  const ff = o.fontFamily ? `'${o.fontFamily.replace(/[^\w -]/g, "")}',system-ui,sans-serif` : "system-ui,sans-serif";

  const css = `
.exp-skin{position:fixed;inset:0;z-index:-1;font-family:${ff};-webkit-font-smoothing:antialiased;pointer-events:none}
.exp-skin *{box-sizing:border-box}
.sk-bg{position:absolute;inset:0;background:${o.backgroundImage ? `url("${esc(o.backgroundImage)}") center/cover no-repeat` : `linear-gradient(135deg,${bg} 0%,${mixHex(bg, "#000000", 0.3)} 100%)`}}
.sk-overlay{position:absolute;inset:0;background:radial-gradient(ellipse 60% 50% at 50% 50%,transparent 30%,${bg}88 100%)}
.sk-left,.sk-right{position:absolute;top:50%;width:180px;transform:translateY(-50%);display:flex;flex-direction:column;align-items:center;gap:16px;color:${ink};text-align:center;pointer-events:auto}
.sk-left{left:24px}
.sk-right{right:24px}
.sk-logo{height:48px;object-fit:contain}
.sk-product{max-width:140px;max-height:200px;object-fit:contain;filter:drop-shadow(0 8px 24px rgba(0,0,0,.4))}
.sk-headline{margin:0;font:600 15px/1.3 ${ff};text-shadow:0 2px 8px rgba(0,0,0,.3)}
.sk-cta{display:inline-block;padding:10px 20px;border-radius:99px;background:${acc};color:${inkOn(acc)};font:600 12px/1 ${ff};text-decoration:none;box-shadow:0 4px 16px ${acc}55;transition:transform .2s}
.sk-cta:hover{transform:scale(1.05)}
.sk-tag{position:absolute;top:12px;right:12px;font:500 9px/1 system-ui;letter-spacing:.1em;text-transform:uppercase;color:${ink};opacity:.6}
@media(max-width:1200px){.exp-skin{display:none}}
`;

  const html = `
<div class="exp-skin" id="expSkin">
  <div class="sk-bg"></div>
  <div class="sk-overlay"></div>
  <div class="sk-left">
    ${o.logo ? `<img class="sk-logo"${logoAttrs(50, 220, 64)} src="${esc(o.logo)}" alt="${esc(o.brand)}">` : ""}
    ${o.headline ? `<p class="sk-headline">${esc(o.headline)}</p>` : ""}
  </div>
  <div class="sk-right">
    ${o.productImage ? `<img class="sk-product" src="${esc(o.productImage)}" alt="${esc(o.product || "")}">` : ""}
    ${o.cta && o.ctaUrl ? `<a class="sk-cta" href="${esc(o.ctaUrl)}" target="_blank" rel="noopener sponsored">${esc(o.cta)}</a>` : ""}
  </div>
  <span class="sk-tag">Advertisement</span>
</div>`;

  const js = `(function(){})();`;

  return { css, html, js };
}

// ============================================================================
// Preview page generator — shows all formats on a mock article
// ============================================================================
/**
 * @param {ExpandableInput} o
 * @param {"corner"|"velocity"|"hangtime"|"skin"} format
 */
export function expandablePreview(o, format) {
  const gen = { corner: cornerExpandable, velocity: velocityUnit, hangtime: hangTimeUnit, skin: skinUnit }[format];
  if (!gen) throw new Error(`Unknown expandable format: ${format}`);
  const { css, html, js } = gen(o);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(o.brand)} — ${format} Ad Preview</title>
<style>
*{box-sizing:border-box;margin:0}
body{font-family:Georgia,serif;line-height:1.7;color:#1a1a1a;background:#f8f9fa}
.article{max-width:680px;margin:0 auto;padding:60px 24px;background:#fff;min-height:200vh}
.article h1{font:700 32px/1.2 system-ui,sans-serif;margin-bottom:16px;letter-spacing:-.02em}
.article .meta{font-size:14px;color:#666;margin-bottom:32px}
.article p{margin-bottom:20px;font-size:17px}
.article p.lead{font-size:19px;color:#444}
${css}
</style>
</head>
<body>
<article class="article">
<h1>Sample Article for ${format.charAt(0).toUpperCase() + format.slice(1)} Ad Preview</h1>
<p class="meta">MediaKart Contextual Ad Studio &middot; Demo</p>
<p class="lead">This is a demonstration of the ${format} expandable ad format. Scroll down to see how the ad behaves in context with editorial content.</p>
<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris.</p>
<p>Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident.</p>
${format === "velocity" || format === "hangtime" ? html : ""}
<p>Sed ut perspiciatis unde omnis iste natus error sit voluptatem accusantium doloremque laudantium, totam rem aperiam, eaque ipsa quae ab illo inventore veritatis.</p>
<p>Nemo enim ipsam voluptatem quia voluptas sit aspernatur aut odit aut fugit, sed quia consequuntur magni dolores eos qui ratione voluptatem sequi nesciunt.</p>
<p>Neque porro quisquam est, qui dolorem ipsum quia dolor sit amet, consectetur, adipisci velit, sed quia non numquam eius modi tempora incidunt ut labore.</p>
<p>At vero eos et accusamus et iusto odio dignissimos ducimus qui blanditiis praesentium voluptatum deleniti atque corrupti quos dolores.</p>
<p>Et harum quidem rerum facilis est et expedita distinctio. Nam libero tempore, cum soluta nobis est eligendi optio cumque nihil impedit quo minus id quod maxime placeat facere possimus.</p>
</article>
${format === "corner" || format === "skin" ? html : ""}
<script>${js}
${LOGO_FIT_JS}</script>
</body>
</html>`;
}

export default { cornerExpandable, velocityUnit, hangTimeUnit, skinUnit, expandablePreview, EXPANDABLE_FORMATS };
