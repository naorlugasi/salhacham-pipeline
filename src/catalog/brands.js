/**
 * What can never be a brand: fillers ("," "-" "לא ידוע"), company suffixes (בע"מ, Ltd, Inc), the words of a
 * manufacturer or importer line (תעשיות, שיווק, יבוא, הפצה), long numbers and street addresses. Shared by the
 * brand import (scripts/brands-import.mjs), the size import, and the concept matcher's manufacturer strip
 * (src/catalog/concepts.js). Dependency-free on purpose: the backend vendors it beside concepts.js.
 */
export const NOT_A_BRAND = /^(,|-|לא ידוע|כללי|unknown|n\/a|none)$|בע"?מ|בעמ|\bltd\b|\binc\b|\bco\.|s\.a\.|תעשיות|שיווק|יבוא|הפצה|\d{4,}|רח'|רחוב/i;

/**
 * A brand value that is a code, not a name (22.11.2026, receipt audit r5): Latin letters and digits only, no Latin
 * word in it (no run of three letters) and at least four digits - a lot or licence number such as "NL217794EG"
 * that one chain's ManufacturerName field carried on a salmon fillet. Real brands that mix letters and digits stay:
 * "3M", "7UP", "A1" have under four digits, "SKIN1004" and "BRAND501" are a word followed by a number.
 */
export const isCodeBrand = (raw) => {
  const s = String(raw ?? '').trim();
  return /^[A-Za-z0-9][A-Za-z0-9 -]*$/.test(s) && /[A-Za-z]/.test(s) && !/[A-Za-z]{3}/.test(s) && (s.match(/\d/g) ?? []).length >= 4;
};
