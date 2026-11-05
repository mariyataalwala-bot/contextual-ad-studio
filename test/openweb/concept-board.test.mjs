// The brief (nothing the client did not write becomes a claim) and the concept board (ten or more different ideas).
import test from "node:test";
import assert from "node:assert/strict";
import { extractBrief, briefGaps, briefText, inBrief, allowedClaims } from "../../openweb/lib/creative-brief.mjs";
import { validateBoard, selectConcepts, chooseConcept, makeConceptBoard, boardPrompt, lineProblem, loadReference, territoryGroups, TERRITORIES, MIN_CONCEPTS } from "../../openweb/lib/concept-board.mjs";

const CLIENT = "Launch of Maggi Masala Oats. Audience: working women 25-40 in metros. Objective: trial. Mandatory claim: \"Made with 100% whole grain oats\". Disclaimer: *Serving suggestion. CTA: Buy now.";

test("the brief keeps only the claims the client actually wrote", async () => {
  const ask = async () => ({ objective: "trial", target_audience: "working women 25-40 in metros", mandatory_claims: ["Made with 100% whole grain oats", "India's healthiest breakfast"], mandatory_disclaimers: ["*Serving suggestion"], cta: "Buy now" });
  const b = await extractBrief({ brand: "Maggi", product: "Masala Oats", briefText: CLIENT, ask, guideline: { colour_system: [{ hex: "#e30613", role: "primary" }] } });
  assert.deepEqual(b.brief.mandatory_claims.value, ["Made with 100% whole grain oats"]);
  assert.equal(b.brief.mandatory_claims.source, "client brief");
  assert.deepEqual(b.dropped, ["mandatory_claims: “India's healthiest breakfast”"]);
  assert.equal(b.brief.brand_colours.source, "brand guideline");
  assert.equal(b.brief.logo_requirements.source, "MediaKart rule");
  assert.deepEqual(allowedClaims(b), ["Made with 100% whole grain oats"]);
});

test("without a client brief nothing is claimed and the gaps are named", async () => {
  const b = await extractBrief({ brand: "Maggi", product: "Masala Oats", placement: { platform: "In-Image, phone", aspect: "the article photo's" } });
  assert.equal(b.hadClientBrief, false);
  assert.equal(b.brief.mandatory_claims.source, "not supplied");
  assert.match(briefText(b), /mandatory claims: NONE — do not write any claim/);
  assert.deepEqual(briefGaps(b), ["objective", "target_audience", "required_messaging", "cta", "mandatory_disclaimers"]);
  assert.equal(b.brief.platform_placement.value, "In-Image, phone");
});

test("inBrief needs the client's words and numbers", () => {
  assert.ok(inBrief("made with 100% whole grain oats", CLIENT));
  assert.ok(!inBrief("Made with 90% whole grain oats", CLIENT));
  assert.ok(!inBrief("Tastiest oats in India", CLIENT));
});

const mk = (i, over = {}) => ({ name: `Concept ${i}`, territory: TERRITORIES[i % TERRITORIES.length], idea: `idea${i} alpha${i} beta${i} gamma${i}`, visual_execution: `scene${i} moves${i} lands${i}`,
  product_placement: "the pack whole, large, on the stripe", headline: `Headline ${"ABCDEFGHIJKLMNOP"[i]}`, support: "", cta: "Buy now", art_direction: { palette: ["#e30613", "#ffffff"], type: "Anton, stacked", lighting: "soft", composition: "diagonal" },
  why: "fits", format: "full-then-stripe", device: i % 2 ? "full-takeover" : "ingredient-burst", needs_generated_imagery: false, scores: { stopping_power: 5 + (i % 5), brand_fit: 7, article_fit: 6, feasibility: 8 }, ...over });

test("a board needs ten different concepts over seven territories and clean copy", () => {
  const good = { concepts: Array.from({ length: 12 }, (_, i) => mk(i)) };
  assert.deepEqual(validateBoard(good).problems, []);
  const few = validateBoard({ concepts: good.concepts.slice(0, 6) });
  assert.ok(few.problems.some((p) => /only 6 concepts/.test(p)));
  const same = validateBoard({ concepts: [...good.concepts.slice(0, 11), mk(0, { name: "Copy", headline: "Other" })] });
  assert.ok(same.problems.some((p) => /are the same idea/.test(p)));
  const claim = validateBoard({ concepts: [...good.concepts.slice(0, 11), mk(11, { headline: "India's best oats" })] });
  assert.ok(claim.problems.some((p) => /claim the brief did not supply/.test(p)));
  const drawn = validateBoard({ concepts: [...good.concepts.slice(0, 11), mk(11, { visual_execution: "sparkles swirl around the pack" })] });
  assert.ok(drawn.problems.some((p) => /drawn decoration/.test(p)));
});

test("a claim or number is allowed only when the brief supplies it", async () => {
  const b = await extractBrief({ brand: "Maggi", product: "Masala Oats", briefText: CLIENT, ask: async () => ({ mandatory_claims: ["Made with 100% whole grain oats"] }) });
  assert.equal(lineProblem("100% whole grain oats", { max: 9, brief: b }), null);
  assert.match(String(lineProblem("50% more fibre", { max: 9, brief: b })), /number/);
});

test("selection: best total first, one per territory, renderable ones only when asked", () => {
  const board = { concepts: Array.from({ length: 12 }, (_, i) => mk(i)) };
  const top = selectConcepts(board);
  assert.equal(top.length, 3);
  assert.ok(top[0].total >= top[1].total && top[1].total >= top[2].total);
  assert.equal(new Set(top.map((c) => c.territory)).size, 3);
  assert.ok(selectConcepts(board, { renderable: true }).every((c) => c.device === "full-takeover"));
});

test("makeConceptBoard: three calls on their own territories; a short call is asked once more", async () => {
  const calls = [];
  const ask = async (sys, prompt) => {
    calls.push(prompt);
    const line = prompt.slice(prompt.indexOf("these territories: "), prompt.indexOf("For each:"));
    const terr = TERRITORIES.filter((t) => line.includes(t));
    if (calls.length === 1) return { concepts: [] };   // the first call comes back empty
    return { concepts: terr.slice(0, 4).map((t, i) => mk(TERRITORIES.indexOf(t) + i * 0, { territory: t })) };
  };
  const b = await makeConceptBoard({ ask, brief: await extractBrief({ brand: "Amul", product: "Butter" }), article: { headline: "Weekend paratha recipes" } });
  assert.equal(calls.length, 4);
  assert.ok(b.concepts.length >= MIN_CONCEPTS, `${b.concepts.length} concepts`);
  assert.ok(b.validation.territories >= 7);
  assert.equal(new Set(b.concepts.map((c) => c.territory)).size, b.concepts.length);
  assert.ok(b.renderable && b.renderable.device === "full-takeover");
});

test("territory groups cover every territory once", () => {
  const g = territoryGroups(3);
  assert.equal(g.length, 3);
  assert.deepEqual(g.flat().sort(), [...TERRITORIES].sort());
});

test("the prompt carries the brief, the article and the VOX principles", async () => {
  const p = boardPrompt({ brief: await extractBrief({ brand: "Amul", product: "Butter" }), article: { headline: "Weekend paratha recipes", imageAlt: "parathas on a tawa" } });
  assert.match(p, /Weekend paratha recipes/);
  assert.match(p, /parathas on a tawa/);
  for (const x of loadReference().principles.slice(0, 3)) assert.ok(p.includes(x));
  assert.match(p, /mandatory claims: NONE/);
});

test("chooseConcept: the best concept this ad can build; otherwise the best one, labelled as not built", () => {
  const board = { concepts: Array.from({ length: 12 }, (_, i) => mk(i, { device: i === 3 ? "frame-break" : i === 7 ? "full-takeover" : "ingredient-burst", scores: { stopping_power: i === 3 ? 9 : i === 7 ? 6 : 10, brand_fit: 8, article_fit: 8, feasibility: 8 } })) };
  assert.equal(chooseConcept(board).device, "frame-break");
  assert.equal(chooseConcept(board, { can: (d) => d === "full-takeover" }).device, "full-takeover");
  const none = chooseConcept(board, { can: () => false });
  assert.equal(none.deviceBuilt, false);
  assert.equal(none.device, "ingredient-burst");
});
