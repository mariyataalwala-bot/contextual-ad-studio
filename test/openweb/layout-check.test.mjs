// The text layout gate: every word whole inside the canvas and its margins, never clipped, never overlapping, readable.
/* global document, getComputedStyle */
import test from "node:test";
import assert from "node:assert/strict";
import { textLayout, fixTextLayout, layoutIssues, withLayout } from "../../openweb/lib/layout-check.mjs";
import { geometryIssues } from "../../openweb/lib/qa.mjs";

const AD = (inner) => `<div id="ad" style="position:absolute;left:20px;top:40px;width:360px;height:200px;background:#fff;font-family:Arial">${inner}</div>`;

async function page(html) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch(), p = await browser.newPage({ viewport: { width: 412, height: 600 } });
  await p.setContent(`<body style="margin:0">${html}</body>`);
  return { p, close: () => browser.close() };
}
const run = (p, opts = {}) => p.evaluate(`(${textLayout})(document.getElementById("ad"), ${JSON.stringify(opts)})`);
const checks = (r) => r.issues.map((i) => i.check).sort();

test("a clean layout passes", async () => {
  const { p, close } = await page(AD(`<h1 style="position:absolute;left:20px;top:20px;margin:0;font-size:28px;color:#111">New flavour</h1>
    <p style="position:absolute;left:20px;top:70px;margin:0;font-size:14px;color:#333">One short supporting line</p>
    <a style="position:absolute;left:20px;top:140px;padding:8px 14px;background:#0a3cff;color:#fff;font-size:14px">Shop now</a>`));
  try {
    const r = await run(p);
    assert.deepEqual(r.issues, []);
    assert.equal(r.texts.length, 3);
  } finally { await close(); }
});

test("cut, outside, inside the margin, too small, overlapping and low-contrast text are all caught", async () => {
  const { p, close } = await page(AD(`
    <div style="position:absolute;left:20px;top:10px;width:120px;overflow:hidden;white-space:nowrap"><span style="font-size:22px;color:#000">A headline far too long for its box</span></div>
    <div style="position:absolute;left:20px;top:50px;width:100px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:14px;color:#000">Ellipsis hides these words</div>
    <p style="position:absolute;left:300px;top:80px;margin:0;font-size:16px;white-space:nowrap;color:#000">Runs past the right</p>
    <p style="position:absolute;left:3px;top:120px;margin:0;font-size:12px;color:#000">Hugs the edge</p>
    <p style="position:absolute;left:200px;top:120px;margin:0;font-size:8px;color:#000">tiny legal line</p>
    <p style="position:absolute;left:30px;top:150px;margin:0;font-size:18px;color:#000">First line here</p>
    <p style="position:absolute;left:40px;top:156px;margin:0;font-size:18px;color:#000">Second on top</p>
    <p style="position:absolute;left:220px;top:160px;margin:0;font-size:14px;color:#ddd">Pale words</p>`));
  try {
    const r = await run(p), c = checks(r);
    for (const k of ["text_clipped", "outside_canvas", "safe_margin", "too_small", "text_overlap", "contrast"]) assert.ok(c.includes(k), `${k} missing from ${c.join(",")}`);
    assert.ok(r.issues.some((i) => /ellipsis/.test(i.what)));
    assert.ok(r.issues.filter((i) => i.check !== "contrast").every((i) => i.severity === "critical"));
  } finally { await close(); }
});

test("words on a picture with no backing are reported; text mid-animation is not measured yet", async () => {
  const { p, close } = await page(AD(`<div style="position:absolute;inset:0;background:url(data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==) center/cover">
    <p style="position:absolute;left:30px;top:30px;margin:0;font-size:20px;color:#fff">On the photo</p></div>
    <p id="mv" style="position:absolute;left:400px;top:150px;margin:0;font-size:16px;color:#000">Sliding in</p>`));
  try {
    await p.evaluate(() => document.getElementById("mv").animate([{ transform: "translateX(0)" }, { transform: "translateX(-300px)" }], { duration: 60000 }));
    const r = await run(p);
    assert.deepEqual(checks(r), ["contrast"]);
    assert.match(r.issues[0].what, /no backing/);
    assert.equal(r.texts.find((t) => t.text === "Sliding in").still, false);
  } finally { await close(); }
});

test("the fixer wraps a line before shrinking it, never goes below 10 px, and leaves the rest for the gate", async () => {
  const { p, close } = await page(AD(`<div id="a" style="position:absolute;left:20px;top:20px;width:200px;overflow:hidden;white-space:nowrap;font-size:30px">Shrink this whole headline to fit</div>
    <div id="b" style="position:absolute;left:20px;top:160px;width:60px;overflow:hidden;white-space:nowrap;font-size:16px">Supercalifragilisticexpialidocious</div>`));
  try {
    const f = await p.evaluate(`(${fixTextLayout})(document.getElementById("ad"))`);
    assert.deepEqual(f, { shrunk: 1, left: 1 });
    const sizes = await p.evaluate(() => ["a", "b"].map((i) => parseFloat(getComputedStyle(document.getElementById(i)).fontSize)));
    assert.equal(sizes[0], 30);   // wrapped onto two lines instead of shrinking
    assert.equal(await p.evaluate(() => getComputedStyle(document.getElementById("a")).whiteSpace), "normal");
    assert.equal(sizes[1], 10);
    const r = await run(p);
    assert.deepEqual(r.issues.map((i) => i.check), ["text_clipped"]);
  } finally { await close(); }
});

test("works inside a shadow root, and withLayout merges with an existing geometry sampler", async () => {
  const { p, close } = await page(`<div id="ad" style="position:absolute;left:0;top:0;width:300px;height:150px"></div>`);
  try {
    await p.evaluate(() => { const h = document.getElementById("ad"); h.attachShadow({ mode: "open" }).innerHTML = `<div style="position:absolute;inset:0;background:#000"><b style="position:absolute;left:290px;top:20px;color:#fff;font-size:16px;white-space:nowrap">Off the edge</b></div>`; });
    const g = await p.evaluate(`${withLayout("(h) => ({ kind: 'vox', card: { x: 0, y: 0, w: 300, h: 150 } })")}(document.getElementById("ad"))`);
    assert.equal(g.kind, "vox");
    assert.deepEqual(g.layout.issues.map((i) => i.check), ["outside_canvas"]);
    const only = await p.evaluate(`${withLayout()}(document.getElementById("ad"))`);
    assert.equal(only.kind, "layout");
  } finally { await close(); }
});

test("sampled reports become blocking QA issues, once per problem with the later moments kept", () => {
  const layout = { issues: [{ check: "text_clipped", severity: "critical", text: "Big sale", what: "“Big sale” is cut off — a box around it cuts it off", fix: "Shorten." }] };
  const samples = [{ t: 1.2, geom: { kind: "layout", layout } }, { t: 2.4, geom: { kind: "layout", layout } }];
  const li = layoutIssues(samples);
  assert.equal(li.length, 1);
  assert.equal(li[0].check, "safe_margins");
  assert.deepEqual(li[0].also, [2.4]);
  const gi = geometryIssues(samples);
  assert.equal(gi.filter((i) => i.source === "layout").length, 1);
  assert.equal(gi[0].severity, "critical");
});

test("text waiting out an animation delay is moving, and a control's one-letter glyph is an icon, not copy", async () => {
  const { p, close } = await page(AD(`<div style="position:absolute;left:0;right:0;bottom:0;height:60px;overflow:hidden;background:#fff">
      <p id="up" style="position:absolute;left:20px;top:70px;margin:0;font-size:16px;color:#000">Slides up later</p></div>
    <i style="position:absolute;right:2px;top:2px;width:14px;height:14px;font:600 8px/14px system-ui;font-style:normal;text-align:center;color:#888">×</i>`));
  try {
    await p.evaluate(() => document.getElementById("up").animate([{ transform: "translateY(0)" }, { transform: "translateY(-60px)" }], { duration: 500, delay: 60000, fill: "forwards" }));
    const r = await run(p);
    assert.deepEqual(r.issues, []);
    assert.equal(r.texts.find((t) => t.text === "Slides up later").still, false);
  } finally { await close(); }
});

test("a plain colour gradient is judged by its colours; only a real picture is 'no backing'", async () => {
  const { p, close } = await page(AD(`<div style="position:absolute;left:0;right:0;bottom:0;height:80px;background:linear-gradient(180deg,#ffffff 0%,#fafbfc 100%)">
      <p style="position:absolute;left:20px;top:20px;margin:0;font-size:18px;color:#111">Readable on white</p>
      <p style="position:absolute;left:220px;top:20px;margin:0;font-size:14px;color:#eee">Too pale</p></div>`));
  try {
    const r = await run(p);
    assert.deepEqual(r.issues.map((i) => i.text), ["Too pale"]);
    assert.match(r.issues[0].what, /weak contrast/);
  } finally { await close(); }
});

test("trailing letter-spacing after the last letter is not counted as words running past their box", async () => {
  const { p, close } = await page(AD(`<div style="position:absolute;left:20px;top:20px;overflow:hidden;font:700 20px Arial;letter-spacing:4px;white-space:nowrap" id="t">TRACKED</div>`));
  try {
    await p.evaluate(() => { const t = document.getElementById("t"); const r = document.createRange(); r.selectNodeContents(t); t.style.width = (r.getBoundingClientRect().width - 3) + "px"; });
    const r = await run(p);
    assert.deepEqual(r.issues, []);
  } finally { await close(); }
});
