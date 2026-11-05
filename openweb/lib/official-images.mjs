// Official product pictures straight from the brand's own sites, no search engine: robots.txt → sitemaps → product pages.
// Bounded (at most `maxFetches` requests, `gapMs` apart), robots.txt Disallow honoured, and a 403 / captcha stops the walk
// (it is reported, never bypassed). Pictures found here still go through the usual download, 800 px gate, cut-out and AI check.
import { loadBrands, findBrand } from "./brands.mjs";

export const OFFICIAL_UA = "MediaKartBot/1.0 (+official product imagery; respects robots.txt)";
const STOPWORDS = new Set(["the", "and", "for", "with", "new", "buy", "online", "india", "official", "product", "products"]);
const GENERIC = new Set(["watch", "watches", "face", "wash", "soft", "drink", "drinks", "noodles", "shoe", "shoes", "phone", "cream"]);

export const productWords = (brand, product) => {
  const b = new Set(String(brand || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const all = String(product || "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOPWORDS.has(w) && !b.has(w));
  const specific = all.filter((w) => !GENERIC.has(w));
  return { all, specific: specific.length ? specific : all };
};

// robots.txt rules for User-agent: * (and our own name)
export function parseRobots(txt) {
  const sitemaps = [], disallow = [], allow = [];
  let applies = false, inGroup = false;
  for (const raw of String(txt || "").split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim(); const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i); if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === "sitemap") { if (v) sitemaps.push(v); continue; }
    if (k === "user-agent") { if (!inGroup) applies = false; inGroup = true; if (v === "*" || /mediakart/i.test(v)) applies = true; continue; }
    inGroup = false;
    if (!applies) continue;
    if (k === "disallow" && v) disallow.push(v); else if (k === "allow" && v) allow.push(v);
  }
  return { sitemaps, disallow, allow };
}
const ruleRe = (r) => new RegExp("^" + r.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
export function allowed(robots, pathname) {
  const hit = (list) => list.filter((r) => ruleRe(r).test(pathname)).reduce((n, r) => Math.max(n, r.length), -1);
  const d = hit(robots.disallow), a = hit(robots.allow);
  return d < 0 || a >= d;
}

const tag = (xml, name) => [...String(xml).matchAll(new RegExp(`<(?:[\\w-]+:)?${name}>\\s*(?:<!\\[CDATA\\[)?([^<\\]]+)`, "gi"))].map((m) => decode(m[1].trim()));
const decode = (s) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
// <url> blocks: the page and its <image:loc> pictures
export function parseUrlset(xml) {
  const one = (s, t) => { const m = String(s).match(new RegExp(`<image:${t}>\\s*(?:<!\\[CDATA\\[)?([^<\\]]+)`, "i")); return m ? decode(m[1].trim()) : null; };
  return [...String(xml).matchAll(/<url>([\s\S]*?)<\/url>/gi)].map((m) => {
    const page = (String(m[1]).match(/^\s*<loc>\s*(?:<!\[CDATA\[)?([^<\]]+)/) || [])[1] || tag(m[1], "loc")[0];
    // each <image:image> with its own caption / title (product URLs can be bare codes: the caption names the product)
    const blocks = [...String(m[1]).matchAll(/<image:image>([\s\S]*?)<\/image:image>/gi)].map((b) => ({ loc: one(b[1], "loc"), caption: one(b[1], "title") || one(b[1], "caption") })).filter((x) => x.loc);
    const images = blocks.length ? blocks : [...String(m[1]).matchAll(/<image:loc>\s*(?:<!\[CDATA\[)?([^<\]]+)/gi)].map((x) => ({ loc: decode(x[1].trim()), caption: null }));
    return { page: page ? decode(page.trim()) : null, images };
  }).filter((x) => x.page);
}
const isIndex = (xml) => /<sitemapindex/i.test(xml);
const pathWords = (u) => { try { return decodeURIComponent(new URL(u).pathname).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); } catch { return []; } };
const score = (u, words) => { const w = new Set(pathWords(u)); return words.filter((x) => w.has(x)).length; };
const textScore = (t, words) => { const w = new Set(String(t).toLowerCase().split(/[^a-z0-9]+/)); return words.filter((x) => w.has(x)).length; };
// image-CDN resize parameters dropped, so the original (high-resolution) file is fetched: Salesforce /dw/image/, Shopify _300x
export const fullSize = (u) => /\/dw\/image\/v2\//.test(u) ? u.replace(/\?.*$/, "") : u.replace(/(cdn\.shopify\.com\/.*?)_\d+x\d*(\.\w+)/, "$1$2");

// og:image, twitter:image, JSON-LD Product.image (+ og:title, image width)
export function pageImages(html) {
  const meta = (p) => { const m = String(html).match(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]*>`, "i")); return m ? decode((m[0].match(/content=["']([^"']+)/i) || [])[1] || "") || null : null; };
  const out = [];
  const title = meta("og:title") || (String(html).match(/<title[^>]*>([^<]+)/i) || [])[1]?.trim() || null;
  const w = Number(meta("og:image:width")) || undefined;
  for (const s of String(html).matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let j; try { j = JSON.parse(s[1]); } catch { continue; }
    const walk = (x) => { if (!x || typeof x !== "object") return; if (Array.isArray(x)) return x.forEach(walk); const t = [].concat(x["@type"] || []);
      if (t.includes("Product")) for (const im of [].concat(x.image || [])) { const u = typeof im === "string" ? im : im?.url || im?.contentUrl; if (u) out.push({ url: u, title: x.name || title, width: Number(im?.width) || undefined }); }
      if (x["@graph"]) walk(x["@graph"]); };
    walk(j);
  }
  for (const p of ["og:image", "og:image:secure_url", "twitter:image"]) { const u = meta(p); if (u) out.push({ url: u, title, width: p.startsWith("og") ? w : undefined }); }
  return out;
}

const blocked = (status, text) => status === 403 || status === 429 || /captcha|cf-chl|are you a robot|unusual traffic|access denied/i.test(String(text).slice(0, 5000));

/**
 * @param {{ brand: string, product: string, domains?: string[], fetchImpl?: any, maxFetches?: number, gapMs?: number, maxPages?: number, brands?: any, sleep?: (ms: number) => Promise<void> }} o
 * @returns {Promise<{ url: string, page: string, host: string, title: string, thumb: string, width?: number, official: true, score: number }[] & { notes?: string[], blocked?: string|null, fetches?: number }>}
 */
export async function officialProductImages(o) {
  const fetchImpl = o.fetchImpl || globalThis.fetch, maxFetches = o.maxFetches ?? 8, gapMs = o.gapMs ?? 1000, maxPages = o.maxPages ?? 4;
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  let domains = o.domains;
  if (!domains) { try { domains = findBrand(o.brands || loadBrands(), o.brand, o.product)?.domains || []; } catch { domains = []; } }
  const hosts = [...new Set(domains.map((d) => String(d).replace(/^https?:\/\//, "").split("/")[0]).filter(Boolean))];
  const { all, specific } = productWords(o.brand, o.product);
  const out = /** @type {any} */ ([]); out.notes = []; out.blocked = null; out.fetches = 0;
  if (!hosts.length || !all.length) { out.notes.push(hosts.length ? "no product words" : "no official domains known"); return out; }
  let last = 0;
  const get = async (url) => {
    if (out.fetches >= maxFetches || out.blocked) return null;
    const wait = last + gapMs - Date.now(); if (out.fetches && wait > 0) await sleep(wait);
    out.fetches++; last = Date.now();
    let r, text;
    try { r = await fetchImpl(url, { headers: { "User-Agent": OFFICIAL_UA, Accept: "text/html,application/xml,text/xml,text/plain;q=0.9,*/*;q=0.5" }, redirect: "follow", signal: AbortSignal.timeout(15000) }); text = await r.text(); }
    catch (e) { out.notes.push(`${url}: ${String(e.message).slice(0, 60)}`); return null; }
    if (blocked(r.status, text)) { out.blocked = `${new URL(url).host} answered ${r.status === 200 ? "with a bot check" : "HTTP " + r.status} — stopped, not bypassed`; return null; }
    if (!r.ok) { out.notes.push(`${url}: HTTP ${r.status}`); return null; }
    return text;
  };
  const found = new Map();
  const add = (img, page, title, s, width) => { let u; try { u = new URL(img, page).href; } catch { return; } if (!/^https?:/.test(u) || found.has(u)) return; const host = new URL(page).host.replace(/^www\./, "");
    found.set(u, { url: u, thumb: u, page, host, title: String(title || pathWords(page).join(" ")).trim(), ...(width ? { width } : {}), official: true, score: s }); };

  for (const host of hosts) {
    if (out.blocked || out.fetches >= maxFetches) break;
    const base = `https://${host}`;
    const robotsTxt = await get(`${base}/robots.txt`);
    if (out.blocked) break;
    const robots = parseRobots(robotsTxt || "");
    const ok = (u) => { try { const x = new URL(u); return allowed(robots, x.pathname + x.search); } catch { return false; } };
    const queue = (robots.sitemaps.length ? robots.sitemaps : [`${base}/sitemap.xml`]).filter(ok);
    const pages = [];
    while (queue.length && out.fetches < maxFetches && !out.blocked) {
      // product sitemaps first ("product", then the product words, in the sitemap's own address)
      // and the Indian locale (en-in / en_IN) first, image sitemaps before plain ones
      const rank = (u) => score(u, specific) * 2 + (/product/i.test(u) ? 2 : 0) + (/image/i.test(u) ? 1 : 0) + (/[-_/](?:en[-_])?in(?:[-_./]|$)/i.test(u) ? 4 : 0);
      queue.sort((a, b) => rank(b) - rank(a));
      const sm = queue.shift(), xml = await get(sm);
      if (!xml) continue;
      if (isIndex(xml)) { for (const loc of tag(xml, "loc")) if (ok(loc) && !queue.includes(loc)) queue.push(loc); continue; }
      for (const e of parseUrlset(xml)) {
        if (!e.images.length) { const s = score(e.page, all); if (score(e.page, specific)) pages.push({ page: e.page, s }); continue; }
        for (const im of e.images) {
          const text = `${e.page} ${im.caption || ""}`;
          if (!textScore(text, specific)) continue;
          // detail shots (strap, clasp, back, zoom) rank below the whole-product front view
          const s = textScore(text, all) + (/front|packshot|main/i.test(im.caption || "") ? 0.5 : 0) - (/zoom|strap|clasp|back view|detail|close-?up/i.test(im.caption || "") ? 1 : 0);
          add(fullSize(im.loc), e.page, im.caption, s);
        }
      }
      if (found.size >= 40) break;
    }
    // pages without image:loc: read og:image / twitter:image / JSON-LD Product.image from the best few
    if (found.size < 4) for (const p of pages.sort((a, b) => b.s - a.s).filter((p) => ok(p.page)).slice(0, maxPages)) {
      const html = await get(p.page); if (!html) continue;
      for (const im of pageImages(html)) add(im.url, p.page, im.title, p.s, im.width);
    }
    if (found.size) break;
  }
  if (out.blocked) out.notes.push(out.blocked);
  const brandLow = String(o.brand || "").toLowerCase();
  out.push(...[...found.values()].sort((a, b) => b.score - a.score || (b.width || 0) - (a.width || 0))
    .map((x) => ({ ...x, title: x.title.toLowerCase().includes(brandLow) ? x.title : `${o.brand} ${x.title}` })));
  return out;
}

// For callers: official pictures first unless turned off; tests with a fake fetch pass `officialImages` explicitly.
export function officialFinder(o) {
  if (o.officialImages === false) return async () => [];
  if (typeof o.officialImages === "function") return o.officialImages;
  if (o.fetchImpl && o.fetchImpl !== globalThis.fetch) return async () => [];
  return (args) => officialProductImages({ ...args, fetchImpl: globalThis.fetch }).catch(() => []);
}
