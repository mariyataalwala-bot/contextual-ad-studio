// In-Image Studio: type a brand and a product → the product is found online, an in-image creative is built in the
// MediaKart strip style, a relevant article image on a media-plan publisher is chosen, and a phone-view mock video
// of the unit on that article is recorded. Mock previews only: nothing is sent to a publisher or an ad server.
// Every picture keeps the page it came from; every AI decision is kept with its reasons in result.json.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { imageSearch, brandHost, downloadImage } from "./websearch.mjs";
import { officialFinder } from "./official-images.mjs";
import { makeFetcher } from "./fetcher.mjs";
import { parseFeed, notAnArticle } from "./feeds.mjs";
import { analyseUrl } from "./pipeline.mjs";
import { makeReader, withTimeout } from "./reader.mjs";
import { EXTRACT_VERSION } from "./extract.mjs";
import { renderMock, ASSET_URL, articleCopyHtml } from "./mock.mjs";
import { discoverArticles, discoverCampaigns } from "./discover.mjs";
import { stripHtml, fitStrip, STRIP_VERSION, STYLES, styleFontsUrl, styleFontFaces } from "./strip.mjs";
import { storyHtml, STORY_VERSION, MOTIFS, hookFor } from "./story.mjs";
import { voxHtml, fitVox, voxGeom, VOX_LAYOUTS, VOX_VERSION } from "./vox.mjs";
import { withLayout } from "./layout-check.mjs";
import { extractBrief, briefGaps, allowedClaims } from "./creative-brief.mjs";
import { makeConceptBoard, chooseConcept } from "./concept-board.mjs";
import { loadGuideline } from "./brand-guidelines.mjs";
import { sceneHtml, sceneVersion, directorPrompt, deviceFor, endStyle, DIRECTOR_SCHEMA, DIRECTOR_VERSION, DEVICES } from "./director.mjs";
import { norm, sha256 } from "./text.mjs";
import { findBrand, brandBrief, bannedReason, namesBrand, ownNames } from "./brands.mjs";
import { runQa } from "./qa.mjs";

// Why a run must not start (a product that may not be advertised, e.g. infant formula under India's IMS Act), or null
export function studioRefusal(brands, brand, product) {
  const k = brands ? findBrand(brands, brand, product) : null;
  const why = bannedReason(k, product, brand);
  return why ? `${k.name}: ${why}` : null;
}

// How a run ended (result.json "status", the job's "outcome"): success · partial (made, but the chosen article could only
// be read in part — the checks passed on what could be read) · needs_review (a person must decide: fitting articles whose
// text could not be read well enough for the brand-safety check are listed, never placed) · no_match (nothing fits — an
// honest "no" rather than a loose fit) · failed (something broke, or the run went over its time limit)
export const STATUSES = ["success", "partial", "needs_review", "no_match", "failed"];
export class StudioStop extends Error {
  /** @param {string} status one of STATUSES @param {string} message */
  constructor(status, message) { super(message); this.status = status; }
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const STUDIO_PROMPTS = "inimage-prompts.v3";   // v2 (2026-10-29): the AI also picks the story hook; v3: article_safe, decided per article
const WIKI_UA = { "User-Agent": "ContextualAdStudio/1.0 (Mediakart contextual-ad demo tool)" };
const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "brand";

export function loadStudioConfig(dir = path.join(HERE, "..", "config")) {
  const c = JSON.parse(fs.readFileSync(path.join(dir, "inimage-studio.v1.json"), "utf8"));
  if (!c.version || !Array.isArray(c.sections) || !c.sections.length) throw new Error("inimage-studio.v1.json: sections missing");
  for (const s of c.sections) if (!s.id || !s.domain || !s.feeds?.length || !s.formats?.["in-image"]) throw new Error(`inimage-studio.v1.json: section ${s.id || "?"} needs id, domain, feeds and an in-image source`);
  return c;
}

// ---------- logo candidates: Wikimedia Commons files named "<brand> … logo", then the web ----------
async function commonsLogos(brand, fetchImpl) {
  const q = new URLSearchParams({ action: "query", format: "json", generator: "search", gsrnamespace: "6", gsrlimit: "10", gsrsearch: `${brand} logo`, prop: "imageinfo", iiprop: "url|size|mime", iiurlwidth: "600" });
  try {
    const r = await fetchImpl("https://commons.wikimedia.org/w/api.php?" + q, { headers: WIKI_UA, signal: AbortSignal.timeout(10000) });
    const t = await r.text(); if (!r.ok || !t.startsWith("{")) return [];
    const b = brand.toLowerCase().replace(/[^a-z0-9]/g, "");
    return Object.values(JSON.parse(t).query?.pages || {}).sort((x, y) => x.index - y.index)
      .filter((p) => /logo/i.test(p.title) && p.title.toLowerCase().replace(/[^a-z0-9]/g, "").includes(b) && /image\/(png|svg|jpeg)/.test(p.imageinfo?.[0]?.mime || ""))
      .slice(0, 5).map((p) => ({ url: p.imageinfo[0].thumburl, thumb: p.imageinfo[0].thumburl, page: p.imageinfo[0].descriptionurl, host: "commons.wikimedia.org", title: p.title.replace(/^File:/, "") }));
  } catch { return []; }
}

// ---------- article candidates from the media-plan sections (feeds cached for a few minutes) ----------
// Feeds are small XML files meant for readers: a shorter gap between them than between article pages.
export const feedFetcher = (fetchImpl) => makeFetcher({ fetchImpl, gapMs: 600 });
const feedCache = new Map();
export async function sectionItems(studio, fetcher, { now = Date.now() } = {}) {
  const maxAge = studio.feeds.maxAgeDays * 864e5, ttl = studio.feeds.cacheMinutes * 60e3;
  const per = await Promise.all(studio.sections.map(async (sec) => {
    const hit = feedCache.get(sec.id); if (hit && now - hit.t < ttl) return hit.items;
    const items = [];
    for (const f of sec.feeds) {
      try { for (const it of parseFeed((await fetcher.get(f, "application/rss+xml,application/xml,text/xml;q=0.9,*/*;q=0.5")).text)) {
        let host; try { host = new URL(it.url).host; } catch { continue; }
        if (host !== sec.domain || notAnArticle(it.url) || (sec.exclude && new RegExp(sec.exclude).test(it.url)) || (it.published && now - Date.parse(it.published) > maxAge)) continue;
        items.push({ url: it.url, title: norm(it.title || "").replace(/&#\d+;/g, (m) => String.fromCharCode(+m.slice(2, -1))), published: it.published, section: sec.id });
      } } catch { /* a section whose feed is down just adds nothing */ }
    }
    items.sort((a, b) => String(b.published || "").localeCompare(String(a.published || "")));   // newest first
    const out = items.slice(0, studio.feeds.perSection);
    feedCache.set(sec.id, { t: now, items: out });
    return out;
  }));
  const seen = new Set(), all = [];
  for (const x of per.flat()) if (!seen.has(x.url)) { seen.add(x.url); all.push(x); }
  return all;
}

// ---------- older articles on the product's own topic: the publisher's daily sitemaps, kept as a local index ----------
// A sitemap lists every article URL a publisher puts out; Indian Express URLs carry the story's words
// (…/food-wine/easy-noodle-recipes-for-monsoon-10812345/), so a product's topic words find matching stories from the
// last few weeks. Days already read are kept on disk; only today and yesterday are read again (at most every 30 min).
const day = (t) => new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10);   // IST date
export const slugTitle = (url) => decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() || "").replace(/-\d{5,}$/, "").replace(/-/g, " ");
export async function sitemapIndex(sm, fetcher, file, { now = Date.now(), budget = 12 } = {}) {
  let idx = { days: {}, checked: {} }; try { idx = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* first run */ }
  const want = Array.from({ length: sm.days }, (_, i) => day(now - i * 864e5));
  const keep = (u) => sm.paths.some((pre) => u.startsWith(`https://${sm.domain}${pre}`)) && !/\/(live-updates?|liveblog|web-stories?|videos?|photos?)\//.test(u);
  let reads = 0;
  for (const d of want) {   // newest first; a slow first build is spread over several runs (budget per call)
    const fresh = d === want[0] || d === want[1];
    if (idx.days[d] && !(fresh && now - (idx.checked[d] || 0) > 30 * 60e3)) continue;
    if (reads++ >= budget) break;
    const [yyyy, mm, dd] = d.split("-");
    const url = d === want[0] ? sm.today : d === want[1] ? sm.yesterday : sm.daily.replace("{yyyy}", yyyy).replace("{mm}", mm).replace("{dd}", dd);
    try {
      const xml = (await fetcher.get(url, "application/xml,text/xml;q=0.9,*/*;q=0.5")).text;
      idx.days[d] = [...new Set([...xml.matchAll(/<loc>(?:<!\[CDATA\[)?([^<\]]+)/g)].map((m) => m[1].trim()).filter(keep))];
      idx.checked[d] = now;
    } catch { reads = budget; }   // the sitemap is down or refused: stop for now, try again on the next run
  }
  for (const d of Object.keys(idx.days)) if (!want.includes(d)) { delete idx.days[d]; delete idx.checked[d]; }
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(idx));
  return Object.entries(idx.days).flatMap(([d, urls]) => urls.map((url) => ({ url, title: slugTitle(url), published: d, section: sm.id })));
}
// URLs whose words match the product's topic words, most matches first, then newest
export function matchSlugs(entries, words, limit = 80) {
  const phrases = words.map((w) => String(w).toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim());
  const ws = [...new Set([...phrases, ...phrases.flatMap((w) => w.split(" "))].filter((w) => w.length >= 3))];   // a phrase counts double; its words count too
  return entries.map((e) => ({ e, hits: ws.reduce((n, w) => n + (new RegExp(`(^| )${w}( |$)`).test(e.title) ? (w.includes(" ") ? 2 : 1) : 0), 0) }))
    .filter((x) => x.hits > 0).sort((a, b) => b.hits - a.hits || String(b.e.published).localeCompare(String(a.e.published))).slice(0, limit).map((x) => x.e);
}

// Articles that already carry another brand's mock (every result.json in the studio folder that was not withdrawn):
// one article, one advertiser — the same road-trip story must not show IndiGo, Airbnb and Motorola.
const urlKey = (u) => String(u || "").replace(/[#?].*$/, "").replace(/\/$/, "").toLowerCase();
/** The creative devices of the latest ads (newest first), so the creative director does not repeat itself. */
export function recentDevices(root, limit = 4) {
  const seen = [];
  let dirs = []; try { dirs = fs.readdirSync(root).filter((x) => !x.startsWith("_")); } catch { return []; }
  for (const b of dirs) {
    let runs = []; try { runs = fs.readdirSync(path.join(root, b)); } catch { continue; }
    for (const t of runs) {
      try { const r = JSON.parse(fs.readFileSync(path.join(root, b, t, "result.json"), "utf8")); if (!r.error && r.director?.device) seen.push({ at: String(r.createdAt), device: r.director.device }); } catch { /* not a finished ad */ }
    }
  }
  return seen.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit).map((x) => x.device);
}

export function usedArticles(root, brand) {
  const used = new Map(), me = String(brand).trim().toLowerCase();
  let dirs = []; try { dirs = fs.readdirSync(root).filter((x) => !x.startsWith("_")); } catch { return used; }
  for (const b of dirs) {
    let runs = []; try { runs = fs.readdirSync(path.join(root, b)); } catch { continue; }
    for (const t of runs) {
      let r; try { r = JSON.parse(fs.readFileSync(path.join(root, b, t, "result.json"), "utf8")); } catch { continue; }
      const url = r?.placement?.article?.url;
      if (!url || r.error || String(r.brand).trim().toLowerCase() === me) continue;
      const who = `${r.brand} · ${typeof r.product === "string" ? r.product : r.product?.name || ""}`;
      for (const u of [url, r.placement.article.canonical]) if (u) used.set(urlKey(u), who);
    }
  }
  return used;
}

// Which rival names (or the brand's own) a headline or URL title mentions — whole words, case-insensitive
export function rivalMatcher(names) {
  const list = [...new Set(names.flatMap((n) => [String(n).trim(), String(n).trim().replace(/\s+/g, "")]).filter((n) => n.length >= 2))];   // "One Plus" also as "OnePlus"
  const res = list.map((n) => [n, new RegExp(`(^|[^a-z0-9])${n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s-]+")}($|[^a-z0-9])`, "i")]);
  return (text) => { const t = String(text || "").toLowerCase(), hit = res.filter(([, re]) => re.test(t)).map(([n]) => n); return hit.length ? hit : null; };
}

const VERIFY_SCHEMA = { type: "object", properties: {
  ok: { type: "boolean" }, problem: { type: "string", description: "what is wrong with the product PNG, empty if ok" },
  kind: { type: "string", enum: ["cutout", "product_on_background", "lifestyle", "promo_banner", "irrelevant"], description: "what the product picture is" },
  picture_problem: { type: "boolean", description: "true when the problem is in the original picture itself (wrong product, banner or price text, people, other brands), false when only the cut-out went wrong" },
  logo_ok: { type: "boolean" }, logo_problem: { type: "string" },
}, required: ["ok", "problem"] };

// A design's display font, fetched once from Google Fonts into a local cache and then served with the ad from local
// files (publisher pages may block outside fonts). Returns { css, files } for the mock renderer, or null.
export async function styleFonts(style, dir, fetchImpl = globalThis.fetch) {
  const url = styleFontsUrl(style); if (!url) return null;
  const cssFile = path.join(dir, style + ".css"); let css;
  if (fs.existsSync(cssFile)) css = fs.readFileSync(cssFile, "utf8");
  else {
    const r = await fetchImpl(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36" }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return null;
    css = await r.text(); fs.mkdirSync(dir, { recursive: true });
    let k = 0;
    for (const m of [...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.woff2)\)/g)]) {
      const name = `gf-${style}-${k++}.woff2`, f = await fetchImpl(m[1], { signal: AbortSignal.timeout(10000) });
      if (!f.ok) return null;
      fs.writeFileSync(path.join(dir, name), Buffer.from(await f.arrayBuffer())); css = css.replace(m[1], name);
    }
    fs.writeFileSync(cssFile, css);
  }
  const files = {};
  css = css.replace(/url\((gf-[\w-]+\.woff2)\)/g, (_, name) => { files[name] = path.join(dir, name); return `url(${ASSET_URL}${name})`; });
  return { css, files };
}

// A site for another country (the brand's own Estonian or French site, a UK shop): its pictures show that market's
// product, not the one sold in India. Generic endings (.com, .io, .co …) are not judged by their ending.
export const foreignSite = (host) => /\.(?:(?:co|com|org|net|gov|ac)\.)?(?:ee|fr|de|uk|us|au|ca|nz|sg|ae|sa|qa|om|kw|bh|jp|cn|kr|it|es|nl|be|ch|se|no|dk|fi|pl|pt|ie|at|cz|hu|ro|gr|br|mx|ar|cl|za|ng|ke|eg|my|ph|id|th|vn|tr|ru|ua|pk|bd|lk|np|hk|tw|il)$/i.test(String(host || ""));

// ---------- product pictures ----------
// Every product picture found online is classified by the AI: a clean cut-out, the product on a background (a table,
// a plate, a shop photo), a lifestyle photo, a promotional banner (headline, price or offer text) or irrelevant. Only
// pictures that show exactly this product are tried, best kind first; banners and irrelevant pictures never are.
// Lifestyle photos only for food, drinks and services, where the ad shows them as a scene behind the copy.
export const PICTURE_KINDS = ["cutout", "product_on_background", "lifestyle", "promo_banner", "irrelevant"];
// A different variant is not a wrong product (the user: "doesn't matter which variant, just use the brand's product") (Himalaya, Nov 2026: every pack was
// rejected as "another variant" and the ad went out without a product).
const VARIANT_NOTE = "The variant, flavour, size or colour does not matter (the user wants the brand's own product shown, whichever one): any current Indian pack of this brand's product of this type counts as exactly this product — never reject a picture only for being a different variant. It must still be this brand's own product, not another brand, a foreign pack, a banner or a person. ";
export const PICTURE_GUIDE = "cutout (the product alone on a transparent or plain white/single-colour background), product_on_background (the product clearly the main subject on a table, plate, surface or simple setting), lifestyle (a scene where the product is used or served, people or several props around it, or several units or models of the product in one picture — a range or family shot), promo_banner (any headline, offer, price or campaign text over the picture, an ad or web banner, or website / app decoration art: illustrated or 3D-rendered objects, icons, coins or confetti floating on an empty background), irrelevant (not this product)";
const KIND_ORDER = { cutout: 0, product_on_background: 1, lifestyle: 2 };
/** @param {any} pick the AI's answer @param {any[]} thumbs P pictures ({ n, url, … }) @returns {any[]} pictures to try, best first */
export function productCandidates(pick, thumbs, { lifestyleOk = false, max = 6 } = {}) {
  const ranked = [...new Set([pick.packshot, ...(pick.packshot_ranked || [])])].filter(Boolean);
  const pos = (n) => { const i = ranked.indexOf(n); return i < 0 ? 99 : i; };
  const ok = (k) => k in KIND_ORDER && (k !== "lifestyle" || lifestyleOk);
  const list = Array.isArray(pick.pictures) && pick.pictures.length
    ? pick.pictures.filter((p) => p.exact && ok(p.kind)).sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || pos(a.n) - pos(b.n)).map((p) => ({ n: p.n, kind: p.kind }))
    : ranked.map((n) => ({ n, kind: "product_on_background" }));   // an answer without classes: the AI's own ranking
  const seen = new Set(), out = [];
  for (const { n, kind } of list) {
    const x = thumbs.find((t) => t.n === n);
    if (!x || seen.has(x.url)) continue;   // the same address twice is tried once
    seen.add(x.url); out.push({ ...x, kind });
  }
  return out.slice(0, max);
}

/**
 * Tries product pictures in order until one passes the final check — at most maxTries checks in all, never the same address
 * or the same file (bytes) twice. A banner or an unrelated picture goes straight to the next one; any other picture whose
 * cut-out is rejected gets its original photo checked once. Lifestyle pictures
 * are never cut out. Pictures that could not be downloaded are skipped and noted.
 * @param {{ x: any, f: string|null, via?: string, hash?: string }[]} fetched
 * @param {{ prepare: (got: any, mode: "auto"|"photo", i: number) => Promise<any>, check: (got: any, c: any) => Promise<any>, maxTries?: number, outOfTime?: () => boolean }} o
 */
export async function tryProductPictures(fetched, { prepare, check, maxTries = 6, outOfTime = () => false, rank = null }) {
  // optional quality order (smaller = tried earlier; added to the picture's own position, so a tie keeps the AI's order):
  // pictures too small to use go last, true transparent cut-outs a little earlier than flat photos
  if (rank) {
    const keyed = await Promise.all(fetched.map(async (g, i) => ({ g, k: i + (g.f ? await rank(g).catch(() => 0) : 1000) })));
    fetched = keyed.sort((a, b) => a.k - b.k).map((x) => x.g);
  }
  const checks = [], seenUrl = new Set(), seenFile = new Set();
  for (const [i, got] of fetched.entries()) {
    if (checks.filter((c) => c.method).length >= maxTries) { checks.push({ picture: got.x.url, skipped: `not tried: the limit of ${maxTries} checks was reached` }); continue; }
    if (outOfTime()) { checks.push({ picture: got.x.url, skipped: "not tried: the time for this step was used up" }); continue; }
    if (!got.f) { checks.push({ picture: got.x.url, skipped: "could not be downloaded (the address did not return a picture)" }); continue; }
    if (seenUrl.has(got.x.url) || (got.hash && seenFile.has(got.hash))) { checks.push({ picture: got.x.url, skipped: "the same picture was already checked" }); continue; }
    seenUrl.add(got.x.url); if (got.hash) seenFile.add(got.hash);
    for (const mode of /** @type {("auto"|"photo")[]} */ (got.x.kind === "lifestyle" ? ["photo"] : ["auto", "photo"])) {
      if (checks.filter((c) => c.method).length >= maxTries) break;
      const c = await prepare(got, mode, i);
      const v = await check(got, c);
      // a picture too small to use costs no AI check (it does not count against maxTries)
      checks.push({ picture: got.x.url, kind: v.kind || got.x.kind || null, method: v.kind === "low_res" ? null : c.method, ok: !!v.ok, problem: v.problem || "", preview: c.preview || null });
      if (v.ok) return { got, c, v, checks };
      // a banner or an unrelated picture stays wrong whatever is done to it: next picture; anything else rejected as a
      // cut-out gets one more check as its original photo (the cut-out may be what damaged it)
      if (c.method === "photo" || v.kind === "promo_banner" || v.kind === "irrelevant" || v.kind === "low_res") break;
    }
  }
  return { got: null, c: null, v: null, checks };
}

// Why no article was placed, in plain words: how many were checked, the closest ones and what each missed (a strong
// fit that is not brand-safe is named as such, not hidden behind a weaker safe one), and whether article search was on.
/** @param {{ brand: string, product: string, scored: any[], minContext: number, minScore: number, searchOn: boolean }} o */
export function noMatchMessage({ brand, product, scored, minContext, minScore, searchOn }) {
  const seen = new Set(), arts = [];
  for (const c of [...scored].sort((x, y) => (y.v.context_fit || 0) - (x.v.context_fit || 0) || y.score - x.score)) { if (seen.has(c.a.url)) continue; seen.add(c.a.url); arts.push(c); }
  const missed = (c) => !c.v.safe ? `not brand-safe — ${c.v.safe_why || "the safety check failed"}` : c.v.context_fit < minContext ? `only a loose fit (${c.v.context_fit}/10, needs ${minContext})`
    : !c.v.strip_ok ? `the ad would cover the picture's subject — ${c.v.why || ""}` : `the picture does not suit the ad (score ${c.score.toFixed(1)}, needs ${minScore})`;
  const closest = arts.slice(0, 2).map((c) => `“${c.a.headline}” (fit ${c.v.context_fit ?? "?"}/10): ${missed(c).replace(/[.\s]+$/, "")}`).join(" · ");
  return `No article fits ${brand} ${product} right now — ${arts.length} article${arts.length === 1 ? "" : "s"} checked${closest ? `. Closest: ${closest}` : ""}.` +
    (searchOn ? "" : " Article search could not run this time, so only the publishers' latest feeds were checked — try again in a minute.");
}

// The first topic word (or phrase) found in a headline / URL, by word stem ("walking" finds "walk", "recipes" finds
// "recipe"); null when none is there
export function topicHit(text, topics) {
  const toks = String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean);
  const stem = (w) => w.length > 5 ? w.slice(0, Math.max(4, w.length - 3)) : w;
  const has = (w) => toks.some((t) => t === w || (w.length >= 4 && (t.startsWith(stem(w)) || w.startsWith(stem(t)) && t.length >= 4)));
  for (const raw of topics) {
    const ws = String(raw || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(" ").filter((w) => w.length >= 3 && !["and", "the", "for", "with"].includes(w));
    if (ws.length && ws.every(has)) return raw;
  }
  return null;
}

// The button follows what the brand sells — rules in the studio config (copy.ctaRules), checked in order against the
// brand's known category (brand knowledge) and the product, then the AI's category: Shop now / Buy now in most cases,
// Book now for travel, Order now for food delivery, Watch now for streaming … Only when no rule fits does the AI's
// choice stand (which may be "Explore"). Returns { cta, why }.
export function ctaFor({ rules = [], ctas = [], known = null, product = "", aiCategory = "", aiCta = "" }) {
  const tries = [known && [known.category, ...(known.products || []).slice(0, 3), product].join(" | "), [product, aiCategory].join(" | ")].filter(Boolean);
  for (const t of tries) for (const r of rules) { const m = new RegExp(r.match, "i").exec(t); if (m) return { cta: r.cta, why: `"${m[0].trim()}" (${t.split(" | ")[0]}) → ${r.cta}` }; }
  return { cta: ctas.includes(aiCta) ? aiCta : "Shop now", why: "no rule fits — the AI's choice" };
}

// The brand's own recent ads — the reference for the look and voice of the new ad: its official commercials found on
// YouTube (title, channel and a still of each) plus the campaigns and ad look recorded in the brand knowledge.
// The YouTube list is cached for a week per brand + product.
export async function recentAdsRef(brand, product, { findAds = null, known = null, cacheFile = null, timeoutMs = 20000 } = {}) {
  const key = `${brand}|${product}`.toLowerCase().replace(/[^a-z0-9|]/g, "");
  let cache = {}; try { cache = cacheFile ? JSON.parse(fs.readFileSync(cacheFile, "utf8")) : {}; } catch { /* first use */ }
  let ads = cache[key] && Date.now() - cache[key].t < 7 * 864e5 ? cache[key].ads : null;
  if (!ads && findAds) {
    let t; ads = await Promise.race([findAds({ brand, product }), new Promise((ok) => { t = setTimeout(() => ok(null), timeoutMs); })]).catch(() => null).finally(() => clearTimeout(t));
    ads = ads && ads.filter((a) => a && a.id).slice(0, 6).map((a) => ({ id: a.id, title: a.title || "", channel: a.channel || null, url: `https://www.youtube.com/watch?v=${a.id}`, still: `https://i.ytimg.com/vi/${a.id}/hqdefault.jpg` }));
    if (ads && cacheFile) { cache[key] = { t: Date.now(), ads }; try { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(cache)); } catch { /* cache only */ } }
  }
  return { ads: ads || [], campaigns: (known?.campaigns || []).slice(0, 4), adLook: known?.adLook || null };
}

const TOPIC_SCHEMA = { type: "object", properties: { words: { type: "array", items: { type: "string" } }, competitors: { type: "array", items: { type: "string" } } }, required: ["words"] };

// ---------- AI prompts (versioned: STUDIO_PROMPTS) ----------
export const PICK_SCHEMA = { type: "object", properties: {
  packshot: { type: "integer", description: "number of the best product picture, 0 if none is acceptable" },
  packshot_ranked: { type: "array", items: { type: "integer" }, description: "every acceptable product picture, best first (up to 6)" },
  pictures: { type: "array", description: "every P picture, classified", items: { type: "object", properties: {
    n: { type: "integer" }, kind: { type: "string", enum: PICTURE_KINDS }, exact: { type: "boolean", description: "it shows exactly this product (brand, variant, current Indian pack)" } }, required: ["n", "kind", "exact"] } },
  packshot_why: { type: "string", description: "what the chosen picture shows (brand, exact variant, pack design, market) and why the others were rejected" },
  product_name: { type: "string" },
  is_service: { type: "boolean", description: "true for a service / app / place (travel, stays, delivery, banking) rather than a physical product" },
  logo: { type: "integer", description: "number of the logo candidate that is this brand's real logo, 0 if none" },
  logo_why: { type: "string" },
  brand_colour: { type: "string", description: "the brand's main colour as #rrggbb" },
  accent_colour: { type: "string", description: "a second brand colour as #rrggbb that contrasts with brand_colour and with the product's pack" },
  style: { type: "string", enum: STYLES, description: "the ad design that suits this brand and product" },
  motif: { type: "string", enum: ["none", "bubbles", "steam", "sparkle", "speed", "flight", "pin"] },
  hook: { type: "string", enum: MOTIFS },
}, required: ["style", "motif", "accent_colour", "packshot", "packshot_ranked", "pictures", "packshot_why", "product_name", "is_service", "logo", "logo_why", "brand_colour"] };

const PLAN_SCHEMA = (ctas) => ({ type: "object", properties: {
  category: { type: "string" },
  audience: { type: "string" },
  contexts: { type: "array", items: { type: "string" } },
  avoid: { type: "array", items: { type: "string" } },
  competitors: { type: "array", items: { type: "string" }, description: "rival brands AND their product line names (e.g. Apple, iPhone, Samsung, Galaxy, Google, Pixel)" },
  headline: { type: "string" }, subline: { type: "string" }, cta: { type: "string", enum: ctas },
  shortlist: { type: "array", items: { type: "object", properties: { n: { type: "integer" }, why: { type: "string" } }, required: ["n", "why"] } },
}, required: ["category", "audience", "contexts", "avoid", "competitors", "headline", "subline", "cta", "shortlist"] });

// "Place anyway (I approve)": the only refusals a person may override, for one article and picture they choose
export const OVERRIDE_KINDS = ["celebrity", "rival"];
export const OVERRIDE_LABEL = "manually approved: celebrity / rival context";
/** a candidate refused ONLY for celebrity / rival context (every other check passed) — the one a person may approve */
export const overridable = (c, { minScore = 0, minContext = 0 } = {}) => {
  const k = c?.v?.refusal_kinds;
  return !!c && c.v.safe === false && Array.isArray(k) && k.length > 0 && k.every((x) => OVERRIDE_KINDS.includes(x)) && c.score >= minScore && c.v.context_fit >= minContext;
};
/** the offer shown on the card of a no_match run: the closest overridable candidate */
export function overrideOffer(scored, opts) {
  const c = [...scored].sort((x, y) => y.score - x.score).find((x) => overridable(x, opts));
  return c ? { article: c.a.url, image: c.im.finalUrl || c.im.src, headline: c.a.headline, section: c.s?.section || null, reasons: [...new Set(c.v.refusal_kinds)], why: c.v.safe_why || "" } : null;
}
const FINAL_SCHEMA = { type: "object", properties: {
  candidates: { type: "array", items: { type: "object", properties: {
    k: { type: "integer" }, context_fit: { type: "integer", description: "0-10: 9-10 the article is about this product's category or its main use; 6-8 closely related; 0-5 only a loose link" },
    image_fit: { type: "integer", description: "0-10: the picture's scene suits this product" },
    safe: { type: "boolean" }, safe_why: { type: "string" },
    article_safe: { type: "boolean", description: "the ARTICLE itself (its topic and text, whatever the picture) is a safe, positive place for this product — false when it warns about, questions or is negative about this kind of product, or is about illness, risks or diet restrictions tied to it; the same answer for every picture of the same article" },
    strip_ok: { type: "boolean", description: "the bottom 46% of the picture can be covered without hiding the main subject's face or key text" },
    clear_side: { type: "string", enum: ["left", "right", "both", "none"], description: "which lower corner (the bottom 60% of the left or right third) holds no face, person's head or key subject — where a product could rise from the ad's bottom band" },
    refusal_kinds: { type: "array", items: { type: "string", enum: OVERRIDE_KINDS.concat(["tragedy", "crime", "illness", "negative_product", "children", "avoid", "other"]) }, description: "when safe is false: every reason, as kinds (celebrity = a recognisable celebrity or politician, endorsement risk; rival = a competitor's product, logo or brand named). Empty when safe" },
    face_zone: { type: "string", enum: ["none", "top", "middle", "bottom"], description: "where the main person's face sits in the picture, by vertical thirds (none if no face)" },
    why: { type: "string" },
  }, required: ["k", "context_fit", "image_fit", "safe", "safe_why", "article_safe", "strip_ok", "why"] } },
}, required: ["candidates"] };

// Bing's own copy of a search result at a larger size (used when the picture's site refuses the download)
export const bingLarge = (thumb, size) => /^https:\/\/[\w.]*bing\.(net|com)\/th/.test(thumb || "") ? thumb.replace(/&(w|h|c)=\d+/g, "") + `&w=${size}&h=${size}&c=7` : null;
// what the user typed, replaced by the product's real name found online (the brand prefix left off): copy must name the real product
const reEsc = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Only a real product name replaces the typed words — whole words only — never the bare brand ("food" must not
// become "Zomato" in "Order fresh food on Zomato").
export const withRealName = (text, typed, found, brand) => {
  const real = String(found || "").replace(new RegExp(`^${reEsc(brand)}\\s*`, "i"), "").trim();
  if (!real || String(text).toLowerCase().includes(real.toLowerCase()) || real.split(/\s+/).length > 5 || /^(explore|discover|shop|buy|order|try|get|taste|enjoy|see|find|new|various)\b/i.test(real) || !typed || String(found).toLowerCase() === String(typed).toLowerCase() || real.toLowerCase() === String(brand).toLowerCase()) return text;
  if (String(text).toLowerCase().includes(real.toLowerCase())) return text;   // already names the real product: nothing to swap in
  return String(text).replace(new RegExp(`(^|[^\\w])${reEsc(typed)}(?=$|[^\\w])`, "ig"), (_, pre) => pre + real);
};
// copy kept to about n words without cutting a phrase in half: up to two extra words are allowed (the strip fits text
// by size); a longer line is shortened and never left ending on "for", "your", "the" …
export const words = (s, n) => {
  const t = String(s || "").trim().split(/\s+/).filter(Boolean);
  if (t.length <= n + 2) return t.join(" ");
  const cut = t.slice(0, n);
  while (cut.length > 2 && /^(for|every|the|a|an|and|or|with|your|to|of|in|on|at|by|from|our|its|is|are)$/i.test(cut.at(-1).replace(/[^a-z]/gi, ""))) cut.pop();
  return cut.join(" ");
};

/**
 * @param {{ brand: string, product: string, discovery?: { fc: any, campaigns?: (brand: string) => Promise<any> }|null, recentAds?: ((q: { brand: string, product?: string }) => Promise<any[]>)|null, offer?: string, briefText?: string, productImage?: string, productThumb?: string, override?: any, campaign?: any, style?: string, brands?: any, clientAd?: { file: string, type: "image"|"video", name?: string, seconds?: number }|null, workDir: string, indexDir?: string, studio: any, cfg: any, store: any,
 *   ask: Function, fetchImpl?: any, py: (args: string[]) => Promise<string>, ffmpeg: (args: string[]) => Promise<any>, chromium?: any, firecrawl?: { key: string }|null, productFile?: string|null,
 *   signal?: AbortSignal, say?: (pct: number, stage: string, msg?: string) => void, qa?: boolean, compact?: boolean }} o
 */
export async function makeInImage(o) {
  const { brand, product, studio, cfg, store, ask, py, ffmpeg, workDir } = o;
  // "Place anyway (I approve)": one article + picture the user approved despite celebrity / rival context. Only those two
  // refusals are skipped; the creative is the bottom stripe only (never the takeover), so it cannot cover a face above it
  const ov = o.override?.article && o.override?.image ? o.override : null;
  const layoutName = ov ? "vox-stripe" : studio.creative.layout;
  const fetchImpl = o.fetchImpl || globalThis.fetch;
  // every progress step first checks the app's time limit, so a stopped run ends at its next step instead of running on
  const say = (pct, stage, msg) => { if (o.signal?.aborted) throw new StudioStop("failed", "Stopped: the run went over its time limit."); (o.say || (() => {}))(pct, stage, msg); };
  const offer = String(o.offer || "").trim();
  const cand = path.join(workDir, "candidates"); fs.mkdirSync(cand, { recursive: true });
  const fetcher = makeFetcher({ fetchImpl, gapMs: 1000 }), feeds = feedFetcher(fetchImpl);   // a handful of article pages, a second apart per site
  const t0 = Date.now(), timing = {};
  // a second round of articles gets extra seconds of its own: a no-match after one set of articles is worse than a slower ad
  let extraSeconds = 0; const budget = () => studio.budgetSeconds + extraSeconds;
  const lap = (k) => { timing[k] = +((Date.now() - t0) / 1000).toFixed(1); };
  // every AI step must leave time for the rest (the recording needs ~30 s): when Gemini is overloaded the run stops
  // with a clear message inside the 2-minute budget instead of waiting on busy models
  const timed = (p, reserveMs) => { let t; const left = budget() * 1000 - (Date.now() - t0) - reserveMs;
    return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(left < 20000 ? "This ad ran out of time waiting for the AI (Gemini), which is slow or overloaded right now. Try again in a minute." : "The AI (Gemini) is overloaded right now and did not answer in time. Try again in a minute.")), Math.max(8000, left)); })]).finally(() => clearTimeout(t)); };
  /** @type {Record<string, any>} */
  const result = { version: studio.version, prompts: STUDIO_PROMPTS, strip: STRIP_VERSION, brand, product, offer: offer || null, mock: true,
    label: "MOCK — not a live placement. Nothing was served.", createdAt: new Date().toISOString() };

  // what MediaKart knows about this brand (brands.v2.json): official sites, colours, design, rivals, sister brands
  const known = o.brands ? findBrand(o.brands, brand, product) : null, brief = brandBrief(known);
  const refusal = studioRefusal(o.brands, brand, product);
  if (refusal) throw new Error(refusal);
  // "the brand's own news": its names, sub-brands and sister brands; an everyday-word name (Yatra, Galaxy, boAt …)
  // counts only next to one of its product words (so "Char Dham Yatra" stories stay available to Yatra)
  const ownNews = (t) => known ? namesBrand(known, t) : !!rivalMatcher([brand])(t);
  if (known) result.brandProfile = { id: known.id, name: known.name, sub: known.sub, category: known.category };
  const official = (h) => !!h && (brandHost(h, brand) || (known?.domains || []).some((d) => { const x = d.replace(/^www\./, ""); return h === x || h.endsWith("." + x); }));
  const client = o.clientAd || null;   // the client's own creative (image or video file): placed as it is, nothing is generated
  // the campaign brief, understood before anything is made: the client's own brief text when given (claims and
  // disclaimers only from it), else brand knowledge and the guideline, each field marked with its source
  const briefP = client ? null : extractBrief({ brand, product, briefText: o.briefText || "", ask, known, guideline: (() => { try { return loadGuideline(brand); } catch { return null; } })(),
    placement: { platform: "In-Image on news articles, phone, plays muted", aspect: "the article photo's (landscape, about 16:9)" } }).catch(() => null);
  if (client) result.creative = { source: "client", file: path.basename(client.file), type: client.type, name: client.name || null };
  try {
    // 1) product pictures, logo candidates and the latest articles — all at once
    say(4, "search", `Searching online for ${brand} ${product}…`);
    // the brand's recent campaigns, verified on dated trade-press pages (Firecrawl Search), in parallel with everything else
    const disc = studio.discovery || {}, fc = o.discovery?.fc || null;
    const campP = fc?.enabled && !client && o.discovery?.campaigns ? o.discovery.campaigns(brand).then((c) => c || { verified: [], unverified: [], excluded: [], flags: ["campaign discovery gave no answer"] })
      : fc?.enabled && !client
      ? withTimeout(discoverCampaigns({ brand, product, aliases: known?.aliases || [], months: disc.campaignMonths || 12, fc, tradePress: disc.tradePress || [], maxRead: disc.maxCampaignReads || 6,
          reader: makeReader({ fetcher, py, firecrawl: null, fetchImpl, timeoutMs: 15000, tmpDir: path.join(store.root, "tmp", "read") }) }), 25000, "Campaign discovery").catch((e) => ({ verified: [], unverified: [], excluded: [], flags: ["campaign discovery stopped: " + e.message] }))
      : Promise.resolve(null);
    const refP = client ? Promise.resolve({ ads: [], campaigns: [], adLook: null }) : recentAdsRef(brand, product, { findAds: o.recentAds || null, known, cacheFile: path.join(o.indexDir || path.join(workDir, "..", ".."), "_index", "recentads.json") });
    const topicP = ask("You help find articles for contextual ads.",
      `Brand: ${brand}. Product: ${product}.\n${brief ? brief + "\n" : ""}Give 15-25 lowercase single words (a few two-word phrases at most) that would appear in the web address of a news or lifestyle article that is a natural place for this ad — the product type, how and where it is used, occasions, activities, dishes, places (e.g. for running shoes: running, marathon, jogging, walking, workout, fitness, steps, cardio, sneakers; for instant noodles: noodles, recipe, snack, ramen, hostel, monsoon, chai, breakfast). Never the brand name or competitor names.\nAlso competitors: 8-20 rival brands of ${brand} for this product and their product line names (e.g. for a phone: Apple, iPhone, Samsung, Galaxy, Google, Pixel, OnePlus, Xiaomi, Redmi, Vivo, Oppo, Realme).`,
      TOPIC_SCHEMA, [], "medium").catch(() => ({ words: [], competitors: [] }));
    // official product images first: the brand's own site (site: search on its known domain), then the rest
    const offHost = String((known?.domains || [])[0] || "").replace(/^https?:\/\//, "").split("/")[0];
    const [webOff, web, webClear, webIn, commons, webLogos, feedItems, older] = await Promise.all([
      // the brand's own sitemaps first (no search engine); the site: search only when they give nothing
      client ? [] : officialFinder(o)({ brand, product, domains: known?.domains }).then((r) => r.length || !offHost ? [...r] : imageSearch(`${brand} ${product} site:${offHost}`, { fetchImpl })).catch(() => []),
      client ? [] : imageSearch(`${brand} ${product}`, { fetchImpl }).catch(() => []),
      client ? [] : imageSearch(`${brand} ${product}`, { fetchImpl, transparent: true }).catch(() => []),
      client ? [] : imageSearch(`${brand} ${product} India`, { fetchImpl }).catch(() => []),
      client ? [] : commonsLogos(brand, fetchImpl),
      client ? [] : imageSearch(`${brand} logo png`, { fetchImpl }).catch(() => []),   // "png" steers the search to logo files (plain "Bata logo" finds Hindi "beta" photos)
      sectionItems(studio, feeds),
      Promise.all((studio.sitemaps || []).map((sm) => sitemapIndex(sm, feeds, path.join(o.indexDir || path.join(workDir, "..", ".."), "_index", sm.id + ".json")).catch(() => []))).then((x) => x.flat()),
    ]);
    const topic = await timed(topicP, 95000).catch(() => ({ words: [], competitors: [] }));   // a slow answer never holds the run
    const seenUrl = new Set(feedItems.map((x) => x.url));
    const taken = usedArticles(o.indexDir || path.join(workDir, "..", ".."), brand);
    const topicWords = [...new Set([...(topic.words || []), ...(known?.topics || [])])];
    const early0 = rivalMatcher([...(topic.competitors || []), ...(known?.competitors || [])]), early = (t) => early0(t) || (ownNews(t) ? ["the brand itself"] : null);
    // Firecrawl Search across the media-plan publishers (older and wider than the feeds); the article checks below read them
    const pubsForSearch = [...studio.sections, ...(studio.sitemaps || [])].map((p) => ({ domain: p.domain, id: p.id }));
    const found = fc?.enabled && !client
      ? await withTimeout(discoverArticles({ brand, product, topics: topicWords, rivals: early0, ownNews, publishers: pubsForSearch, days: disc.articleDays || 45, perPublisher: disc.perPublisher || 3, fc, searchOnly: true }), 20000, "Article search").catch((e) => ({ found: [], queries: [], excluded: [], flags: ["article search stopped: " + e.message] }))
      : null;
    result.discovery = found ? { queries: found.queries, found: (found.found || []).length, excluded: found.excluded.length, flags: found.flags } : { flags: ["Firecrawl key not set — search-based discovery is off (feeds and sitemaps used)"] };
    const searched = (found?.found || []).filter((x) => !seenUrl.has(x.url)).map((x) => ({ url: x.url, title: x.title, published: null, section: x.publisher, via: "search" }));
    const all = [...feedItems, ...searched, ...matchSlugs(older.filter((x) => !seenUrl.has(x.url) && !searched.some((y) => urlKey(y.url) === urlKey(x.url))), topicWords)];
    // speed and focus: rival headlines out before any AI reads the list, topic matches first, at most studio.listMax lines
    const hits = new Set([...matchSlugs(all, topicWords, 1e9).map((x) => x.url), ...searched.map((x) => x.url)]);
    const items = all.filter((x) => !taken.has(urlKey(x.url)) && !early(x.title)).sort((a, b) => Number(hits.has(b.url)) - Number(hits.has(a.url))).slice(0, o.compact ? Math.min(studio.listMax, 70) : studio.listMax);
    result.articlesTakenByOtherBrands = all.filter((x) => taken.has(urlKey(x.url))).map((x) => ({ url: x.url, title: x.title, usedBy: taken.get(urlKey(x.url)) }));
    result.topicWords = topicWords;
    lap("search");
    // the product as sold in India: the brand's own sites first, then Indian shops, then the rest; shops abroad never
    // (a US 20 fl oz Sprite bottle or a German page is not the product Indian readers buy)
    const shop = (list, h) => list.some((d) => h === d || h.endsWith("." + d));
    // stock libraries (watermarked previews, not the brand's own images) are never used
    const STOCK = /(^|\.)(shutterstock|alamy|istockphoto|gettyimages|dreamstime|123rf|depositphotos|freepik|stock\.adobe|vecteezy|pexels|unsplash|pixabay)\./i;
    const where = (h) => shop(studio.product.foreignShops, h) || foreignSite(h) || STOCK.test(h) ? -1 : official(h) ? 3 : /(^|\.)(press|media|newsroom)\./.test(h) && brandHost(h, brand) ? 2.5 : shop(studio.product.indianShops, h) || /\.in$/.test(h) ? 2 : 0;
    const seen = new Set(), products = [];
    const ranked = [...webOff, ...web, ...webIn, ...webClear].map((x, i) => ({ x, i, w: where(x.host) })).filter((r) => r.w >= 0).sort((a, b) => b.w - a.w || a.i - b.i).map((r) => r.x);
    for (const x of ranked) if (!seen.has(x.url) && x.thumb) { seen.add(x.url); products.push(x); }
    result.productSearch = { found: webOff.length + web.length + webIn.length + webClear.length, official: webOff.length, kept: products.length, foreignShopsLeftOut: [...webOff, ...web, ...webIn, ...webClear].filter((x) => where(x.host) < 0).length };
    // the official logo file found in the brand research comes first; the web results stay as fallbacks (the AI pick and
    // the PNG check still apply to it)
    const researched = known?.logo?.png ? [{ url: known.logo.png, thumb: known.logo.png, page: known.logo.file || known.logo.png, host: "upload.wikimedia.org", title: `${known.name} official logo (MediaKart brand knowledge)` }] : [];
    const logos = [...researched, ...webLogos.filter((x) => x.thumb).slice(0, 5), ...commons.slice(0, 3)].slice(0, 8);
    const ownPhoto = !!(String(o.productImage || "").trim() || o.productFile);   // the user's own photo: the run does not need the web search
    if (!client && !products.length && !ownPhoto) throw new StudioStop("no_match", `No pictures of “${brand} ${product}” were found online. Check the spelling, or add a word (e.g. the product type).`);
    if (!all.length) throw new Error("None of the media-plan publisher feeds answered just now. Try again in a minute.");
    say(12, "search", `${client ? "Client's ad: " + (client.name || "uploaded file") + " · " : `${products.length} product picture(s), ${logos.length} logo candidate(s), `}${items.length} recent articles from ${new Set(items.map((i) => i.section)).size} sections (${items.filter((x) => hits.has(x.url)).length} of them matched by topic: ${(topic.words || []).slice(0, 6).join(", ")}…).`);

    // small copies for the AI (JPEG / PNG only: a WebP — Wikimedia serves logos that way — is converted, not dropped)
    const thumbs = async (list, pre, n = 8) => (await Promise.all(list.slice(0, n).map(async (x, i) => {
      let f = await downloadImage(x.thumb, path.join(cand, `${pre}${i + 1}`), { fetchImpl, fs }).catch(() => null);
      if (f && f.endsWith(".webp")) { const png = f.replace(/\.webp$/, ".png"); f = await ffmpeg(["-loglevel", "error", "-y", "-i", f, png]).then(() => png, () => null); }
      return f && /\.(jpg|png)$/.test(f) ? { ...x, file: f, n: i + 1 } : null; }))).filter(Boolean);
    let [pThumbs, lThumbs] = client ? [[], []] : await Promise.all([thumbs(products, "p", o.compact ? 4 : 10), thumbs(logos, "l", o.compact ? 3 : 8)]);
    // the image host sometimes refuses a burst of parallel requests: one calmer retry, a few at a time
    const calm = async (list, pre, n) => { const out = []; for (let i = 0; i < Math.min(n, list.length); i += 3) out.push(...await thumbs(list.slice(i, i + 3).map((x, j) => ({ ...x, _i: i + j })), pre + "r" + i + "_", 3)); return out.map((x, k) => ({ ...x, n: k + 1 })); };
    if (!client && !pThumbs.length && products.length) pThumbs = await calm(products, "p", 10);
    if (!client && !lThumbs.length && logos.length) lThumbs = await calm(logos, "l", 8);
    if (!client && !pThumbs.length && !ownPhoto) throw new Error("The product pictures found online could not be downloaded just now (the image host refused). Try again in a minute.");

    // 2) AI: the packshot + logo (vision) and the plan — copy, targeting, article shortlist (text) — in parallel
    const ref = await refP;
    const camp = await campP;
    if (camp) { ref.verifiedCampaigns = camp.verified; ref.unverifiedCampaigns = camp.unverified; ref.campaignFlags = camp.flags; }
    result.recentAds = ref;
    // video / TV-ad frames are never used as imagery (brands do not accept screenshots of their ads): only when
    // creative.videoFrames is explicitly true (off in the config and by default) is a frame taken
    const voxLayout = !client && VOX_LAYOUTS.includes(layoutName);
    const campaignP = voxLayout && studio.creative?.videoFrames === true && o.campaign && ref.ads?.length
      ? o.campaign({ ads: ref.ads, dir: path.join(workDir, "campaign"), ffmpeg, ask, brand, product }).catch((e) => { result.campaignProblem = String(e.message).slice(0, 200); return null; })
      : Promise.resolve(null);
    const stills = (await Promise.all(ref.ads.slice(0, 4).map(async (a, i) => { const f = await downloadImage(a.still, path.join(cand, `r${i + 1}`), { fetchImpl, fs }).catch(() => null); return f && /\.(jpg|png)$/.test(f) ? { ...a, file: f, n: i + 1 } : null; }))).filter(Boolean);
    const refLine = ref.ads.length || ref.campaigns.length || ref.adLook || ref.verifiedCampaigns?.length
      ? `The brand's recent ads (the reference for colours, style and voice — the new ad should look and sound like this brand's current advertising):${ref.adLook ? `\n- Ad look: ${ref.adLook}` : ""}${ref.verifiedCampaigns?.length ? `\n- Recent campaigns (verified on dated trade-press pages): ${ref.verifiedCampaigns.slice(0, 4).map((c) => `"${c.title}" (${c.date.slice(0, 10)}): ${c.evidence}`).join(" | ")}` : ""}${ref.campaigns.length ? `\n- Campaigns: ${ref.campaigns.map((c) => `"${c.name}"${c.year ? ` (${c.year})` : ""}`).join("; ")}` : ""}${ref.ads.length ? `\n- Recent commercials on YouTube: ${ref.ads.map((a) => `"${a.title}"`).join("; ")}` : ""}\n`
      : "";
    say(16, "understand", client ? "Planning where the ad fits best…" : "Choosing the product photo, logo and style, and writing the copy…");
    const list = items.map((x, i) => `${i + 1}. [${x.section}] ${x.title}`).join("\n");
    const pickP = client ? Promise.resolve({ packshot: 0, packshot_ranked: [], packshot_why: "client's own ad", product_name: product, is_service: false, logo: 0, logo_why: "", brand_colour: "", accent_colour: "", style: "bold", motif: "none", hook: "bokeh" }) : ask(
      "You prepare assets for a display ad. You only choose among the pictures shown; you never describe a picture you were not shown.",
      `Brand: ${brand}\nProduct: ${product}\n${brief ? brief + "\n" : ""}\nP pictures are product photos found online, with the page they are on. L pictures are logo candidates.\n` +
      `1. packshot: the number of the P picture that shows EXACTLY this product as sold in India today. Check, on the pack or item itself: the brand; the exact variant asked for (e.g. "Zero Sugar" vs regular, "Masala" vs another flavour, the model name or number, silver vs gold, size); the current design and logo (not an old pack); Indian packaging (not a US or European pack — fl oz labels, foreign-language text or foreign prices mean a foreign pack). Reject a picture that shows a different variant, a related product, an old design, a foreign pack, several different products, several units or models of the same product spread around one picture (a range or family shot with the hero among many), a person or model wearing or holding it, a promotional banner or poster with headline text, a collage or comparison chart, a big text/price overlay, a watermark, or the product cropped or blurred. A plain or transparent background is best, but the product on a table, plate or simple background is fine (the ad can show it as a photo). Prefer the brand's own site and Indian shops. For a service (stays, flights, delivery, apps) pick the photo that best shows the experience. If no picture is exactly right, return 0 — never a near miss. packshot_ranked: every picture that passes all these checks, best first.\n` +
      `   pictures: classify EVERY P picture — kind: ${PICTURE_GUIDE}; ${VARIANT_NOTE}exact: true only when it shows exactly this product as described above.\n` +
      `2. product_name: the product's name as written on its page (short).\n3. is_service.\n4. logo: the number of the L picture that is ${brand}'s real current logo on its own — the company that sells ${product}, not another organisation with a similar name. Never a picture with several logos (a logo history / evolution chart, a collage, a sheet of brands), a photo of a shop sign, or a logo inside a larger photo. If several are right, the newest version. 0 if none.\n5. brand_colour: ${brand}'s main brand colour as #rrggbb (as used in its ads and logo). accent_colour: a second colour from ${brand}'s identity that contrasts with brand_colour and with the chosen product's own colours (the product will stand on it).\n6. style — the ad design that suits ${brand} and this product: bold (FMCG, everyday goods, sales, snacks), luxe (jewellery, beauty, premium fashion, watches), sport (shoes, sportswear, fitness gear), fresh (drinks, food, groceries), tech (phones, electronics, gadgets, apps), journey (travel, stays, airlines, delivery and other services). motif: bubbles (fizzy or cold drinks), steam (hot food), sparkle (jewellery, beauty), speed (sport), flight (airlines, travel), pin (stays, places, delivery), none.
7. hook: what bursts out of the article picture and over the page in the ad's first second, tied to what the product does: bubbles (fizzy or cold drinks), sparkle (jewellery, beauty, celebrations), leaves (food, herbal, ayurvedic, natural, groceries), confetti (sales, festive, everyday goods), flight (airlines, travel), coins (banking, payments, savings, insurance), flakes (cooling: ACs, ice cream, menthol), insects (repellents, pest control), petals (fragrance, weddings, skincare), hearts (gifting, chocolate, dating), speed (sport, shoes, cars, bikes), pin (stays, places, delivery), bokeh (anything else).`,
      PICK_SCHEMA, [...stills.map((x) => ({ label: `R${x.n} — a still from ${brand}'s recent ad "${x.title}" (reference for brand_colour, accent_colour and style only — never the packshot)`, file: x.file })), ...pThumbs.map((x) => ({ label: `P${x.n} — "${x.title}" on ${x.host}`, file: x.file })), ...lThumbs.map((x) => ({ label: `L${x.n} — "${x.title}" (${x.host})`, file: x.file }))], "medium");
    const planP = ask(
      "You plan contextual in-image ads for an Indian digital publisher network. You write short, honest ad copy and pick articles only from the list given.",
      `Brand: ${brand}\nProduct: ${product}\n${brief ? brief + "\n" : ""}${refLine}Product pages found: ${[...new Set(products.slice(0, 6).map((x) => x.title))].join(" | ")}\n${offer ? `Offer typed by the user (may be used word for word): ${offer}\n` : ""}\n` +
      `1. category, audience, contexts (topics and moments where a reader naturally thinks of this product), avoid (topics this ad must never appear next to), competitors (brands that compete with ${brand} on this product, and their product line names — e.g. for a phone: Apple, iPhone, Samsung, Galaxy, Google, Pixel, OnePlus, Xiaomi, Redmi, Vivo, Oppo, Realme; 8-20 names).\n` +
      `2. Ad copy for a strip over an article photo: headline at most ${studio.copy.maxHeadlineWords} words; subline at most ${studio.copy.maxSublineWords} words, naming the product; cta from the list. ${studio.copy.noClaims} No superlatives like "best" or "No.1". English. Write in the voice of the brand's recent ads; the brand's own current campaign line (from the campaigns above) may be used as the headline when it fits.\n` +
      `3. shortlist: up to ${studio.shortlist} article numbers from the list below whose topic is a DIRECT fit for this product, best first, each with why. A direct fit is an article about this product's category or about the main thing people buy it for: for a phone — phones, phone features, apps, mobile photography tips, gadgets; for running shoes — running, walking, workouts; for noodles — quick meals, snacks, recipes; for flights or stays — travel and destinations. A loose link ("people take photos on trips", "everyone uses a phone") is NOT a fit: leave such articles out, and return fewer (even none) rather than weak ones. Never: articles about ${brand} itself or any competitor — a review, launch or price story about another company's product of the same kind (another phone, shoe, noodle brand…) is competitor content, even if the product type matches; prefer stories about how people use this kind of product (tips, how-tos, guides, shopping guides without rival brands); death, crime, accidents, disasters, war, illness scares, politics, controversy or negative stories about this kind of product; hard news. The topic must fit the product first. Among fitting stories, prefer ones that do not centre on a named celebrity or politician (an ad over a recognisable face reads as an endorsement, so such pictures are rejected later). Prefer service and lifestyle stories (how-tos, guides, recipes, trips, trends) published recently.\n\nARTICLES:\n${list}`,
      PLAN_SCHEMA(studio.copy.ctas), [], "medium");
    const [pick, plan] = await timed(Promise.all([pickP, planP]), 65000);
    lap("ai_assets_plan");
    result.ai = { pick, plan };

    // 3) product picture → cut-out (or scene photo); logo; brand colour
    const assets = path.join(workDir, "assets"); fs.mkdirSync(assets, { recursive: true });
    let productBg = /** @type {string|null} */ (null);
    let logoFile = null, logoReverseFile = /** @type {string|null} */ (null), productMode = /** @type {"alpha"|"plain-bg"|"photo"|"scene"|"none"} */ ("photo"), copy = { headline: "", subline: "", cta: "" };
    const style = STYLES.includes(o.style) ? o.style : STYLES.includes(known?.style) ? known.style : STYLES.includes(pick.style) ? pick.style : "bold";
    const motif = known?.motif || pick.motif || "none";
    const hook = MOTIFS.includes(known?.hook) ? known.hook : MOTIFS.includes(pick.hook) ? pick.hook : hookFor(motif);
    if (!client) {
    say(30, "assets", "Preparing the product cut-out and the logo…");
    const userPic = String(o.productImage || "").trim(), userFile = o.productFile || null;
    const ASK_PHOTO = "Upload the product photo or paste a link to it, then press Generate again.";
    // pictures to try, best first: the user's own photo (uploaded file or link), else only pictures the AI classified as
    // exactly this product — never a banner or an unrelated picture
    const service = !!pick.is_service || /deliver|airline|flight|travel|booking|\bstays?\b|hotel|streaming|\bapps?\b|assistant|bank|insurance|telecom|ride|cab/i.test(known?.category || "");
    const lifestyleOk = service || style === "fresh" || style === "journey";
    let candidates = productCandidates(pick, pThumbs, { lifestyleOk });
    // a service has no pack: only the brand's own imagery (its site, press or media pages); no stock or third-party photos
    if (service) candidates = candidates.filter((x) => where(x.host) >= 2.5);
    if (userFile) candidates = [{ url: "upload:" + path.basename(userFile), page: null, host: "uploaded file", title: "photo uploaded by the user", n: -1, user: true, kind: "product_on_background" }];
    else if (userPic) {
      let host = ""; try { host = new URL(userPic).host.replace(/^www\./, ""); } catch { throw new StudioStop("failed", "The product photo link is not a web address (it should start with https://)."); }
      // a picture picked from the product list keeps its search thumbnail: if the shop refuses the download, Bing's enlarged copy of the same picture is used
      candidates = [{ url: userPic, page: userPic, host, title: "photo link given by the user", n: -1, user: true, kind: "product_on_background", thumb: o.productThumb || null }];
    }
    result.productCandidates = candidates.map((x) => ({ url: x.url, kind: x.kind, site: x.host }));
    // full-size files fetched together; a shop that refuses → Bing's enlarged copy of the same picture (source page kept)
    const download = (list, from) => Promise.all(list.map(async (x, k) => {
      const i = from + k;
      if (userFile) return { x, f: userFile, idx: i, via: "the file you uploaded", hash: sha256(fs.readFileSync(userFile).toString("base64")) };
      let f = await downloadImage(x.url, path.join(assets, `product_src${i}`), { fetchImpl, fs }).catch(() => null), via = x.user ? "the link you gave" : "the picture's own site";
      if (!f && (!x.user || x.thumb) && bingLarge(x.thumb, 900)) { f = await downloadImage(bingLarge(x.thumb, 900), path.join(assets, `product_src${i}b`), { fetchImpl, fs }).catch(() => null); via = "Bing's copy (the site refused the download)"; }
      return { x, f, idx: i, via, hash: f ? sha256(fs.readFileSync(f).toString("base64")) : null };
    }));
    const fetched = await download(candidates, 0);
    if ((userPic || userFile) && !fetched.some((g) => g.f)) throw Object.assign(new StudioStop("failed", "The product photo link could not be downloaded as a JPEG, PNG or WebP picture. " + ASK_PHOTO), { needsInput: "product_image" });

    // the logo file (checked together with the first product PNG)
    let logoInfo = null;
    const lx = lThumbs.find((x) => x.n === pick.logo);
    if (lx) {
      let f = await downloadImage(lx.url, path.join(assets, "logo"), { fetchImpl, fs }).catch(() => null), via = "the logo's own site";
      if (!f && bingLarge(lx.thumb, 600)) { f = await downloadImage(bingLarge(lx.thumb, 600), path.join(assets, "logo"), { fetchImpl, fs }).catch(() => null); via = "Bing's copy (the site refused the download)"; }
      if (f) { logoFile = f; logoInfo = { url: lx.url, page: lx.page, site: lx.host, title: lx.title, chosenBecause: pick.logo_why, downloadedFrom: via };
        await py(["trim_logo.py", f]).catch(() => {});
        // background keyed out (also inside letters), so the logo sits directly on the ad — no white patch behind it
        const lg = await py(["cutout.py", "logo", f, path.join(assets, "logo_clean.png")]).then((t) => JSON.parse(t.trim().split(/\r?\n/).pop())).catch(() => null);
        if (lg) { logoFile = path.join(assets, "logo_clean.png"); logoReverseFile = lg.reverse && fs.existsSync(lg.reverse) ? lg.reverse : null; Object.assign(logoInfo, { kind: lg.kind, ink: lg.ink, light: lg.light, keyed: lg.keyed }); } }
    }

    // every finished product picture is checked by AI before it goes into the ad (a stage of its own — the article checks
    // come later): exactly this product, whole and undamaged, as the main subject; no banner / price text, models or other
    // brands' products. A background is fine when the original photo is used — the design shows it as a photo or scene.
    // The logo is checked with the first product picture.
    const checkDir = path.join(workDir, "checks"); fs.mkdirSync(checkDir, { recursive: true });
    let logoChecked = !logoFile;
    const maxChecks = studio.product.maxChecks || 6;
    const tryOpts = {
      maxTries: maxChecks,
      // pictures too small (under product.minPx on the longer side) go last; a picture that already has a real transparent
      // background (a studio cut-out from the brand's own site) goes first — it shows the product alone, whole and sharp
      rank: async (/** @type {any} */ got) => {
        const i = JSON.parse((await py(["cutout.py", "info", got.f])).trim().split(/\r?\n/).pop()), side = Math.max(+i.w || 0, +i.h || 0), minPx = studio.product.minPx ?? 800;
        return (!service && !got.x.user && side > 0 && side < minPx ? 100 : 0) - (i.clear > 0.05 && i.clear < 0.9 ? 3 : 0);
      },
      outOfTime: () => Date.now() - t0 > (budget() - 68) * 1000,   // leave the articles, the match and the recording their time
      prepare: async (/** @type {any} */ got, /** @type {"auto"|"photo"} */ mode) => {
        const i = got.idx, out = path.join(assets, "product.png");
        const c = JSON.parse((await py(["cutout.py", "product", got.f, out, ...(mode === "photo" ? ["--photo"] : [])])).trim().split("\n").pop());
        const pv = path.join(checkDir, `product_${i}_${mode}.jpg`); await py(["cutout.py", "preview", out, pv]);
        say(30 + Math.min(6, i), "assets", `Checking product picture ${i + 1} (${(got.x.kind || "photo").replace(/_/g, " ")}, ${c.method === "photo" ? "original photo" : "cut-out"}) from ${got.x.host}…`);
        return { ...c, previewFile: pv, preview: path.relative(workDir, pv).replace(/\\/g, "/") };
      },
      check: async (/** @type {any} */ got, /** @type {any} */ c) => {
        // official product photos only at a proper resolution: the longer side at least product.minPx (800), unless the user gave it
        const minPx = studio.product.minPx ?? 800, side = Math.max(+c.sw || 0, +c.sh || 0);
        if (!service && !got.x.user && side > 0 && side < minPx) return { ok: false, kind: "low_res", problem: `too small (${c.sw}×${c.sh}; at least ${minPx} px on the longer side)`, picture_problem: true };
        if (c.method === "photo" && (c.clear || 0) > 0.3) return { ok: false, kind: "promo_banner", problem: `a graphic on a transparent background (${Math.round(c.clear * 100)}% see-through, e.g. objects floating on nothing), not a photograph` };
        const imgs = [{ label: "PRODUCT PICTURE to check (shown on a grey checkerboard: checkerboard = transparent)", file: c.previewFile }];
        if (got.x.file) imgs.push({ label: `Reference: the search thumbnail it came from ("${got.x.title}" on ${got.x.host})`, file: got.x.file });
        let lpv = null; if (!logoChecked) { lpv = path.join(checkDir, "logo.jpg"); await py(["cutout.py", "preview", logoFile, lpv]); imgs.push({ label: "LOGO PNG to check", file: lpv }); }
        const v = await timed(ask("You check the finished pictures of a display ad before it is published. Judge only what you see.",
          `Ad for ${brand} — ${pick.product_name || product} (asked for: "${product}"), as sold in India.\n` +
          (c.method === "photo" ? `PRODUCT PICTURE — the original photo, shown in the ad as a photo. ALLOWED and never a reason to reject: a background, table or surface, cloth or napkin, plate, board, serving dish, garnish or simple props around the product${got.x.kind === "lifestyle" ? ", and a lifestyle scene where the product is clearly the hero" : ""}.\n` : "PRODUCT PICTURE — a cut-out: no leftover background blocks, nothing damaged or removed by the cutting.\n") +
          (service && c.method === "photo"
            ? `${brand} is a service (${known?.category || pick.product_name || product}): there is no pack to show. ok when this is ONE appealing photo of what the service gives people — for food delivery, tempting food or a meal; for travel, the destination, stay or journey; for an app, it in use — clear and well lit. A phone, hands, a table or several dishes in one shot are fine. `
            : `${VARIANT_NOTE}ok only if exactly this product (right brand, the variant asked for, current pack) is clearly the main subject, complete, not cut off or damaged${/watch/i.test(`${product} ${known?.category || ""}`) ? " — for a watch the WHOLE watch must show: case, crown and the full strap or bracelet" : ""}. `) +
          `Never ok: banner, headline, offer or price text over the picture; people or models as the focus; other brands' products; more than ONE unit of the product in view (a range, family or "many laptops spread around the hero" shot — a pair or set only when that is how it is sold); a product too small in the frame to read its details; a watermark; a collage; website or app decoration art (illustrated or 3D-rendered food, icons, coins, confetti or boxes floating on an empty or transparent background — it must be a real photograph).\n` +
          `kind: what the picture is. picture_problem: true when the problem is in the original picture itself, false when only the cut-out went wrong.` +
          (lpv ? `\nLOGO PNG: logo_ok only if it is ${brand}'s own logo, complete and legible, and nothing else (no other logos, no photo around it).` : ""),
          VERIFY_SCHEMA, imgs, "medium"), 50000).catch((e) => { if (/overloaded/.test(e.message)) throw e; return { ok: false, problem: "the check could not run: " + e.message, picture_problem: true, logo_ok: false }; });
        if (lpv) { logoChecked = true; if (!v.logo_ok) { result.logoRejected = { ...logoInfo, why: v.logo_problem || "the logo check failed" }; logoFile = null; logoInfo = null; } }
        return v;
      },
    };
    let tried = await tryProductPictures(fetched, tryOpts);
    // nothing usable among the first pictures (a brand site full of offer banners): one more round on the next pictures
    // found online — classified the same way, never the same address again, within the same limit of checks and time
    const used = () => tried.checks.filter((c) => c.method).length;
    if (!tried.got && !userPic && !userFile && products.length > pThumbs.length && used() < maxChecks && Date.now() - t0 < (budget() - 78) * 1000) {
      say(34, "assets", "No usable product photo among the first pictures — looking at more pictures found online…");
      const more = (await thumbs(products.slice(10), "q", 10)).map((x) => ({ ...x, n: x.n + 100 }));
      const cls = more.length ? await timed(ask("You sort product pictures for a display ad. You only judge the pictures shown.",
        `Brand: ${brand}\nProduct: ${product}\n${brief ? brief + "\n" : ""}Classify EVERY picture — kind: ${PICTURE_GUIDE}; ${VARIANT_NOTE}exact: true only when it shows exactly this product (the brand, the variant asked for, the current Indian pack — not a foreign pack, an old design or another variant).`,
        { type: "object", properties: { pictures: PICK_SCHEMA.properties.pictures }, required: ["pictures"] },
        more.map((x) => ({ label: `P${x.n} — "${x.title}" on ${x.host}`, file: x.file })), "medium"), 50000).catch(() => ({ pictures: [] })) : { pictures: [] };
      const seen = new Set(candidates.map((x) => x.url));
      const next = productCandidates({ pictures: cls.pictures || [] }, more, { lifestyleOk }).filter((x) => !seen.has(x.url) && (!service || where(x.host) >= 2.5));
      result.productCandidates.push(...next.map((x) => ({ url: x.url, kind: x.kind, site: x.host, round: 2 })));
      if (next.length) {
        const second = await tryProductPictures(await download(next, candidates.length), { ...tryOpts, maxTries: maxChecks - used() });
        tried = { ...second, checks: [...tried.checks, ...second.checks] };
      }
    }
    if (!tried.got && !service && !userPic && !userFile && used() < maxChecks && Date.now() - t0 < (budget() - 78) * 1000) {
      say(35, "assets", `Searching again for ${brand} ${product} (official product pictures)…`);
      const again = [...(await imageSearch(`${brand} ${product} official product`, { fetchImpl }).catch(() => [])), ...(await imageSearch(`${brand} ${product} png`, { fetchImpl, transparent: true }).catch(() => []))];
      const seenA = new Set([...candidates.map((x) => x.url), ...products.map((x) => x.url)]);
      const fresh = again.filter((x) => x.thumb && !seenA.has(x.url) && where(x.host) >= 0).sort((a, b) => where(b.host) - where(a.host)).slice(0, 8);
      const shotsA = (await thumbs(fresh, "o", 8)).map((x) => ({ ...x, n: x.n + 300 }));
      const clsA = shotsA.length ? await timed(ask("You sort product pictures for a display ad. You only judge the pictures shown.",
        `Brand: ${brand}\nProduct: ${product}\n${brief ? brief + "\n" : ""}Classify EVERY picture — kind: ${PICTURE_GUIDE}; ${VARIANT_NOTE}exact: true only when it shows exactly this product (the brand, the variant asked for, the current Indian pack — not a foreign pack, an old design or another variant).`,
        { type: "object", properties: { pictures: PICK_SCHEMA.properties.pictures }, required: ["pictures"] },
        shotsA.map((x) => ({ label: `P${x.n} — "${x.title}" on ${x.host}`, file: x.file })), "medium"), 40000).catch(() => ({ pictures: [] })) : { pictures: [] };
      const nextA = productCandidates({ pictures: clsA.pictures || [] }, shotsA, { lifestyleOk }).filter((x) => !service || where(x.host) >= 2.5);
      result.productCandidates.push(...nextA.map((x) => ({ url: x.url, kind: x.kind, site: x.host, round: "again" })));
      if (nextA.length) {
        const third = await tryProductPictures(await download(nextA, candidates.length + 80), { ...tryOpts, maxTries: Math.max(1, maxChecks - used()) });
        tried = { ...third, checks: [...tried.checks, ...third.checks] };
      }
    }
    if (!tried.got && service && studio.product.stockForServices === true && !userPic && !userFile && used() < maxChecks && Date.now() - t0 < (budget() - 78) * 1000) {
      const what = [product, known?.category || ""].join(" ").replace(/\b(app|service|delivery|booking|online)\b/gi, " ").replace(/\s+/g, " ").trim() || product;
      say(35, "assets", `Looking for a clean photo of ${what} for the ad…`);
      const stock = (await imageSearch(`${what} photo site:unsplash.com OR site:pexels.com`, { fetchImpl }).catch(() => [])).filter((x) => /unsplash\.com|pexels\.com/.test(x.host) && x.thumb);
      const shots = (await thumbs(stock.slice(0, 6), "s", 6)).map((x) => ({ ...x, n: x.n + 200, kind: "lifestyle" }));
      const seen = new Set(candidates.map((x) => x.url)), next = shots.filter((x) => !seen.has(x.url));
      result.productCandidates.push(...next.map((x) => ({ url: x.url, kind: "lifestyle", site: x.host, round: "stock" })));
      if (next.length) {
        const third = await tryProductPictures(await download(next, candidates.length + 50), { ...tryOpts, maxTries: maxChecks - used() });
        tried = { ...third, checks: [...tried.checks, ...third.checks] };
      }
    }
    result.pngChecks = tried.checks;
    // a service with no usable photo at all: a brand-only ad (logo, colours, copy and motion) rather than no ad
    if (!tried.got) {   // no product picture passed: a brand ad (logo, colours and copy in the style of its recent ads) rather than no ad
      if (logoFile && !logoChecked) {
        const lpv = path.join(checkDir, "logo.jpg"); await py(["cutout.py", "preview", logoFile, lpv]);
        const lv = await timed(ask("You check the finished pictures of a display ad before it is published. Judge only what you see.",
          `LOGO PNG: logo_ok only if it is ${brand}'s own logo, complete and legible, and nothing else (no other logos, no photo around it). ok: true.`,
          VERIFY_SCHEMA, [{ label: "LOGO PNG to check", file: lpv }], "medium"), 40000).catch(() => ({ logo_ok: false }));
        if (!lv.logo_ok) { result.logoRejected = { ...logoInfo, why: lv.logo_problem || "the logo check failed" }; logoFile = null; logoInfo = null; }
      }
      say(37, "assets", `No product photo passed the checks — making a brand ad for ${brand} (logo, colours and copy in the style of its recent ads).`);
      if (userPic || userFile) result.userPhotoRejected = tried.checks.map((c) => c.problem).filter(Boolean).slice(0, 2).join("; ") || "the photo did not pass the check";
      tried = { ...tried, got: { x: { url: null, page: null, host: null, title: "brand-only ad (no photo)", n: -2, kind: null }, f: "", via: "—" }, c: { method: "none" }, v: { kind: null } };
      result.brandOnly = true;
    }
    if (!tried.got) {
      const n = used(), why = tried.checks.map((c) => c.problem || c.skipped).filter(Boolean).slice(0, 3).join("; ");
      throw Object.assign(new StudioStop("no_match", n
        ? `No product picture passed the final check after ${n} tries (${why}). ${ASK_PHOTO}`
        : `None of the pictures found online is exactly ${brand} ${product} as sold in India — they were offer banners, other products or other variants${why ? ` (${why})` : ""}. ${ASK_PHOTO}`), { needsInput: "product_image" });
    }
    const cut = tried.c, prodSrc = tried.got.x, via = tried.got.via;
    productBg = cut.bg || null;
    productMode = cut.method === "none" ? "none" : (service || prodSrc.kind === "lifestyle") && cut.method === "photo" ? "scene" : cut.method;
    result.productInfo = { name: pick.product_name, picture: { url: prodSrc.url, page: prodSrc.page, site: prodSrc.host, title: prodSrc.title, official: official(prodSrc.host), chosenBecause: prodSrc.user ? "given by the user" : pick.packshot_why, aiChoice: prodSrc.n === pick.packshot, kind: tried.v.kind || prodSrc.kind || null, downloadedFrom: via }, cutout: cut.method, layout: productMode, checked: true };
    let colour = known?.colours.primary || (/^#[0-9a-f]{6}$/i.test(pick.brand_colour || "") ? pick.brand_colour : null);
    if (!colour && logoFile) colour = JSON.parse((await py(["cutout.py", "colour", logoFile])).trim()).hex;
    result.brandLook = { logo: logoInfo || { note: result.logoRejected ? "The logo found online failed the check — the brand name is shown as text." : "No logo was confirmed online — the brand name is shown as text." }, colour: colour || "#1d2b53", accent: known?.colours.accent || (/^#[0-9a-f]{6}$/i.test(pick.accent_colour || "") ? pick.accent_colour : null), colourFrom: known?.colours.primary ? "MediaKart brand knowledge" : pick.brand_colour ? "AI (brand colour)" : logoFile ? "logo pixels" : "default" };
    // the product's real name (as found on its page) replaces what was typed, e.g. "V70 edge plus" → "Edge 70 Pro Plus"
    const found = String(pick.product_name || "").trim(), typed = product.trim();
    const named = (t) => service ? t : withRealName(t, typed, found, brand);   // a service has no model name to swap in
    if (found && found.toLowerCase() !== typed.toLowerCase()) result.nameNote = `Typed “${typed}”; the product found online is “${found}”.`;
    copy = { headline: words(named(plan.headline), studio.copy.maxHeadlineWords), subline: words(offer || named(plan.subline), offer ? 12 : studio.copy.maxSublineWords), cta: plan.cta };
    const button = ctaFor({ rules: studio.copy.ctaRules, ctas: studio.copy.ctas, known, product, aiCategory: plan.category, aiCta: plan.cta });
    copy.cta = button.cta; result.ctaWhy = button.why;
    result.copy = copy;
    result.design = { style, motif, hook, chosenBy: STYLES.includes(o.style) ? "you" : STYLES.includes(known?.style) ? "brand knowledge" : "AI" };
    }
    lap("assets");

    // 4) shortlisted articles → fetched, safety-checked, their in-article images listed
    // a hard rule, not left to the AI: a headline naming a rival (or the brand itself) is never used
    const rivals0 = rivalMatcher([...(plan.competitors || []), ...(known?.competitors || [])]), rivals = (t) => rivals0(t) || (ownNews(t) ? ["the brand itself"] : null);
    const picked = (plan.shortlist || []).map((s) => ({ ...items[s.n - 1], why: s.why })).filter((x) => x.url);
    result.rivalHeadlinesDropped = picked.filter((x) => rivals(x.title)).map((x) => ({ url: x.url, title: x.title, names: rivals(x.title) }));
    // an approved override reads only that article (its headline may name a rival: that is what was approved)
    const usableShort = ov ? [{ url: ov.article, title: ov.headline || all.find((x) => x.url === ov.article)?.title || "", section: ov.section || all.find((x) => x.url === ov.article)?.section || studio.sections[0]?.id, why: "approved by the user (Place anyway)" }]
      : picked.filter((x) => !rivals(x.title));
    if (!usableShort.length) throw new StudioStop("no_match", `No recent article on the media-plan publishers is a good context for ${brand} ${product} right now.`);
    const secOf = new Map([...studio.sections, ...(studio.sitemaps || [])].map((s) => [s.id, s]));
    const reader = makeReader({ fetcher, py, firecrawl: o.firecrawl || null, fetchImpl, timeoutMs: 25000, tmpDir: path.join(store.root, "tmp", "read") });
    const stored = store.listArticles();
    const rejected = [], review = [];   // review: fitting articles whose text could not be read well enough to check brand safety — for a person, never placed
    const triedUrls = new Set();
    let scored = /** @type {any[]} */ ([]), ok = /** @type {any[]} */ ([]), anyPictures = false, k0 = 0;
    let adRef = null;   // the client's creative as the AI sees it (a frame of a video)
    if (client) { adRef = path.join(cand, "client_ad.jpg"); await ffmpeg(["-loglevel", "error", "-y", ...(client.type === "video" ? ["-ss", "1.5"] : []), "-i", client.file, "-vf", "scale=640:-2", "-frames:v", "1", adRef]).catch(() => { adRef = null; }); }
    // the concept board is written while the articles are read (it would not fit the 2-minute budget after them): it
    // starts from the best shortlisted article, which is usually the one placed (the board records which it used)
    const boardP = client || studio.creative?.conceptBoard === false || !briefP ? null
      : briefP.then((cb) => cb && makeConceptBoard({ ask, brief: cb, article: { headline: usableShort[0]?.title || "" }, effort: "medium" }))
        .catch((e) => { result.conceptProblem = String(e.message).slice(0, 200); return null; });
    // two rounds at most: the first shortlisted articles; then (time allowing) the rest of the shortlist — or a fresh
    // shortlist of other articles when it runs out — instead of stopping at the first set that does not fit
    for (let round = 1; round <= (ov ? 1 : 2) && !ok.length; round++) {   // an approved override reads only its own article
      let short = usableShort.filter((x) => !triedUrls.has(x.url)).slice(0, studio.fetchArticles);
      if (round === 2) {
        extraSeconds = studio.secondRoundExtraSeconds ?? 40;
        if (Date.now() - t0 > (budget() - 55) * 1000) { result.secondArticleRound = "skipped: not enough time left"; break; }
        if (short.length < 3) {   // ask for more fitting articles from the same list, never the ones already tried
          const rest = items.map((x, i) => ({ x, i })).filter(({ x }) => !triedUrls.has(x.url) && !rivals(x.title));
          const more = rest.length ? await timed(ask("You pick articles for contextual ads from the list given only.",
            `Brand: ${brand}. Product: ${pick.product_name || product} (${plan.category}).\nPick up to 6 more article numbers whose topic is a DIRECT fit (the product's category or the main thing it is bought for), best first. None about ${brand} itself or a competitor; no tragedy, crime, illness or politics. Fewer (even none) rather than weak ones.\n\nARTICLES:\n${rest.slice(0, 160).map(({ x }, j) => `${j + 1}. [${x.section}] ${x.title}`).join("\n")}`,
            { type: "object", properties: { shortlist: { type: "array", items: { type: "object", properties: { n: { type: "integer" }, why: { type: "string" } }, required: ["n", "why"] } } }, required: ["shortlist"] }, [], "medium"), 30000).catch(() => ({ shortlist: [] })) : { shortlist: [] };
          const extra = (more.shortlist || []).map((m) => rest.slice(0, 160)[m.n - 1] && { ...rest.slice(0, 160)[m.n - 1].x, why: m.why }).filter((x) => x && x.url && !rivals(x.title));
          short = [...short, ...extra.filter((x) => !short.some((y) => y.url === x.url))].slice(0, studio.fetchArticles);
        }
        if (!short.length) { result.secondArticleRound = "no more fitting articles in the list"; break; }
        say(56, "articles", `None of the first articles fitted well enough — reading ${short.length} more…`);
        result.secondArticleRound = short.map((x) => x.title);
      } else say(38, "articles", `Reading ${short.length} shortlisted articles…`);
      for (const x of short) triedUrls.add(x.url);
      const got = await Promise.all(short.map(async (s) => {
        const old = stored.find((a) => a.url === s.url && !a.error && a.images && !a.images.some((im) => im.status === "unavailable") && "free" in a && a.extraction?.version === EXTRACT_VERSION && Date.now() - Date.parse(a.fetchedAt) < 6 * 3600e3);
        const a = old || await withTimeout(analyseUrl({ url: s.url, publisher: secOf.get(s.section), fetcher, cfg, store, ask: null, fetchImpl, tmpDir: path.join(store.root, "tmp", "img"), reader, imageTimeoutMs: 8000 }), 35000, "Reading the article")
          .catch((e) => ({ url: s.url, error: { code: e.code || "ERROR", message: String(e.message).slice(0, 200) } }));
        return { s, a };
      }));

      lap(round === 1 ? "articles" : "articles_2");
      const images = /** @type {any[]} */ ([]);
      for (const { s, a } of got) {
        if (a.error) { rejected.push({ url: s.url, title: s.title, why: `could not be read (${a.error.code}${a.error.code === "TIMEOUT" ? ": " + a.error.message : ""})` }); continue; }
        if (a.free === false) { rejected.push({ url: s.url, title: s.title, why: "subscription article (the page marks it isAccessibleForFree: false)" }); continue; }
        // stale: older than the discovery range (articles found by search arrive without a date; the page tells it)
        if (a.published && Date.now() - Date.parse(a.published) > (disc.articleDays || 45) * 864e5) { rejected.push({ url: s.url, title: s.title, why: `stale — published ${String(a.published).slice(0, 10)}` }); continue; }
        const ex = a.extraction || { status: "complete", method: a.source, notes: [] };
        if (ex.status === "none" || ex.status === "headline_only") {
          const why = `only the headline could be read (${ex.method}) — brand safety can't be checked without the article text`;
          review.push({ url: s.url, title: a.headline || s.title, why: s.why, problem: why }); rejected.push({ url: s.url, title: s.title, why }); continue;
        }
        if (a.canonical && taken.has(urlKey(a.canonical))) { rejected.push({ url: s.url, title: s.title, why: `the same article (${a.canonical}) already carries another brand's ad: ${taken.get(urlKey(a.canonical))}` }); continue; }
        // page safety (word lists, safety policy): only pages where nothing was flagged; the AI check below sees the text too
        if (a.safety.state === "unsafe" || a.safety.reasons.some((r) => r !== "SAFETY_AI_UNAVAILABLE" && r !== "SAFETY_CLEAR")) { rejected.push({ url: s.url, title: s.title, why: `page safety: ${a.safety.reasons.join(", ")}`, evidence: a.safety.evidence?.slice(0, 3) }); continue; }
        const stem = (/** @type {any} */ u) => String(u || "").split(/[?#]/)[0].split("/").pop().replace(/-\d{2,4}x\d{2,4}(?=\.\w+$)/, "").toLowerCase();   // the same picture from either image host
        const samePic = (/** @type {any} */ im) => !ov || [im.finalUrl, im.src].some((u) => u && stem(u) === stem(ov.image));
        const usable = (a.images || []).filter((im) => samePic({ ...im, ...(ov ? store.getImage(im.id) || {} : {}) }) && im.status === "ok" && im.width >= studio.image.minWidth && im.width / im.height >= studio.image.minAspect && im.width / im.height <= studio.image.maxAspect).slice(0, studio.image.perArticle);
        if (!usable.length) { rejected.push({ url: s.url, title: s.title, why: "no landscape picture big enough for an in-image unit" }); continue; }
        for (const im of usable) { const rec = store.getImage(im.id); if (rec) images.push({ a, s, im: { ...rec, ...(rec.uses?.[a.id] || {}) } }); }
      }

      const rank = new Map(); for (const c of images) { const n = (rank.get(c.a.id) || 0); c.nth = n; rank.set(c.a.id, n + 1); }
      const pool = images.sort((x, y) => x.nth - y.nth).slice(0, studio.image.maxCandidates);
      if (!pool.length) continue;
      anyPictures = true;
      say(round === 1 ? 52 : 60, "images", `Checking ${pool.length} article picture(s)…`);
      await Promise.all(pool.map(async (c, i) => {   // small JPEG copies for the AI check
        const raw = await downloadImage(c.im.finalUrl || c.im.src, path.join(cand, `a${round}_${i + 1}_src`), { fetchImpl, fs }).catch(() => null);
        if (raw) { c.rawFile = raw; c.file = path.join(cand, `a${round}_${i + 1}.jpg`); await ffmpeg(["-loglevel", "error", "-y", "-i", raw, "-vf", "scale=640:-2", "-frames:v", "1", c.file]).catch(() => { c.file = null; });
          // a picture that is only a blown-up thumbnail looks blurred behind the band: its real detail is measured
          c.sharp = await py(["cutout.py", "info", raw]).then((t) => +JSON.parse(t.trim().split(/\r?\n/).pop()).sharp).catch(() => NaN); }
      }));
      const softMax = studio.image.minSharpness ?? 30;
      for (const c of pool) if (c.file && c.sharp < softMax) { rejected.push({ url: c.a.url, title: c.a.headline, why: `the article picture is too soft (detail ${c.sharp}, needs ${softMax}) — it would look blurred in the ad` }); c.file = null; }
      const shown = pool.filter((c) => c.file && fs.existsSync(c.file)).map((c, i) => ({ ...c, k: i + 1 }));
      if (!shown.length) continue;
      // 5) AI: which picture, with the three checks
      say(round === 1 ? 60 : 66, "match", "Matching the ad to article photos (context · image · brand safety)…");
      const fin = await timed(ask(
        `You place contextual in-image ads. ${client ? "The client's own ad (shown as AD) will be laid over the lower part of the chosen picture." : "A branded strip will cover the bottom 46% of the chosen picture."} You judge only what the article text and the pictures shown actually contain.`,
        `${brief ? brief + "\n" : ""}Ad: ${brand} — ${pick.product_name || product} (${plan.category}). ${client ? "The ad is the client's own creative (picture AD)." : `Strip copy: "${copy.headline}" / "${copy.subline}".`}\nCompetitors: ${[...new Set([...(known?.competitors || []), ...(plan.competitors || [])])].join(", ") || "-"}\nAvoid: ${(plan.avoid || []).join(", ") || "-"}\n\n` +
        // the article (first ~1,400 characters) and the paragraphs right around each picture: what a reader sees next to the ad
        shown.map((c) => `[${c.k}] Article: "${c.a.headline}"\n   Article text${c.a.extraction?.status === "partial" ? " (only part of the article could be read — judge only this)" : ""}: ${norm(c.a.body || "").slice(0, 1400)}\n   Picture alt/caption: ${c.im.alt || c.im.caption || "-"}\n   Text just above the picture: ${norm(c.im.context?.before || "").slice(-450) || "-"}\n   Text just below the picture: ${norm(c.im.context?.after || "").slice(0, 450) || "-"}`).join("\n") +
        `\n\nFor every picture k give: context_fit (0-10: 9-10 only when the article is about this product's category or the main thing it is bought for; 6-8 closely related; 5 or less when the link is loose or indirect — e.g. a phone on a road-trip or travel story, shoes on a motorbike trip, noodles on a dal recipe), image_fit (0-10, does the picture's scene suit the product — the right setting or activity), safe (false if the article or picture involves anything in Avoid, tragedy, crime, illness, a negative view of this kind of product (health warnings, "unhealthy", calories, sodium, additives, junk, addiction, safety problems — anywhere in the article text, not only the headline), a competitor's product or logo (an article that reviews, launches, prices or reports on a specific product from another company in the same or a neighbouring category counts — for a phone that includes other tablets, smartwatches, earbuds and laptops), a recognisable celebrity or politician whose face next to the ad could look like an endorsement, or children as the focus for an adult product), safe_why, strip_ok, clear_side (left / right / both / none: which lower third-corner is free of faces, heads and the main subject), why (one sentence).`,
        FINAL_SCHEMA, [...(adRef ? [{ label: "AD — the client's own creative (for reference; do not score it)", file: adRef }] : []), ...shown.map((c) => ({ label: `Picture [${c.k}] (from article ${c.a.headline.slice(0, 70)})`, file: c.file }))], "high"), 32000);
      lap(round === 1 ? "ai_match" : "ai_match_2");
      // a hard check next to the AI's score: the headline or section must name at least one of the product's topic words
      // (an article about alarms and deep sleep is not an earbuds article, whatever score it gets)
      const scoredR = shown.map((c) => { const v = { ...((fin.candidates || []).find((x) => x.k === c.k) || {}) };
        const hit = topicHit(`${c.a.headline} ${c.a.url}`, [...topicWords, ...(known?.category ? [known.category] : [])]);
        if (!hit && v.context_fit > 6) { v.context_fit_ai = v.context_fit; v.context_fit = 6; v.why = `${v.why || ""} (Capped at 6/10: the headline and section name none of the product's topics.)`.trim(); }
        v.topic = hit;
        return { ...c, v, score: (v.context_fit || 0) * 0.55 + (v.image_fit || 0) * 0.45 }; })
        .sort((x, y) => (Number(y.v.safe && y.v.strip_ok) - Number(x.v.safe && x.v.strip_ok)) || y.score - x.score);
      scored = [...scored, ...scoredR.map((c) => ({ ...c, k: c.k + k0 }))].sort((x, y) => (Number(y.v.safe && y.v.strip_ok) - Number(x.v.safe && x.v.strip_ok)) || y.score - x.score);
      k0 += shown.length;
      // brand safety is decided per article, not per picture: an article that any check finds unsafe for the product
      // (Tropicana on "Whole fruit vs juice … diabetes": one picture of fresh fruit passed, another of the same article did not) is left out whole
      const unsafeArticles = new Set(scored.filter((c) => c.v.article_safe === false).map((c) => c.a.url));
      for (const c of scored) if (unsafeArticles.has(c.a.url) && c.v.safe) { c.v.safe = false; c.v.safe_why = `The article itself is not a safe place for this product (another check of it: ${(scored.find((x) => x.a.url === c.a.url && x.v.article_safe === false)?.v.safe_why || "unsafe").slice(0, 160)}).`; }
      if (ov) for (const c of scored) if (overridable(c, studio)) {   // the user's approval lifts only the celebrity / rival refusal
        if (c.v.face_zone === "bottom") throw new StudioStop("no_match", `Not placed: the face in this picture is in its bottom part, where the stripe would sit — the ad would cover it. Choose another picture.`);
        c.v.safe = true; c.v.overridden = [...new Set(c.v.refusal_kinds)];
        // strip_ok judges the 46% strip; the override uses only the bottom stripe (about a quarter), so a face in the top
        // or middle third stays clear of it — the face_obstruction QA on the finished video still checks this
        if (!c.v.strip_ok) { c.v.strip_ok_ai = false; c.v.strip_ok = true; }
      }
      ok = scored.filter((c) => c.v.safe && c.v.strip_ok && c.score >= studio.minScore && c.v.context_fit >= studio.minContext);
    }
    result.reviewArticles = review;
    const forReview = review.length ? ` ${review.length} fitting article(s) could not be read well enough for the brand-safety check — listed for review, not placed.` : "";
    result.candidates = scored.map((c) => ({ article: c.a.headline, url: c.a.url, image: c.im.finalUrl || c.im.src, ...c.v, score: +c.score.toFixed(1) }));
    result.rejectedArticles = rejected;
    if (!anyPictures) throw new StudioStop(review.length ? "needs_review" : "no_match", `The shortlisted articles have no usable pictures (${rejected.map((r) => r.why).join("; ")}).${forReview}`);
    if (!ok.length && ov) throw new StudioStop("no_match", `Not placed, even with your approval: ${scored[0] ? (scored[0].v.overridden ? `the fit is too weak (context ${scored[0].v.context_fit}/10, score ${scored[0].score.toFixed(1)})` : scored[0].v.safe_why || scored[0].v.why || "the article or picture failed another check") :"the approved picture could not be found on the article page again"}. Only celebrity / rival context can be approved; every other safety rule still applies.`);
    if (!ok.length && (result.overrideOffer = overrideOffer(scored, studio))) throw Object.assign(new StudioStop("no_match", noMatchMessage({ brand, product, scored, minContext: studio.minContext, minScore: studio.minScore, searchOn: !!fc?.enabled }) + forReview + ` “${result.overrideOffer.headline}” was refused only for ${result.overrideOffer.reasons.map((r) => r === "rival" ? "rival-brand context" : "celebrity / endorsement risk").join(" and ")} — you can place it anyway.`), { overrideOffer: result.overrideOffer });
    if (!ok.length) throw new StudioStop(review.length ? "needs_review" : "no_match", noMatchMessage({ brand, product, scored, minContext: studio.minContext, minScore: studio.minScore, searchOn: !!fc?.enabled }) + forReview);

    // 6) the creative on the chosen picture, recorded on a phone
    const FONTS = path.join(HERE, "..", "..", "pipeline", "template", "fonts");
    let fontsCss = fs.readFileSync(path.join(FONTS, "fonts.css"), "utf8").replace(/url\((f\d+\.woff2)\)/g, `url(${ASSET_URL}$1)`);
    const files = client || !fs.existsSync(path.join(assets, "product.png")) ? {} : { ["product.png"]: path.join(assets, "product.png") };   // a brand-only ad has no product file
    if (logoFile) files["logo" + path.extname(logoFile)] = logoFile;
    if (logoFile && logoReverseFile) files["logo_reverse.png"] = logoReverseFile;
    for (const f of fs.readdirSync(FONTS).filter((x) => x.endsWith(".woff2"))) files[f] = path.join(FONTS, f);
    /** @type {(c: any) => string|null} the creative for a candidate picture (a director scene can use the picture itself) */
    let htmlFor = () => null;
    const fontFaces = [...styleFontFaces(style)];
    if (!client) {
      const fontDir = path.join(o.indexDir || path.join(workDir, "..", ".."), "_fonts");
      const extra = await styleFonts(style, fontDir, fetchImpl).catch(() => null);   // no font → the design's fallback font
      if (extra) { fontsCss += "\n" + extra.css; Object.assign(files, extra.files); }
      // the concept board: ten or more genuinely different ideas from the brief, the VOX reference and this article; the
      // strongest one MediaKart renders today supplies the copy (the others are shown for the pitch, not faked)
      const cb = await briefP;
      if (cb) { result.brief = cb; result.briefGaps = briefGaps(cb); }
      if (cb && boardP) {
        say(66, "render", "Choosing the strongest of the creative concepts…");
        const board = await withTimeout(timed(boardP, 40000), 40000, "the concept board")
          .catch((e) => { result.conceptProblem = String(e.message).slice(0, 200); return null; });
        if (board) {
          result.concepts = { ...board, article: usableShort[0]?.title || "", placedOn: ok[0]?.a.headline || "" };
          const cutOut = productMode === "alpha" || productMode === "plain-bg";
          const freeSide = ok.some((c) => ["left", "right", "both"].includes(c.v.clear_side));
          const use = chooseConcept(board, { brief: cb, can: (d) => d === "full-takeover" || (d === "frame-break" && (cutOut || productMode === "photo") && freeSide && studio.creative?.frameBreak !== false) });
          if (use) {
            copy = { ...copy, headline: words(use.headline, studio.copy.maxHeadlineWords) || copy.headline, subline: offer ? copy.subline : (use.support ? words(use.support, studio.copy.maxSublineWords) : copy.subline), cta: cb.brief.cta?.source === "client brief" ? words(cb.brief.cta.value, 3) : copy.cta };
            result.copy = copy; result.conceptUsed = { n: use.n, name: use.name, territory: use.territory, device: use.device, deviceBuilt: use.deviceBuilt, renderedAs: result.creative?.format || layoutName };
          }
        }
      }
      // the chosen concept's device decides the format when it is built here (frame-break → vox-break)
      // frame-break (the band in the brand's colour with the pack rising out of it) is the main format: it keeps the article
      // photo in view. It is used whenever there is a product picture — also when no concept board ran; the full takeover
      // (which covers the photo) stays only for photos with no face-free side and for ads without a product picture.
      const hasPack = ["alpha", "plain-bg", "photo"].includes(productMode) && !!files["product.png"];
      const layout = VOX_LAYOUTS.includes(layoutName) && layoutName !== "vox-stripe" && hasPack && studio.creative?.frameBreak !== false ? "vox-break" : layoutName;
      const look = { brand, ...copy, colour: result.brandLook.colour, accent: result.brandLook.accent, productUrl: files["product.png"] ? ASSET_URL + "product.png" : null, productMode, productBg: productBg || null, logoUrl: logoFile ? ASSET_URL + "logo" + path.extname(logoFile) : null, logoKind: result.brandLook.logo?.kind, logoInk: result.brandLook.logo?.ink, logoLight: result.brandLook.logo?.light, logoReverseUrl: logoFile && logoReverseFile ? ASSET_URL + "logo_reverse.png" : null, style, motif };
      if (VOX_LAYOUTS.includes(layout)) {
        // VOX / Hybrid formats: the brand's campaign frame (else the pack cut-out), Stripe or Full takeover → Stripe
        if (studio.creative?.videoFrames === true) say(70, "render", "Taking the campaign photo from the brand's TV ad…");
        const camp = await timed(campaignP, 30000).catch(() => null);
        if (camp?.file && fs.existsSync(camp.file)) { files["campaign.jpg"] = camp.file; result.campaignImage = { file: "campaign/campaign.jpg", videoId: camp.videoId, by: camp.by, focus: camp.focus, box: camp.box || null, crop: camp.crop === true, why: camp.why }; }
        const vo = { ...look, productName: pick.product_name || null, campaignUrl: files["campaign.jpg"] ? ASSET_URL + "campaign.jpg" : null, campaignFocus: camp?.focus, campaignBox: camp?.box || null, campaignCrop: camp?.crop === true };
        result.creative = { format: layout, version: VOX_VERSION, campaign: !!vo.campaignUrl && layout !== "vox-break" };
        // frame-break: the pack rises on the side of THIS photo that holds no face (the vision check's clear_side); a
        // photo with faces on both sides gets the full takeover instead
        htmlFor = (c) => {
          if (layout !== "vox-break") return voxHtml(layout, vo);
          const side = c?.v?.clear_side === "right" ? "right" : ["left", "both"].includes(c?.v?.clear_side) ? "left" : null;
          Object.assign(result.creative, side ? { format: "vox-break", side } : { format: "vox-full", side: null, note: "no face-free side on this photo for the pack to rise — full takeover used" });
          return side ? voxHtml("vox-break", { ...vo, side }) : voxHtml("vox-full", vo);
        };
      } else if (layout === "director") {
        // the creative director: one idea for this brand, product and the picture it will play on (the first to be recorded)
        say(70, "render", "Creative direction: shaping the idea for this ad…");
        const top = ok[0], root = o.indexDir || path.join(workDir, "..", ".."), recent = recentDevices(root);
        let brief = await timed(ask("You are the executive creative director of a premium ad studio. You only judge what is shown and never invent product claims.",
          directorPrompt({ brand, product: pick.product_name || product, category: plan.category, headline: copy.headline, articleHeadline: top.a.headline, imageAlt: top.im.alt || top.im.caption || "", colours: [result.brandLook.colour, result.brandLook.accent].filter(Boolean), recent, recentAds: (result.recentAds?.ads || []).map((x) => x.title) }),
          DIRECTOR_SCHEMA, [{ label: "Picture 1 — the product", file: path.join(assets, "product.png") }, ...(top.file ? [{ label: "Picture 2 — the article photo", file: top.file }] : [])], "high"), 30000).catch((e) => { result.directorProblem = String(e.message).slice(0, 200); return null; });
        const by = brief ? "AI" : "rules";
        if (!brief || !DEVICES.includes(brief.device)) brief = { device: deviceFor({ style, hook, category: plan.category }), message: copy.headline, base: result.brandLook.colour, accent: result.brandLook.accent, product_fx: ["shine", "rim"] };
        // a line over its length is dropped, never cut mid-phrase ("Badal Life Ki Raftaar" → "Badal Life Ki")
        const fits = (t, max) => !!t && String(t).trim().split(/\s+/).length <= max;
        if (!fits(brief.message, 6)) brief.message = copy.headline;
        if (brief.kicker && !fits(brief.kicker, 3)) delete brief.kicker;
        result.director = { version: DIRECTOR_VERSION, by, recentDevices: recent, ...brief };
        // the device's own display font (spotlight: Playfair, shatter: Anton)
        // … and the end card's design, which follows the device
        for (const dStyle of new Set([{ spotlight: "luxe", shatter: "sport" }[brief.device], endStyle(brief.device, style)].filter((x) => x && x !== style))) {
          const f = await styleFonts(dStyle, fontDir, fetchImpl).catch(() => null); if (f) { fontsCss += "\n" + f.css; Object.assign(files, f.files); }
          fontFaces.push(...styleFontFaces(dStyle));
        }
        result.creative = { format: "director", device: brief.device, version: sceneVersion(brief.device) };
        htmlFor = (c) => sceneHtml({ ...look, hook, photoUrl: c.im.finalUrl || c.im.src }, brief);
      } else {
        const story = layout === "story", html = story ? storyHtml({ ...look, hook }) : stripHtml(look);
        result.creative = { format: story ? "story" : "strip", version: story ? `${STORY_VERSION}+${STRIP_VERSION}` : STRIP_VERSION };
        htmlFor = () => html;
      }
    }
    const clientHold = client ? Math.min(9000, Math.max(5000, Math.round((client.seconds || 6) * 1000))) : 0;
    const base = `${slug(brand)}_${slug(product)}_inimage`;
    let out = null, chosen = null;
    const refused = new Set();   // an article refused for its page (wall, no phone layout, blanked) is not tried again with another picture
    for (const c of ok.filter((x, i, all) => all.findIndex((y) => y.a.url === x.a.url && y.im.id === x.im.id) === i).slice(0, 4)) {
      if (refused.has(c.a.url)) continue;
      if (out === null && result.renderProblems?.length && (Date.now() - t0) / 1000 > budget() - 32) { result.renderProblems.push({ url: c.a.url, error: "not tried: the time budget was used up" }); break; }
      say(72, "render", `Recording the ad on “${c.a.headline.slice(0, 70)}”…`);
      // if the publisher's page refuses the recording browser (HTTP 403 and the like), the ad is recorded on our own copy of this article
      const copy = { fallbackHtml: articleCopyHtml({ publisher: secOf.get(c.s.section)?.name, headline: c.a.headline, url: c.a.url, image: c.im.finalUrl || c.im.src, caption: c.im.caption || null,
        paragraphs: String(c.a.body || "").split(/\n+/).map((p) => p.replace(/\s+/g, " ").trim()).filter((p) => p.length > 50 && p !== c.a.headline).map((p) => p.slice(0, 700)) }), leadImageFile: c.rawFile || c.file || null };
      try {
        out = client
          ? await renderMock({ articleUrl: c.a.url, leadImage: c.im.finalUrl || c.im.src, format: "in-image", outBase: path.join(workDir, base), video: true, strict: true, ...copy,
            creativeFile: client.file, holdMs: clientHold, navTimeoutMs: 25000, ffmpeg, chromium: o.chromium })
          : await renderMock({ articleUrl: c.a.url, leadImage: c.im.finalUrl || c.im.src, format: "in-image", outBase: path.join(workDir, base), video: true, strict: true, ...copy,
            creativeHtml: htmlFor(c), assets: files, fontsCss, fontFaces, fit: VOX_LAYOUTS.includes(result.creative?.format) ? fitVox : fitStrip, geom: withLayout(VOX_LAYOUTS.includes(result.creative?.format) ? voxGeom : null), holdMs: studio.creative.seconds * 1000, navTimeoutMs: 25000, ffmpeg, chromium: o.chromium });
        chosen = c;
        // what was actually made: a frame-break concept on a photo with no face-free side was rendered as the full takeover
        if (result.conceptUsed) { result.conceptUsed.renderedAs = result.creative?.format; if (result.conceptUsed.device === "frame-break" && result.creative?.format !== "vox-break") result.conceptUsed.deviceBuilt = false; }
        if (!client) fs.writeFileSync(path.join(workDir, "creative.html"), `<!doctype html><meta charset="utf-8"><!-- ${result.creative.version} (${style}, ${result.director?.device || hook}): open inside the mock renderer (assets are served from ${ASSET_URL}) -->\n${htmlFor(c)}`);
        break;
      } catch (e) { (result.renderProblems ||= []).push({ url: c.a.url, error: e.message }); if (/PAYWALL|NOT_MOBILE|NOT_VISIBLE|PAGE_LOAD/.test(e.code || "")) refused.add(c.a.url); }
    }
    lap("render");
    if (!out) throw new Error("The article page would not render the mock: " + (result.renderProblems || []).map((p) => p.error).join("; "));
    const sec = secOf.get(chosen.s.section) || {};
    result.recordedOn = out.page === "copy" ? { page: "our own copy of the article", why: out.pageWhy, note: "The publisher's page would not open in the recording browser, so the ad was recorded on a plain copy of the same article (its headline, text and photo). Check the live page before sharing this as a real placement." } : { page: "the real article page in a phone browser" };
    if (out.page === "copy") say(90, "render", "The publisher's page refused the recording browser — recorded on our own copy of the article instead.");
    result.placement = {
      article: { url: chosen.a.url, canonical: chosen.a.canonical || null, headline: chosen.a.headline, publisher: sec.name, published: chosen.a.published || chosen.s.published || null, fetchedAt: chosen.a.fetchedAt, contentHash: chosen.a.contentHash,
        extraction: chosen.a.extraction || null },
      image: { url: chosen.im.finalUrl || chosen.im.src, width: chosen.im.width, height: chosen.im.height, alt: chosen.im.alt || null, caption: chosen.im.caption || null, lead: !!chosen.im.lead },
      inventory: { section: sec.id, mediaPlan: sec.formats?.["in-image"] },
      slot: out.slot,
      checks: [
        { name: "Context match", pass: true, detail: `${chosen.v.context_fit}/10 — ${chosen.s.why || chosen.v.why}` },
        { name: "Image match", pass: true, detail: `${chosen.v.image_fit}/10 — ${chosen.v.why}` },
        { name: "Brand safety", pass: true, detail: `Page check: ${chosen.a.safety.reasons.filter((r) => !/AI_UNAVAILABLE/.test(r)).join(", ") || "no sensitive terms"}. Picture: ${chosen.v.safe_why}` },
      ],
    };
    result.files = { video: path.basename(out.mp4 || ""), still: path.basename(out.png), creative: client ? "assets/" + path.basename(client.file) : "creative.html", product: client || result.brandOnly ? null : "assets/product.png", logo: logoFile ? "assets/" + path.basename(logoFile) : null };
    if (ov) result.override = { by: "user", at: ov.at || new Date().toISOString(), reasons: chosen.v.overridden || ov.reasons || [], label: OVERRIDE_LABEL, article: chosen.a.url, image: chosen.im.finalUrl || chosen.im.src };
    const ex = chosen.a.extraction;
    result.status = ex?.status === "partial" ? "partial" : "success";
    result.statusWhy = result.status === "partial" ? `Made from partial context: ${ex.notes.join("; ") || `only ${ex.chars} characters of the article could be read`}. Every check passed on the text that could be read.` : "Every check passed on the article text.";
    result.timing = timing; result.seconds = timing.render;
    // the creative guidelines' quality checks over the finished video: it is approved only when they all pass
    if (o.qa !== false && out.mp4) {
      say(97, "render", "Checking the finished video against the creative guidelines…");
      const said = client ? [] : [{ where: "headline", text: result.copy?.headline }, { where: "subline", text: result.copy?.subline }, { where: "button", text: result.copy?.cta }, { where: "line", text: result.director?.message }, { where: "kicker", text: result.director?.kicker }].filter((x) => x.text);
      const left = Math.max(25000, (budget() + 55 - (Date.now() - t0) / 1000) * 1000);
      const productPng = path.join(workDir, "assets", "product.png");
      result.qa = await withTimeout(runQa({ productRequired: !client, hasProduct: !result.brandOnly && productMode !== "none" && fs.existsSync(productPng), file: out.mp4, kind: "inimage", ask, workDir, brand, product, brandNames: ownNames(known).concat([brand]), productNames: [product, result.productInfo?.name || ""].filter(Boolean), texts: said,
        allowedSource: `${product} ${known ? brandBrief(known) : ""} ${offer} ${allowedClaims(result.brief).join(" ")}`, supplied: [offer, ...allowedClaims(result.brief)].filter(Boolean), expected: { minSeconds: 3 }, geometry: out.geometry?.length ? out.geometry : null, requireGeometry: !client, transitions: [], introSeconds: 0,
        refs: { logo: typeof logoFile === "string" && logoFile && fs.existsSync(logoFile) ? logoFile : null, product: !client && fs.existsSync(productPng) && !result.brandOnly ? productPng : null },
        safety: { status: "safe", note: client ? "The unit is the client's own creative, shown as supplied." : "" }, frames: 10, aiTimeoutMs: Math.min(70000, left - 5000),
        reviewNotes: client ? "The unit over the article photo is the CLIENT'S OWN creative, shown as supplied: judge only whether it covers a person's face or body, the article's main subject, or important text in the article." : "The unit covers the lower part of the article's photo: judge whether it covers a person's face or body or the key action in that photo, and the text inside the unit." }), left, "The quality checks")
        .catch((e) => ({ version: "qa.v1", approved: false, status: "incomplete", checks: [], issues: [], sampled: [], notes: [], seconds: 0, summary: "The quality checks could not finish (" + String(e.message).slice(0, 120) + ") — not approved." }));
      result.approval = result.qa.status;
    }
    fs.writeFileSync(path.join(workDir, "result.json"), JSON.stringify(result, null, 1));
    say(100, "done", "Done.");
    return result;
  } catch (e) {   // a stopped run keeps what it found and why it stopped, for review
    const status = /** @type {any} */ (e).status || "failed";
    // a crash (not a planned stop) keeps where it happened, so it can be fixed from the record
    const where = e instanceof StudioStop ? null : String(e.stack || "").split("\n").slice(1, 5).map((l) => l.trim().replace(/\(?file:\/\/\/[^)]*\/openweb\//, "(openweb/")).join(" | ");
    try { fs.writeFileSync(path.join(workDir, "result.json"), JSON.stringify({ ...result, status, needsInput: /** @type {any} */ (e).needsInput || null, error: e.message, ...(where ? { errorAt: where } : {}), timing }, null, 1)); } catch { /* the error itself is what matters */ }
    throw Object.assign(e, { status });
  }
}
