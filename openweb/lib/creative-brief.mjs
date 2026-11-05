// The campaign brief, extracted and understood before anything is generated (client's creative overhaul, section 5).
// Every field carries its source: "client brief" (words the client supplied), "brand guideline" / "brand knowledge"
// (MediaKart's researched files), "placement" (the format we render) or "not supplied". Mandatory claims, disclaimers and
// offers come ONLY from the client's own brief text — each one is checked against that text, so nothing is invented.
export const BRIEF_VERSION = "brief.v1";
export const BRIEF_FIELDS = ["brand", "product", "product_features", "target_audience", "objective", "required_messaging", "mandatory_claims", "brand_colours", "typography", "logo_requirements", "packshot_requirements", "aspect_ratio", "platform_placement", "cta", "mandatory_disclaimers", "references"];
const LIST = new Set(["product_features", "required_messaging", "mandatory_claims", "brand_colours", "mandatory_disclaimers", "references"]);
// only the client may set these: anything else would be an invented claim or offer
const CLIENT_ONLY = new Set(["mandatory_claims", "mandatory_disclaimers", "required_messaging"]);

export const BRIEF_SCHEMA = { type: "object", properties: Object.fromEntries(BRIEF_FIELDS.filter((f) => f !== "brand" && f !== "product").map((f) => [f, LIST.has(f) ? { type: "array", items: { type: "string" } } : { type: "string" }])) };

const norm = (s) => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[‘’`]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
const field = (value, source) => ({ value, source });
const empty = (v) => v == null || (Array.isArray(v) ? !v.length : !String(v).trim());

/** A claim the client did not write (not found, near-verbatim, in their brief) is dropped. */
export function inBrief(line, briefText) {
  const t = norm(briefText), l = norm(line).replace(/^["']|["'.]$/g, "");
  if (!l || !t) return false;
  if (t.includes(l)) return true;
  const w = l.split(" ").filter((x) => x.length > 2), hit = w.filter((x) => t.includes(x)).length;
  return w.length >= 3 && hit / w.length >= 0.9 && /\d/.test(l) === /\d/.test(t) && (l.match(/\d+/g) || []).every((n) => t.includes(n));
}

/**
 * The brief for one campaign. With client brief text an AI reads it (verbatim extraction); without it, the brief is
 * assembled from brand knowledge and the guideline and every client-only field is "not supplied".
 * @param {{ brand: string, product: string, briefText?: string, ask?: Function|null, known?: any, guideline?: any, placement?: { platform?: string, aspect?: string, cta?: string } }} o
 */
export async function extractBrief({ brand, product, briefText = "", ask = null, known = null, guideline = null, placement = {} }) {
  const text = String(briefText || "").slice(0, 8000);
  /** @type {Record<string, any>} */
  let got = {};
  if (text.trim() && ask) {
    got = await ask("You read advertising briefs. You copy what the brief says, word for word where it states claims, disclaimers or required lines. You never add anything the brief does not say; when the brief is silent on a field you leave it empty.",
      `Brand: ${brand}. Product: ${product}.\nExtract these fields from the client's brief below: ${BRIEF_FIELDS.filter((f) => f !== "brand" && f !== "product").join(", ")}.\nmandatory_claims, mandatory_disclaimers and required_messaging must be quoted exactly from the brief.\n\nBRIEF:\n${text}`, BRIEF_SCHEMA, [], "low").catch(() => ({})) || {};
  }
  const pick = (x) => (x && typeof x === "object" && "value" in x ? x.value : x);
  const g = guideline || {};
  /** @type {Record<string, { value: any, source: string }>} */
  const b = { brand: field(brand, "client"), product: field(product, "client") };
  const dropped = [];
  for (const f of BRIEF_FIELDS.slice(2)) {
    let v = got[f];
    if (LIST.has(f)) v = (Array.isArray(v) ? v : v ? [v] : []).map((x) => String(x).trim()).filter(Boolean);
    else v = String(v || "").trim();
    if (CLIENT_ONLY.has(f) && Array.isArray(v)) { const keep = v.filter((x) => inBrief(x, text)); dropped.push(...v.filter((x) => !keep.includes(x)).map((x) => `${f}: “${x}”`)); v = keep; }
    if (!empty(v)) { b[f] = field(v, "client brief"); continue; }
    // gaps filled from MediaKart's researched files — never the client-only fields
    if (f === "brand_colours" && (g.colour_system || []).length) b[f] = field(g.colour_system.map((c) => `${c.hex} ${c.role || ""}`.trim()), "brand guideline");
    else if (f === "typography" && pick(g.typography?.display)) b[f] = field(`${pick(g.typography.display)} / ${pick(g.typography?.text) || "-"}`, "brand guideline");
    else if (f === "target_audience" && known?.audience) b[f] = field(String(known.audience), "brand knowledge");
    else if (f === "product_features" && (known?.products || []).length) b[f] = field([], "not supplied");
    else if (f === "logo_requirements") b[f] = field("The official logo exactly as supplied: never recoloured, cropped, stretched or redrawn.", "MediaKart rule");
    else if (f === "packshot_requirements") b[f] = field("The official product image, highest resolution, shown whole; never cropped, recoloured or altered.", "MediaKart rule");
    else if (f === "aspect_ratio" && placement.aspect) b[f] = field(placement.aspect, "placement");
    else if (f === "platform_placement" && placement.platform) b[f] = field(placement.platform, "placement");
    else if (f === "cta" && placement.cta) b[f] = field(placement.cta, "placement");
    else b[f] = field(LIST.has(f) ? [] : "", "not supplied");
  }
  return { version: BRIEF_VERSION, brief: b, hadClientBrief: !!text.trim(), dropped };
}

/** Fields the client did not supply that would sharpen the work (shown to the user, never filled by guessing). */
export function briefGaps(set) {
  const b = set?.brief || {};
  return ["objective", "target_audience", "required_messaging", "cta", "mandatory_disclaimers"].filter((f) => !b[f] || b[f].source === "not supplied");
}

/** The brief as prompt text: every field with its source; client-only fields say plainly when there are none. */
export function briefText(set) {
  const b = set?.brief || {};
  return BRIEF_FIELDS.map((f) => {
    const x = b[f] || { value: "", source: "not supplied" }, v = Array.isArray(x.value) ? x.value.join("; ") : x.value;
    return `${f.replace(/_/g, " ")}: ${v || (CLIENT_ONLY.has(f) ? "NONE — do not write any claim, statistic, offer or disclaimer" : "-")} [${x.source}]`;
  }).join("\n");
}

/** Lines the copy may state as fact: the client's mandatory claims and required messaging, nothing else. */
export const allowedClaims = (set) => [...(set?.brief?.mandatory_claims?.value || []), ...(set?.brief?.required_messaging?.value || [])];
