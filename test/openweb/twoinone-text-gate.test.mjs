// The 2-in-1 opening and unit through the text layout gate, the way the export measures them (in a shadow root over a
// page): every opening layout keeps its words whole, inside the safe margins, readable and apart.
import test from "node:test";
import assert from "node:assert/strict";
import { unitParts, INTRO_LAYOUTS } from "../../openweb/lib/twoinone-preview.mjs";
import { textLayout } from "../../openweb/lib/layout-check.mjs";

const PX = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
/** @type {any} */
const base = { brand: "Fizz", product: "cola", publisher: "P", article: { headline: "H", url: "https://x.test/a", published: null, paragraphs: ["A paragraph.", "Two.", "Three."], hero: null }, video: { kind: "file", src: PX } };
const panel = { colour: "#d81f26", logo: PX, logoInk: "#ffffff", product: PX, productMode: "cut", opener: "Cold, crisp and ready for the long summer afternoons ahead", headline: "Open happiness", cta: "Buy now", productName: "Fizz Cola" };
const range = [{ name: "Fizz Cola", src: PX }, { name: "Fizz Lime", src: PX }, { name: "Fizz Orange", src: PX }];

test("each 2-in-1 opening layout passes the text gate while it is on screen", { timeout: 90000 }, async () => {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    for (const layout of INTRO_LAYOUTS) {
      const parts = unitParts({ ...base, panel: { ...panel, layout, ...(layout === "range" ? { range } : {}) } });
      const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
      await page.setContent("<body style='margin:0'><p>article</p></body>");
      await page.evaluate(`(()=>{const host=document.createElement("div");host.id="mk-2in1";host.style.cssText="all:initial;position:fixed;inset:0;z-index:2147483647";document.body.appendChild(host);
        const root=host.attachShadow({mode:"open"});root.innerHTML=${JSON.stringify(`<style>${parts.css}</style>${parts.html}`)};${parts.js};window.__mk=mkInit(root);})()`);
      await page.evaluate("window.__mk.open()");
      await page.waitForTimeout(2600);   // the opening's words have arrived
      const r = await page.evaluate(`(${textLayout})(document.getElementById("mk-2in1"), { area: "#intro" })`);
      assert.ok(r && r.texts.length > 0, `${layout}: the opening's words are measured`);
      assert.deepEqual(r.issues.filter((i) => i.severity === "critical").map((i) => i.what), [], `${layout}: ${JSON.stringify(r.issues)}`);
      await page.close();
    }
  } finally { await browser.close(); }
});
