/**
 * Form check for the herb concepts (27.11.2026, receipt audit, the thyme split). A herb is three concepts by form:
 * `herb-<x>` (the fresh bunch, sold by the unit or by the kilo), `herbs-frozen-<x>` and `<x>` (the dried jar,
 * gram-sized). The rules read the NAME, so a name that does not look like its form lands on the wrong one:
 * a jar a chain prints as a bare "טימין (קורנית)" reads fresh, a fresh pack that states its grams reads dried. The
 * build's per-barcode name vote rescues the real cases today; this reports the ones it did not. Warn lines only:
 * one product never blocks the publish.
 */
const inGrams = (p) => p.size && ['g', 'ml'].includes(p.size.unit) && Number(p.size.value) > 0;

/** @returns {string[]} one line per product whose size contradicts the form of its herb concept. */
export function herbFormWarnings(products, concepts) {
  const ids = new Set(concepts.map((c) => c.id));
  const fresh = new Set([...ids].filter((id) => /^herb-/.test(id) && ids.has(id.slice(5))));
  const dried = new Set([...fresh].map((id) => id.slice(5)));
  const out = [];
  for (const p of products) {
    if (p.isWeighted) continue;
    if (fresh.has(p.conceptId) && inGrams(p)) out.push(`${p.conceptId} holds a gram-sized product (a jar?): ${p.id} "${p.name}" ${p.size.value}${p.size.unit}`);
    if (dried.has(p.conceptId) && !p.size) out.push(`${p.conceptId} holds a product with no size (a fresh bunch?): ${p.id} "${p.name}"`);
  }
  return out;
}
