// Article search is always on: with no Firecrawl key (or when Firecrawl fails) the free news search answers
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeFirecrawl, freeNewsSearch } from "../../openweb/lib/discover.mjs";

const rss = `<rss><channel><item><title>Watch &amp; style</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3a%2f%2fwww.news18.com%2flifestyle%2fwatch-123.html&amp;c=1</link><description>A <b>watch</b> story</description><pubDate>Tue, 04 Nov 2026 10:00:00 GMT</pubDate></item></channel></rss>`;
const okFetch = async () => ({ ok: true, status: 200, text: async () => rss });

test("free news search decodes the real article address", async () => {
  const r = await freeNewsSearch("site:news18.com watch", { fetchImpl: okFetch });
  assert.equal(r[0].url, "https://www.news18.com/lifestyle/watch-123.html");
  assert.equal(r[0].title, "Watch & style");
  assert.equal(r[0].description, "A watch story");
});

test("search stays on with no key, and falls back when Firecrawl fails", async () => {
  const noKey = makeFirecrawl({ key: null, fetchImpl: okFetch });
  assert.equal(noKey.enabled, true);
  assert.equal((await noKey.search("site:news18.com watch")).results.length, 1);
  const failing = async (u) => String(u).includes("firecrawl") ? { ok: false, status: 402, json: async () => ({ error: "no credits" }) } : okFetch();
  const r = await makeFirecrawl({ key: "k", fetchImpl: failing, retries: 0 }).search("site:news18.com watch");
  assert.equal(r.results.length, 1);
});
