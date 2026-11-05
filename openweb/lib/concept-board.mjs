// The concept board (concepts.v2): at least ten genuinely different creative concepts per campaign, from the brief, the
// VOX reference analysis (config/vox-reference.v1.json) and the article the ad sits on — then the strongest are
// selected. Each concept carries the eight fields the client asked for (name, core idea, visual execution, product
// placement, headline + supporting copy, art direction, why it works, execution format) plus its creative territory,
// the device it needs and honest scores. validateBoard() is deterministic: ten or more, at least seven territories, no
// near-duplicates, clean copy (no claims the client did not supply), no drawn decoration.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { briefText, allowedClaims, inBrief } from "./creative-brief.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BOARD_VERSION = "concepts.v2";
export const REFERENCE_FILE = path.join(HERE, "..", "config", "vox-reference.v1.json");
export const TERRITORIES = ["surreal CGI", "visual illusion / forced perspective", "oversized product installation", "unexpected product interaction", "cinematic product storytelling", "experimental typography", "environmental integration", "minimalist premium", "stop-motion-inspired composition", "3D product transformation", "visual metaphor", "transition / visual reveal", "humour / relatable situation", "conceptual product photography"];
export const MIN_CONCEPTS = 10, MIN_TERRITORIES = 7;
const TERR = new Set(TERRITORIES.map((t) => t.toLowerCase()));
// the devices MediaKart renders automatically today (VOX Full → Stripe); the rest can be pitched but are not built yet
export const BUILT_DEVICES = ["full-takeover", "frame-break"];

export const loadReference = (file = REFERENCE_FILE) => JSON.parse(fs.readFileSync(file, "utf8"));

const concept = { type: "object", properties: {
  name: { type: "string" }, territory: { type: "string" }, idea: { type: "string" }, visual_execution: { type: "string" }, product_placement: { type: "string" },
  headline: { type: "string" }, support: { type: "string" }, cta: { type: "string" },
  art_direction: { type: "object", properties: { palette: { type: "array", items: { type: "string" } }, type: { type: "string" }, lighting: { type: "string" }, composition: { type: "string" } }, required: ["palette", "type", "lighting", "composition"] },
  why: { type: "string" }, format: { type: "string" }, device: { type: "string" }, needs_generated_imagery: { type: "boolean" },
  scores: { type: "object", properties: { stopping_power: { type: "integer" }, brand_fit: { type: "integer" }, article_fit: { type: "integer" }, feasibility: { type: "integer" } }, required: ["stopping_power", "brand_fit", "article_fit", "feasibility"] },
}, required: ["name", "territory", "idea", "visual_execution", "product_placement", "headline", "support", "cta", "art_direction", "why", "format", "device", "needs_generated_imagery", "scores"] };
export const BOARD_SCHEMA = { type: "object", properties: { concepts: { type: "array", items: concept } }, required: ["concepts"] };

/**
 * @param {{ brief: any, article?: { headline?: string, imageAlt?: string }, reference?: any, count?: number, territories?: string[] }} o
 * territories: the ones this call explores (the board is written by three calls in parallel, each on its own territories)
 */
export function boardPrompt({ brief, article = {}, reference = loadReference(), count = 12, territories = TERRITORIES }) {
  const r = reference;
  return `CAMPAIGN BRIEF (each field shows its source):
${briefText(brief)}

THE PLACEMENT: an in-image ad on a news article, phone screen, plays muted. An opening moment over the article's photo (3–5 s), then a clean brand stripe across the bottom of the photo that stays.
Article: "${article.headline || "-"}". The photo shows: ${article.imageAlt || "-"}.

WHAT WE LEARNED FROM VOX / HYBRID (72 live in-image ads studied — learn the thinking, never copy an ad):
${(r.principles || []).map((p) => "- " + p).join("\n")}
Devices: ${(r.devices || []).map((d) => d.id).join(", ")}.

Write ${count} genuinely different concepts — not variations of one idea — each in a different one of these territories: ${territories.join(", ")}.
For each: name (2–4 words); territory (exactly as listed); idea (one sentence: how the product and THIS photo meet); visual_execution (what the viewer sees, 2 sentences); product_placement (where the real pack appears, its scale, whole);
headline (2–4 words), support (at most 8 words, or ""), cta (2 words); art_direction: palette (2–4 #rrggbb led by the brand colours), type (a Google Font and how it is set), lighting, composition;
why (one sentence); format (stripe | full-then-stripe | wow-then-stripe | flip-then-stripe | stripe-with-video); device (one of the devices above); needs_generated_imagery (true if it needs CGI or imagery that is not a real photo); scores 1–10: stopping_power, brand_fit, article_fit, feasibility.
Every headline is that concept's own idea in the brand's voice — never the product name, never the brief's required line, never the same as another concept's (the required line, if any, goes in the support line or stays on the stripe).
Rules: no claim, statistic, price, offer, health promise, superlative or disclaimer unless the brief lists it as mandatory or required — then quote it exactly. No drawn particles, sparkles, confetti, orbits or cartoon splashes. Never text over a face. The product is never cropped or altered.`;
}

const words = (s) => String(s || "").toLowerCase().match(/[a-z0-9']+/g) || [];
const STOP = new Set(["the", "a", "an", "of", "and", "to", "in", "on", "with", "for", "its", "is", "as", "at", "by", "from", "into", "that", "this", "it", "over", "then", "photo", "product", "pack", "stripe", "ad"]);
const content = (s) => words(s).filter((w) => !STOP.has(w));
const jaccard = (a, b) => { const A = new Set(a), B = new Set(b); const i = [...A].filter((x) => B.has(x)).length; return i / (A.size + B.size - i || 1); };
const HYPE = ["best", "no.1", "number one", "#1", "guaranteed", "guarantee", "cure", "cures", "clinically", "proven", "100%", "free", "offer", "discount", "sale", "cheapest", "lowest", "fastest", "healthiest", "miracle", "instant", "world's", "india's", "certified", "purest", "health", "healthy", "healthier", "heal", "heals", "doctor", "dermatologist", "recommended", "clinical", "safe", "safest", "natural", "chemical-free", "organic"];
const DRAWN = /sparkle|particle|confetti|orbit|glitter|cartoon splash|lens flare/i;

/** A copy line's problem (null when clean): claims and numbers are allowed only when the brief supplies them verbatim. */
export function lineProblem(line, { max, brief = null }) {
  const t = String(line || "").trim(); if (!t) return null;
  const supplied = allowedClaims(brief).some((c) => inBrief(t, c) || inBrief(c, t));
  if (words(t).length > max) return `longer than ${max} words`;
  if (!supplied && /\d|[₹$%]/.test(t)) return "a number or price the brief did not supply";
  if (!supplied) for (const h of HYPE) if (new RegExp(`(^|[^a-z0-9])${h.replace(/[.*+?^${}()|[\]\\#]/g, "\\$&")}([^a-z0-9]|$)`, "i").test(t)) return `“${h}” is a claim the brief did not supply`;
  return null;
}

/**
 * @param {{ concepts?: any[] }} board @param {{ brief?: any }} [o]
 * @returns {{ ok: boolean, problems: string[], territories: number }}
 */
export function validateBoard(board, { brief = null } = {}) {
  const p = [], cs = board?.concepts || [];
  if (cs.length < MIN_CONCEPTS) p.push(`only ${cs.length} concepts (${MIN_CONCEPTS} needed)`);
  const terr = new Set(cs.map((c) => String(c.territory || "").toLowerCase()).filter((t) => TERR.has(t)));
  if (terr.size < MIN_TERRITORIES) p.push(`only ${terr.size} territories (${MIN_TERRITORIES} needed)`);
  cs.forEach((c, i) => {
    const k = `#${i + 1} ${c.name || ""}`.trim();
    for (const f of ["name", "idea", "visual_execution", "product_placement", "headline", "why"]) if (!String(c[f] || "").trim()) p.push(`${k}: no ${f.replace(/_/g, " ")}`);
    if (!TERR.has(String(c.territory || "").toLowerCase())) p.push(`${k}: unknown territory “${c.territory}”`);
    const h = lineProblem(c.headline, { max: 5, brief }); if (h) p.push(`${k}: headline ${h}`);
    const s = lineProblem(c.support, { max: 9, brief }); if (s) p.push(`${k}: support ${s}`);
    if (words(c.cta).length > 3) p.push(`${k}: CTA longer than 3 words`);
    if (DRAWN.test([c.idea, c.visual_execution].join(" "))) p.push(`${k}: drawn decoration`);
    const pal = c.art_direction?.palette || []; if (!pal.length || pal.some((x) => !/^#[0-9a-f]{6}$/i.test(x))) p.push(`${k}: palette must be #rrggbb colours`);
  });
  for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
    const sim = jaccard(content(cs[i].idea + " " + cs[i].visual_execution), content(cs[j].idea + " " + cs[j].visual_execution));
    if (sim > 0.42) p.push(`#${i + 1} and #${j + 1} are the same idea (${sim.toFixed(2)})`);
    if (String(cs[i].headline).trim().toLowerCase() === String(cs[j].headline).trim().toLowerCase()) p.push(`#${i + 1} and #${j + 1} share a headline`);
  }
  return { ok: !p.length, problems: p, territories: terr.size };
}

const score = (c) => { const s = c.scores || {}; return 0.35 * (s.stopping_power || 0) + 0.25 * (s.brand_fit || 0) + 0.25 * (s.article_fit || 0) + 0.15 * (s.feasibility || 0); };

/**
 * The strongest concepts, best first: clean ones only (their own problems excluded), different territories, and —
 * when `renderable` — only devices MediaKart renders today with real photography.
 * @param {any} board @param {{ brief?: any, take?: number, renderable?: boolean }} [o]
 */
export function selectConcepts(board, { brief = null, take = 3, renderable = false } = {}) {
  const probs = validateBoard(board, { brief }).problems;
  const own = (i) => probs.some((x) => x.startsWith(`#${i + 1} `) && !/ and #/.test(x));
  const ranked = (board?.concepts || []).map((c, i) => ({ ...c, n: i + 1, total: +score(c).toFixed(2) }))
    .filter((c) => !own(c.n - 1) && (!renderable || (BUILT_DEVICES.includes(c.device) && !c.needs_generated_imagery)))
    .sort((a, b) => b.total - a.total);
  const out = [], used = new Set();
  for (const c of ranked) { if (used.has(c.territory)) continue; used.add(c.territory); out.push(c); if (out.length >= take) break; }
  return out;
}

/**
 * The concept the ad is made from: the best clean one whose device can be built for THIS ad (`can` knows the product
 * cut-out and the photo); else the best clean concept, its copy going on the built format and labelled as such.
 * @param {any} board @param {{ brief?: any, can?: (device: string) => boolean }} [o]
 */
export function chooseConcept(board, { brief = null, can = (d) => BUILT_DEVICES.includes(d) } = {}) {
  const ranked = selectConcepts(board, { brief, take: 99 });
  const ok = ranked.find((c) => BUILT_DEVICES.includes(c.device) && !c.needs_generated_imagery && can(c.device));
  return ok ? { ...ok, deviceBuilt: true } : ranked[0] ? { ...ranked[0], deviceBuilt: false } : null;
}

/** The territories split into `n` groups, round-robin (so each call gets a mix of photographic, graphic and conceptual ones). */
export const territoryGroups = (n = 3) => Array.from({ length: n }, (_, g) => TERRITORIES.filter((_, i) => i % n === g));

/**
 * Three AI calls in parallel (four concepts each, on their own territories) → the board, checked. A call that fails or
 * falls short is asked once more. Short calls keep each one inside the AI's per-request time limit.
 * @param {{ ask: Function, brief: any, article?: any, reference?: any, effort?: string, groups?: number, per?: number }} o
 */
export async function makeConceptBoard({ ask, brief, article = {}, reference = loadReference(), effort = "medium", groups = 3, per = 4 }) {
  const sys = "You are the executive creative director of a premium in-image ad studio. You think in visual ideas, not templates. You never invent product claims, numbers or offers.";
  const part = async (territories) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await ask(sys, boardPrompt({ brief, article, reference, count: per, territories }), BOARD_SCHEMA, [], effort).catch(() => null);
      const got = (r?.concepts || []).filter((c) => TERR.has(String(c.territory || "").toLowerCase()));
      if (got.length >= per - 1) return got.slice(0, per);
    }
    return [];
  };
  const parts = await Promise.all(territoryGroups(groups).map(part));
  const board = { version: BOARD_VERSION, concepts: parts.flat() };
  const v = validateBoard(board, { brief });
  const selected = selectConcepts(board, { brief }), renderable = selectConcepts(board, { brief, renderable: true, take: 1 })[0] || null;
  // the ad is made from the best concept whose device is built; else the best concept's copy and art direction go on the
  // built format, and the result says so (its own device is pitched, not faked)
  const use = renderable ? { ...renderable, deviceBuilt: true } : selected[0] ? { ...selected[0], deviceBuilt: false } : null;
  return { ...board, validation: v, selected, renderable, use };
}
