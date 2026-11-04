// GumGum-style expandable formats: each one renders a full preview page and escapes the copy
import { test } from "node:test";
import assert from "node:assert/strict";
import { expandablePreview, EXPANDABLE_FORMATS } from "../../openweb/lib/expandable.mjs";

const o = { brand: "Test <b>", headline: "Hi <script>x</script>", subline: "Line", cta: "Shop now", colour: "#e31b23", accent: "#ffffff", productUrl: "https://a.test/p.png", logoUrl: null };

test("expandable: every format renders a page, copy escaped, unknown format refused", () => {
  assert.deepEqual(EXPANDABLE_FORMATS, ["corner", "velocity", "hangtime", "skin"]);
  for (const f of EXPANDABLE_FORMATS) {
    const h = expandablePreview(o, f);
    assert.match(h, /^<!doctype html>/i, f);
    assert.ok(!h.includes("<script>x</script>"), `${f}: copy escaped`);
  }
  assert.throws(() => expandablePreview(o, "nope"), /Unknown expandable format/);
});
