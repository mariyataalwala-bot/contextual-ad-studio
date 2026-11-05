// Official product pictures from the brand's own sitemaps: matching, ranking, bounded fetches, robots.txt and blocks.
import test from "node:test";
import assert from "node:assert/strict";
import { officialProductImages, parseRobots, allowed, pageImages } from "../../openweb/lib/official-images.mjs";

const H = "https://www.brand.test";
const SITE = {
  "/robots.txt": "User-agent: *\nDisallow: /private/\nSitemap: https://www.brand.test/sitemap_index.xml\n",
  "/sitemap_index.xml": `<?xml version="1.0"?><sitemapindex><sitemap><loc>${H}/sitemap-blog.xml</loc></sitemap><sitemap><loc>${H}/sitemap-products.xml</loc></sitemap><sitemap><loc>${H}/private/sitemap-secret.xml</loc></sitemap></sitemapindex>`,
  "/sitemap-products.xml": `<urlset xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
    <url><loc>${H}/watches/prx-powermatic-80-steel</loc><image:image><image:loc>${H}/img/prx-pm80.png</image:loc><image:title>Tissot PRX Powermatic 80</image:title></image:image></url>
    <url><loc>${H}/watches/prx-quartz</loc></url>
    <url><loc>${H}/watches/seastar-1000</loc><image:image><image:loc>${H}/img/seastar.png</image:loc></image:image></url>
    <url><loc>${H}/watches/prx-powermatic-80-gold</loc><image:image><image:loc>${H}/img/prx-gold.png</image:loc></image:image></url></urlset>`,
  "/watches/prx-quartz": `<html><head><meta property="og:image" content="${H}/img/prx-quartz.jpg"><meta property="og:image:width" content="1200"><meta property="og:title" content="Tissot PRX Quartz"></head></html>`,
};
const fake = (site = SITE, calls = []) => async (url) => { const p = new URL(url).pathname; calls.push(p); const body = site[p];
  return { ok: body !== undefined && body !== 403, status: body === 403 ? 403 : body === undefined ? 404 : 200, text: async () => body === 403 ? "Forbidden" : body ?? "" }; };
const run = (extra = {}) => officialProductImages({ brand: "Tissot", product: "PRX watch", domains: ["www.brand.test"], gapMs: 0, ...extra });

test("image:loc pictures of matching products, ranked by word match; never the Disallowed sitemap", async () => {
  const calls = [];
  const r = await run({ fetchImpl: fake(SITE, calls), product: "PRX Powermatic watch" });
  assert.equal(r[0].official, true);
  assert.ok(r.slice(0, 2).every((x) => /prx-(pm80|gold)/.test(x.url)), r.map((x) => x.url).join());
  assert.ok(!r.some((x) => /seastar/.test(x.url)));
  assert.ok(!calls.includes("/private/sitemap-secret.xml"));
  assert.equal(r[0].host, "brand.test");
  assert.match(r[0].title, /Tissot/);
});

test("product pages without image:loc: og:image read", async () => {
  const site = { ...SITE, "/sitemap-products.xml": SITE["/sitemap-products.xml"].replace(/<image:image>.*?<\/image:image>/g, "") };
  const r = await run({ fetchImpl: fake(site) });
  const q = r.find((x) => /prx-quartz\.jpg/.test(x.url));
  assert.ok(q); assert.equal(q.width, 1200); assert.equal(q.page, `${H}/watches/prx-quartz`);
});

test("fetches are bounded and spaced", async () => {
  const calls = [], idx = `<sitemapindex>${Array.from({ length: 30 }, (_, i) => `<sitemap><loc>${H}/s${i}.xml</loc></sitemap>`).join("")}</sitemapindex>`;
  const slept = [];
  await run({ fetchImpl: fake({ ...SITE, "/sitemap_index.xml": idx }, calls), maxFetches: 8, gapMs: 1000, sleep: async (ms) => { slept.push(ms); } });
  assert.equal(calls.length, 8);
  assert.ok(slept.length >= 6);
});

test("a 403 stops the walk and is reported", async () => {
  const calls = [];
  const r = await run({ fetchImpl: fake({ ...SITE, "/sitemap_index.xml": 403 }, calls) });
  assert.equal(r.length, 0); assert.match(r.blocked, /403/); assert.equal(calls.length, 2);
});

test("robots and page parsing", () => {
  const rb = parseRobots("User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /cart\nAllow: /cart/public\nSitemap: https://x/s.xml");
  assert.deepEqual(rb.sitemaps, ["https://x/s.xml"]);
  assert.equal(allowed(rb, "/cart/x"), false); assert.equal(allowed(rb, "/cart/public/a"), true); assert.equal(allowed(rb, "/watches"), true);
  const imgs = pageImages(`<script type="application/ld+json">{"@type":"Product","name":"Tissot PRX","image":["https://a/p.jpg"]}</script><meta name="twitter:image" content="https://a/t.jpg">`);
  assert.deepEqual(imgs.map((x) => x.url), ["https://a/p.jpg", "https://a/t.jpg"]);
});
