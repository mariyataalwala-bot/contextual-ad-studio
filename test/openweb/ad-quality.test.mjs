// Ad quality (Nov 2026): the product is never a raw white box. A cut-out rises free; a photo on a plain background
// stands in an arch of that same colour; any other photo is a framed card. No bars under headlines or chips.
import { test } from "node:test";
import assert from "node:assert/strict";
import { voxHtml } from "../../openweb/lib/vox.mjs";
import { previewHtml } from "../../openweb/lib/twoinone-preview.mjs";
import { withRealName } from "../../openweb/lib/studio.mjs";

const vox = (extra) => voxHtml("vox-break", { brand: "Dyson", headline: "Then meets now.", cta: "Shop now", colour: "#111111", productUrl: "p.png", productName: "Dyson Supersonic hair dryer", side: "left", ...extra });

test("In-Image band: a cut-out rises free, a plain-background photo stands in an arch of its own colour, another photo is a card", () => {
  assert.match(vox({ productMode: "plain-bg" }), /class="vph vph-break vb-cut"/);
  const arch = vox({ productMode: "photo", productBg: "#FFFFFF" });
  assert.match(arch, /class="vph vph-break vb-arch" style="--stage:#ffffff"/);
  assert.match(vox({ productMode: "photo" }), /class="vph vph-break vb-card"/);
  assert.match(vox({ productMode: "photo", productBg: "not a colour" }), /vb-card/, "a bad colour is never written into the page");
  // the band keeps the article photo in view: it is a band at the bottom, with a soft top edge, never a full cover
  assert.match(arch, /\.vs\.vs-break\{position:absolute;left:0;right:0;bottom:0;--bh:clamp\(76px,max\(28cqh,19cqw\),38cqh\)/, "the band is about a third of the photo, at most 38%");
  assert.match(arch, /\.vs\.vs-break::before\{/);
});

const base = { brand: "Sensodyne", product: "toothpaste", publisher: "P", article: { headline: "h", url: "https://x.test/a", paragraphs: ["a"] }, video: { kind: "file", src: "v.mp4" } };

test("2-in-1 panel: a photo on a plain background stands in an arch of that colour, in the opening and in the panel", () => {
  const h = previewHtml({ ...base, panel: { colour: "#e30613", logo: "l.png", product: "p.png", productMode: "photo", productBg: "#ffffff", headline: "Helps beat sensitivity fast", cta: "Buy now" } });
  assert.match(h, /class="pprod photo arch" style="--stage:#ffffff"/);
  assert.match(h, /class="ip photo arch" style="--stage:#ffffff"/);
  const plain = previewHtml({ ...base, panel: { colour: "#e30613", logo: "l.png", product: "p.png", productMode: "photo", headline: "Helps beat sensitivity fast", cta: "Buy now" } });
  assert.doesNotMatch(plain, /class="pprod[^"]* arch"/);
});

test("2-in-1 panel: no bar under the headline and none under the chips", () => {
  const h = previewHtml({ ...base, panel: { colour: "#e30613", logo: "l.png", product: "p.png", productMode: "alpha", headline: "Helps beat sensitivity fast", cta: "Buy now", chips: ["Rapid Relief"] } });
  assert.doesNotMatch(h, /\.ptop h2:after\{content/); assert.doesNotMatch(h, /\.strip span:after\{content/);
  assert.doesNotMatch(h, /text-decoration:\s*underline/);
});

test("a publisher page that refuses the recording browser: our own copy of the article carries its headline, text and photo, escaped", async () => {
  const { articleCopyHtml } = await import("../../openweb/lib/mock.mjs");
  const h = articleCopyHtml({ publisher: "News18", headline: "Petrol, Diesel <b>or</b> EV?", url: "https://www.news18.com/auto/x.html", image: "https://images.news18.com/p1.jpg", caption: "A CNG pump", paragraphs: ["First paragraph of the story.", "Second & last."] });
  assert.match(h, /<h1>Petrol, Diesel &lt;b&gt;or&lt;\/b&gt; EV\?<\/h1>/);
  assert.match(h, /<img src="https:\/\/images\.news18\.com\/p1\.jpg"/); assert.match(h, /news18\.com/); assert.match(h, /Second &amp; last\./);
  assert.match(h, /width=device-width/, "a phone layout, so the recorder accepts it");
  assert.equal((h.match(/<p>/g) || []).length, 2, "the article's own paragraphs, so the page is not judged empty");
});

test("non-negotiable: an ad without the advertised product in it is never approved", async () => {
  const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path");
  const { runQa } = await import("../../openweb/lib/qa.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mk-gate-"));
  const qa = await runQa({ productRequired: true, hasProduct: false, file: path.join(dir, "missing.mp4"), kind: "inimage", ask: null, workDir: dir, brand: "Honda", product: "car", texts: [] });
  const gate = qa.issues.find((i) => /advertised product is not in this ad/.test(i.what));
  assert.ok(gate, "the missing product is reported"); assert.equal(gate.severity, "critical"); assert.equal(qa.approved, false);
  const ok = await runQa({ productRequired: true, hasProduct: true, file: path.join(dir, "missing.mp4"), kind: "inimage", ask: null, workDir: dir, brand: "Honda", product: "car", texts: [] });
  assert.ok(!ok.issues.some((i) => /advertised product is not in this ad/.test(i.what)));
});

test("copy: a line that already names the real product is left alone", () => {
  assert.equal(withRealName("Sensodyne Rapid Relief toothpaste", "toothpaste", "Sensodyne Rapid Relief", "Sensodyne"), "Sensodyne Rapid Relief toothpaste");
  assert.equal(withRealName("Fast relief toothpaste", "toothpaste", "Sensodyne Rapid Relief", "Sensodyne"), "Fast relief Rapid Relief");
});

test("In-Image logo: optical size by area, never stretched, inside its box; an unmeasured logo gets a plate", async () => {
  const { logoSize } = await import("../../openweb/lib/vox.mjs");
  const sq = logoSize(1, 30, 999, 999), wide = logoSize(5, 30, 999, 999);
  assert.deepEqual(sq, { w: 30, h: 30 });
  assert.ok(Math.abs(wide.w * wide.h - 900) < 2, "a 5:1 wordmark covers the same area as the square mark");
  assert.ok(Math.abs(wide.w / wide.h - 5) < 0.05, "its shape is kept");
  const capped = logoSize(8, 40, 60, 50); assert.ok(capped.w <= 60 && Math.abs(capped.w / capped.h - 8) < 0.1, "scaled down to fit, never stretched");
  assert.match(vox({ productMode: "alpha", logoUrl: "l.png" }), /class="vlg vlg-tab"/, "no measured ink: a plate that hugs the logo");
  assert.match(vox({ productMode: "alpha", logoUrl: "l.png", logoInk: "#ffffff" }), /<div class="vlg"><img/, "a white logo on a dark band goes straight on it");
});

test("expandables: every logo is sized optically by the shared rule", async () => {
  const { expandablePreview, EXPANDABLE_FORMATS, LOGO_FIT_JS } = await import("../../openweb/lib/expandable.mjs");
  for (const f of /** @type {("corner"|"velocity"|"hangtime"|"skin")[]} */ (EXPANDABLE_FORMATS)) {
    const h = expandablePreview({ brand: "B", logo: "https://a.test/l.png", colour: "#112233", headline: "H", cta: "Go" }, f);
    assert.match(h, /data-logo-h="\d+" data-logo-mw="\d+" data-logo-mh="\d+"/, f);
    assert.ok(h.includes(LOGO_FIT_JS), f);
  }
});
