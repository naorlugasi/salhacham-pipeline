#!/usr/bin/env node
/**
 * Download the latest PriceFull / PromoFull files of each chain's ONLINE store from the chains'
 * price-transparency portals (חוק שקיפות מחירים) and import them into full catalogs.
 *
 *   node scripts/fetch-prices.mjs [chain ...]        # default: every chain in SOURCES
 *
 * Output (git-ignored): data/prices/<chain>/PriceFull.xml, PromoFull.xml and catalog.full.json.
 * Run scripts/build-products.mjs afterwards to derive data/products.json and the slim per-chain
 * catalogs the app ships with.
 *
 * Portals (September 2026):
 *   shufersal        prices.shufersal.co.il (Azure blob links; store 413 = "שופרסל ONLINE")
 *   publishedprices  url.publishedprices.co.il (Cerberus FTP web UI, public usernames without a
 *                    password as mandated by the regulation): Rami Levy, Yochananof, Tiv Taam, Keshet
 *   carrefour        prices.carrefour.co.il - also hosts the Yeinot Bitan and Quik online stores
 *   laib             laibcatalog.co.il (ASP.NET form, needs a browser): Victory, Mahsanei Hashuk
 *   hazihinam        shop.hazi-hinam.co.il/prices (Azure blob links)
 *   bina             <chain>.binaprojects.com (ASP.NET, JSON endpoints): Shuk City (7 online stores)
 * Express Mehadrin publishes no machine-readable portal we could find.
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { gunzipSync, inflateRawSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePriceFile, parsePromoFile, buildCatalogFromFiles } from '../src/catalog/priceXml.js';
import { jerusalemOffsetMinutes, nowIsraelISO, updatePipelineStatus } from './lib/pipelineStatus.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data', 'prices');
const STATUS_PATH = path.join(ROOT, 'data', 'pipeline-status.json');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

export const shufersalCode = (code) => (/^729000\d{7}$/.test(code) ? `P_${Number(code.slice(6))}` : `P_${code}`);

export const SOURCES = {
  // Shufersal's storefront code is "P_" + the price-file ItemCode, except that barcodes under the
  // chain's own 729000 prefix are shortened to the number after the prefix (7290000066318 -> P_66318,
  // 7290004131074 -> P_4131074); verified against the live cart API (docs/HANDOFF.md).
  shufersal: { portal: 'shufersal', store: '413', storeName: 'שופרסל ONLINE', storeItemId: shufersalCode },
  // The online store (039, StoreType 2 in the Stores file) is published as "pricefull<chain>-039-<ts>.gz":
  // lowercase, without the sub-chain segment, and the archive is a ZIP. Matches the website's prices
  // (98% identical to the storefront API on 17.9.2026; the rest are intra-day changes).
  ramilevy: { portal: 'publishedprices', user: 'RamiLevi', chain: '7290058140886', sub: '001', store: '039', storeName: 'מרלוג אינטרנט' },
  // Yochananof sells online for pickup only, so the online price is the pickup branch's shelf price:
  // with the Magento "Store" header of a pickup view the site's prices equal that branch's published
  // file 100% (verified 17.9.2026 for 9 of 11 views). Catalog branch: 050 נתניה הדרים = view s116.
  // Two pickup views (s82 צומת חולון, the site default, and s79 יד אליהו) match no published file.
  // Yochananof is split into pickup sub-chains, one per published price list (DATA-SERVICE-PLAN §4.1.1):
  // A = 18 pickup points priced like branch 050 (view s116), B = בת ים / נס ציונה priced like branch 015
  // (view s84). C (צומת חולון, רמלה, יד אליהו) has no published file and is therefore not built.
  // 29.11 (receipt audit 846): the pickup store 050 lacks the counter/weighed items the physical stores sell
  // (ItemCode 93642 'תערובת בריאות במשקל', 88.00/kg, is in 20 of the 47 store files and not in 050). Measured on the
  // 29.11 files: 017 (Yochananof's largest range) holds 1,939 barcodes 050 lacks, 007 another 618 beyond those
  // (2,557 in all; 401 of 017's are weighed), and both price 93642 at 88.00, the receipt's price. Same mechanism as
  // hazihinam 203/204: 050 wins a shared code, then 017, then 007; a filled row is marked `sourceStore`.
  yochananof: { portal: 'publishedprices', user: 'yohananof', chain: '7290803800003', sub: '001', store: '050', storeName: 'יוחננוף פיקאפ A - נתניה הדרים (view s116)', storeView: 's116', fill: [{ store: '017', storeName: 'יוחננוף - סניף 017 (השלמה)' }, { store: '007', storeName: 'יוחננוף - סניף 007 (השלמה)' }] },
  yochananof_b: { portal: 'publishedprices', user: 'yohananof', chain: '7290803800003', sub: '001', store: '015', storeName: 'יוחננוף פיקאפ B - אור יהודה (בת ים / נס ציונה, view s84)', storeView: 's84' },
  tivtaam: { portal: 'publishedprices', user: 'TivTaam', chain: '7290873255550', sub: '001', store: '502', storeName: 'ליקוט נתניה (online picking)' },
  // Keshet's online warehouses (116, 120; StoreType 2) publish "PriceFull<chain>-120-<ts>.gz" without a sub-chain segment.
  keshet: { portal: 'publishedprices', user: 'Keshet', chain: '7290785400000', sub: '001', store: '120', storeName: 'ממ"ר פתח תקווה (online)' },
  carrefour: { portal: 'carrefour', chain: '7290055700007', sub: '001', store: '471', storeName: 'קרפור אונליין כפר סבא' },
  ybitan: { portal: 'carrefour', chain: '7290055700007', sub: '001', store: '472', storeName: '@ יהלומים ביתן (online)' },
  quik: { portal: 'carrefour', chain: '7290055700007', sub: '001', store: '473', storeName: 'כפר סבא @ קוויק' },
  victory: { portal: 'laib', chain: '7290696200003', sub: '001', store: '097', storeName: 'אינטרנט' },
  mck: { portal: 'laib', chain: '7290661400001', sub: '003', store: '097', storeName: '97 אינטרנט' },
  // The portal publishes two stores: 219 "online warehouse" holds only ~600 items, while 103 carries
  // the full assortment and matches the website (94% identical on 17.9.2026). 103 is the online catalog.
  // 3.10 (Naor): the website sells things file 103 never lists - no Huggies at all in 103, while the site shows
  // "האגיס מגבונים לחים בבישום עדין - מארז רביעיה" (7290111344206) in stock - so 103 is not the site's assortment.
  // The "כל בו" branch files do carry them, and the largest, 203 רחובות (14,970 rows to 103's 9,760 on 18.9), has
  // 5,783 barcodes 103 lacks and the identical price on 99.8% of the 9,187 they share. 203 fills in: a barcode 103
  // lists keeps 103's row, and 203 contributes only what 103 lacks, each such row marked `sourceStore: "203"`.
  // 29.11 (receipt audit): the audited receipt's branch is 204 מרכבה, which sells barcodes neither 103 nor 203 list
  // (7290000238173 and others). 204 is a second fill store, merged after 203, so 103 wins, then 203, then 204.
  hazihinam: { portal: 'hazihinam', chain: '7290700100008', sub: '000', store: '103', storeName: 'חצי חינם - סניף 103 (מחירון האתר; 219 הוא מחסן חלקי)', fill: [{ store: '203', storeName: 'כל בו חצי חינם - רחובות (השלמה)' }, { store: '204', storeName: 'כל בו חצי חינם - מרכבה (השלמה)' }] },
  // Shuk City (Self Point site, retailer 1254) publishes seven online stores (StoreType 2, one per delivery
  // area: 304 רמות, 305 אשקלון צפוני, 309 קרית גת, 311 כפר סבא, 312 בני ברק, 313 רמלה, 319 אור ים) with
  // small, area-specific files. Verified 18.9.2026 against the website's default branch (Self Point 1636):
  // the site's regular prices equal file 305 (26/26), 311, 312 and 313 (100% on their overlap) but not
  // 309 "קרית גת" (13/44). 305 is the largest online file and is the catalog source.
  shukcity: { portal: 'bina', host: 'shuk-hayir.binaprojects.com', chain: '7290058148776', sub: '000', store: '305', storeName: 'אונליין - אשקלון צפוני (matches the site, 26/26)' },
  // Osher Ad has no online store: a branch file stands in for the chain (store prices) - 026, then 023, from
  // config/stand-in-stores.json (2.12.2026, standInChoice); the largest file listed only when neither will do.
  osherad: { portal: 'publishedprices', user: 'osherad', chain: '7290103152017', sub: '001', store: null, storeName: 'אושר עד (no online store)', onlineStore: false },
};

// The portals are flaky (slow Azure front-ends, connect timeouts, occasional 5xx): every listing and
// download request is retried up to RETRY_WAITS.length times on network errors and 5xx/429 responses.
const RETRY_WAITS = [5000, 15000, 30000];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fetchRetry = async (url, init = {}) => {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.status >= 500 || res.status === 429) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (err) {
      if (attempt >= RETRY_WAITS.length) throw err;
      const wait = RETRY_WAITS[attempt];
      console.log(`  retry ${attempt + 1}/${RETRY_WAITS.length} in ${wait / 1000}s: ${String(url).split('?')[0]} (${err.cause?.code ?? err.message})`);
      await sleep(wait);
    }
  }
};
const fetchText = async (url, init = {}) => {
  const res = await fetchRetry(url, { ...init, headers: { 'user-agent': UA, ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.text();
};
const fetchBuffer = async (url, init = {}) => {
  const res = await fetchRetry(url, { ...init, headers: { 'user-agent': UA, ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
};
// Some chains (Rami Levy's online store, the Bina portals) publish a ZIP archive under a .gz name:
// read the first entry through the central directory (sizes in the local header may be zero).
export const unzipFirstEntry = (buf) => {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('zip: end-of-central-directory record not found');
  const cd = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt32LE(cd) !== 0x02014b50) throw new Error('zip: bad central directory');
  const method = buf.readUInt16LE(cd + 10);
  const compressedSize = buf.readUInt32LE(cd + 20);
  const nameLen = buf.readUInt16LE(cd + 28), extraLen = buf.readUInt16LE(cd + 30), commentLen = buf.readUInt16LE(cd + 32);
  const local = buf.readUInt32LE(cd + 42);
  const dataStart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  const data = buf.subarray(dataStart, dataStart + compressedSize);
  void nameLen; void extraLen; void commentLen;
  if (method === 8) return inflateRawSync(data);
  if (method === 0) return Buffer.from(data);
  throw new Error(`zip: unsupported compression method ${method}`);
};
const decodeXml = (buf) => {
  let data = buf;
  if (data[0] === 0x1f && data[1] === 0x8b) data = gunzipSync(data);
  if (data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04) data = unzipFirstEntry(data);
  if (data[0] === 0xff && data[1] === 0xfe) return data.toString('utf16le').replace(/^﻿/, '');
  if (data[0] === 0xfe && data[1] === 0xff) return data.swap16().toString('utf16le').replace(/^﻿/, '');
  return data.toString('utf8').replace(/^﻿/, '');
};
const stamp = (name) => (name.match(/-(\d{8}-?\d{4,6})/) ?? [])[1] ?? '';
// Same stamp: a plain file before one the portal lists as "...gz.locked" (20.12.2026: from 19.12 Keshet's, Tiv Taam's and
// Yochananof's files are listed with that suffix and parse to nothing; catalogueRefusal stops them if nothing else is listed).
const isLocked = (name) => /\.locked$/i.test(String(name));
const latest = (names) => names.filter(Boolean).sort((a, b) => stamp(b).localeCompare(stamp(a)) || isLocked(a) - isLocked(b))[0] ?? null;

// The stamp in a portal file name is the moment the chain produced the file, Israel wall-clock time
// ("20260919-121005", Keshet/Rami Levy "202609190010"). It is the honest "prices as of" date: on a
// Shabbat or holiday nothing new is published, the fetch takes Friday's file, and generatedAt (the
// download time) would claim today. Returned as ISO 8601 with the Asia/Jerusalem offset of that
// instant, null when the name carries no stamp. jerusalemOffsetMinutes lives in
// scripts/lib/pipelineStatus.mjs (data/pipeline-status.json's timestamps reuse the same math).
export function sourceDateFromName(name) {
  const s = stamp(String(name ?? '').split('/').pop()).replace('-', '');
  if (s.length < 12) return null;
  const [y, mo, d, h, mi] = [s.slice(0, 4), s.slice(4, 6), s.slice(6, 8), s.slice(8, 10), s.slice(10, 12)];
  const se = s.length >= 14 ? s.slice(12, 14) : '00';
  const wall = Date.UTC(+y, +mo - 1, +d, +h, +mi, +se);
  if (Number.isNaN(wall)) return null;
  const off = jerusalemOffsetMinutes(wall - jerusalemOffsetMinutes(wall) * 60000);
  const sign = off < 0 ? '-' : '+';
  const abs = Math.abs(off);
  return `${y}-${mo}-${d}T${h}:${mi}:${se}${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/**
 * Which file a chain without an online store takes (config/stand-in-stores.json, main session 2.12.2026). Pure.
 *   listed: the PriceFull names the portal lists; stores: the stand-in stores in order; today: 'YYYY-MM-DD' (Israel);
 *   lastGood: { store, sourceDate } of the catalog.full.json on disk, or null; now: ms.
 * Returns { use: name, store } for today's file of the first stand-in store listed; { keep: message } when none is
 * listed and the last good catalogue is a stand-in store's at most maxAgeHours old; otherwise { largest: warn }.
 */
export function standInChoice({ listed, chain, stores, today, lastGood = null, maxAgeHours, now = Date.now() }) {
  for (const store of stores) {
    const name = latest(listed.filter((n) => new RegExp(`^PriceFull${chain}-(?:\\d{3}-)?${store}-`, 'i').test(n)));
    if (name && String(sourceDateFromName(name) ?? '').slice(0, 10) === today) return { use: name, store };
  }
  const age = lastGood?.sourceDate ? (now - Date.parse(lastGood.sourceDate)) / 3600e3 : Infinity;
  if (lastGood && stores.includes(String(lastGood.store)) && age <= maxAgeHours) {
    return { keep: `stand-in stores ${stores.join(', ')} have not published today's file yet - keeping the last good file of store ${lastGood.store} (${lastGood.sourceDate}); a retry takes today's once it is listed` };
  }
  const why = !lastGood ? 'no last good catalogue' : !stores.includes(String(lastGood.store)) ? `the last good catalogue is store ${lastGood.store}'s` : `the last good file of store ${lastGood.store} is ${Math.round(age)}h old (limit ${maxAgeHours}h)`;
  return { largest: `warn: stand-in: no file of stores ${stores.join(', ')} from ${today} and ${why} - taking the largest file listed` };
}

/**
 * The fallback file of a publishedprices chain whose configured store publishes nothing (Rami Levy's 039 since
 * December 2026): each store's NEWEST PriceFull, then the largest of those. Pure. Until 23.12.2026 the largest file of
 * a store over every day the portal lists was taken - the portal keeps about three days, so Rami Levy stood on store
 * 029's file of 21.12 01:10 (1,198,199 bytes, larger than any later one) for three days while 029 published five
 * newer files a day: the published catalogue was two days old and every retry fetched the same file again.
 * Only stores that published on the newest day listed take part, and the last good catalogue's store (`prefer`) is
 * kept while it is one of them.
 *   rows: [{ fname, size }] as the portal's directory listing returns them.
 */
export function largestStoreFile(rows, { prefer = null } = {}) {
  const newest = new Map();
  for (const r of rows ?? []) {
    const m = String(r.fname ?? '').match(/-(\d{3})-(\d{3})-/);
    if (!m) continue;
    const key = `${m[1]}-${m[2]}`;
    const prev = newest.get(key);
    if (!prev || stamp(r.fname).localeCompare(stamp(prev.fname)) > 0 || (stamp(r.fname) === stamp(prev.fname) && isLocked(prev.fname) && !isLocked(r.fname))) newest.set(key, r);
  }
  // A store whose newest file is from an earlier day than the chain's newest has stopped publishing (closed, or late):
  // its old file must not win on size either.
  const day = (r) => stamp(r.fname).replace('-', '').slice(0, 8);
  const lastDay = [...newest.values()].map(day).sort().pop();
  const fresh = [...newest.values()].filter((r) => day(r) === lastDay);
  // The store the last good catalogue came from keeps the chain while it still publishes: branch files differ in range, and
  // a catalogue that hops between branches makes products come and go (Osher Ad, 2.12.2026).
  const kept = prefer != null ? fresh.find((r) => String(r.fname).match(/-(\d{3})-(\d{3})-/)[2] === String(prefer)) : null;
  return kept ?? fresh.sort((a, b) => Number(b.size) - Number(a.size))[0] ?? null;
}

const STAND_IN = JSON.parse(readFileSync(path.join(ROOT, 'config', 'stand-in-stores.json'), 'utf8'));

// ---------------------------------------------------------------- portals
export const portals = {
  async shufersal(src) {
    const pick = async (catId) => {
      const html = await fetchText(`https://prices.shufersal.co.il/FileObject/UpdateCategory?catID=${catId}&storeId=${src.store}&page=1`);
      const links = [...html.matchAll(/href="(https:\/\/pricesprodpublic[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
      return latest(links.map((l) => ({ l, n: l.match(/(Price|Promo)Full[0-9-]+\.gz/)?.[0] })).filter((x) => x.n).sort((a, b) => stamp(b.n).localeCompare(stamp(a.n))).map((x) => x.l).slice(0, 1)) ;
    };
    return { price: await pick(2), promo: await pick(4) };
  },
  async publishedprices(src) {
    const jar = new Map();
    const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    const grab = (res) => { for (const line of res.headers.getSetCookie?.() ?? []) { const [pair] = line.split(';'); const i = pair.indexOf('='); jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim()); } };
    const get = async (url) => { const res = await fetchRetry(url, { headers: { 'user-agent': UA, cookie: cookieHeader() }, redirect: 'manual' }); grab(res); return res; };
    const loginPage = await (await get('https://url.publishedprices.co.il/login')).text();
    const token = loginPage.match(/<meta name="csrftoken" content="([^"]+)"/)?.[1];
    const login = await fetchRetry('https://url.publishedprices.co.il/login/user', { method: 'POST', redirect: 'manual', headers: { 'user-agent': UA, cookie: cookieHeader(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ r: '', username: src.user, password: '', Submit: 'Sign in', csrftoken: token }) });
    grab(login);
    if (login.status !== 302) throw new Error(`publishedprices login for ${src.user} failed (${login.status})`);
    const filePage = await (await get('https://url.publishedprices.co.il/file')).text();
    const token2 = filePage.match(/<meta name="csrftoken" content="([^"]+)"/)?.[1] ?? token;
    const list = async (prefix) => {
      const body = new URLSearchParams({ sEcho: '1', iColumns: '5', sColumns: ',,,,', iDisplayStart: '0', iDisplayLength: '3000', mDataProp_0: 'fname', mDataProp_1: 'typeLabel', mDataProp_2: 'size', mDataProp_3: 'ftime', mDataProp_4: '', sSearch: prefix, iSortCol_0: '3', sSortDir_0: 'desc', iSortingCols: '1', cd: '/', csrftoken: token2 });
      const res = await fetchRetry('https://url.publishedprices.co.il/file/json/dir', { method: 'POST', headers: { 'user-agent': UA, cookie: cookieHeader(), 'x-requested-with': 'XMLHttpRequest', 'content-type': 'application/x-www-form-urlencoded' }, body });
      const json = await res.json();
      // The portal's search is case-insensitive and so are the chains: Rami Levy's online store
      // publishes "pricefull<chain>-039-<ts>.gz" (lowercase, no sub-chain segment) next to the
      // "PriceFull<chain>-001-<store>-<ts>.gz" files of its branches.
      allRows = (json.aaData ?? []).filter((r) => r.fname.toLowerCase().startsWith(prefix.toLowerCase()));
      return allRows.map((r) => r.fname);
    };
    let allRows = [];
    // Sub-chain ids vary per chain and not every online warehouse publishes a file: look for the
    // configured store under any sub-chain, else fall back to the largest file (a flagship store).
    const all = await list(`PriceFull${src.chain}`);
    const forStore = (names, kind) => names.filter((n) => new RegExp(`^${kind}${src.chain}-(?:\\d{3}-)?${src.store}-`, 'i').test(n));
    const wanted = forStore(all, 'PriceFull');
    let priceName = latest(wanted);
    // An empty listing stays the portal's "not published yet" error below (a failed chain keeps its last catalogue anyway).
    if (!priceName && src.standIn && all.length) {
      const choice = standInChoice({ listed: all, chain: src.chain, ...src.standIn });
      if (choice.keep) throw new Error(`${src.chainId}: ${choice.keep}`);
      if (choice.use) {
        priceName = choice.use;
        src.store = choice.store;
        src.storeName = `${src.storeName} - stand-in store ${choice.store}`;
        src.onlineStore = false;
      } else console.log(`${choice.largest} (${src.chainId})`);
    }
    if (!priceName) {
      const biggest = largestStoreFile(allRows, { prefer: src.lastGoodStore });
      if (!biggest) return { price: null, promo: null, listed: allRows.length };
      priceName = biggest.fname;
      src.store = biggest.fname.match(/-(\d{3})-(\d{3})-/)[2];
      src.storeName = `${src.storeName} - not published, using the largest store ${src.store} instead`;
      src.onlineStore = false;
    }
    const promoName = latest(forStore(await list(`PromoFull${src.chain}`), 'PromoFull'));
    const dl = (name) => (name ? { url: `https://url.publishedprices.co.il/file/d/${name}`, headers: { cookie: cookieHeader() } } : null);
    return { price: dl(priceName), promo: dl(promoName) };
  },
  async carrefour(src) {
    const html = await fetchText('https://prices.carrefour.co.il/');
    const names = [...html.matchAll(/"name":"((?:Price|Promo)Full[0-9-]+\.gz)"/g)].map((m) => m[1]);
    const url = (n) => (n ? `https://prices.carrefour.co.il/${n.match(/-(\d{8})-/)[1]}/${n}` : null);
    return { price: url(latest(names.filter((n) => n.startsWith(`PriceFull${src.chain}-${src.sub}-${src.store}-`)))), promo: url(latest(names.filter((n) => n.startsWith(`PromoFull${src.chain}-${src.sub}-${src.store}-`)))) };
  },
  /** shop.hazi-hinam.co.il/Prices is paginated (?p=N, 50 rows a page, ~7 pages for the current
   *  files of 13 stores); the first page alone shows whichever stores published last. Walk every page. */
  async hazihinam(src) {
    const links = [];
    for (let page = 1; page <= 30; page++) {
      const html = await fetchText(`https://shop.hazi-hinam.co.il/Prices?p=${page}&s=&f=&t=&d=`);
      const found = [...html.matchAll(/https:\/\/[^"']+(?:Price|Promo)Full[0-9-]+\.gz/g)].map((m) => m[0]);
      if (!found.length) break;
      links.push(...found);
    }
    const pick = (kind) => latest(links.filter((l) => l.includes(`${kind}Full${src.chain}-${src.sub}-${src.store}-`)));
    return { price: pick('Price'), promo: pick('Promo') };
  },
  /** Bina (binaprojects.com: Shuk City, Zol VeBegadol, King Store, Maayan 2000, ...): an ASP.NET page whose
   *  data comes from three POST endpoints. MainIO_Hok.aspx { WStore, WDate, WFileType } lists files
   *  (1 Stores, 2 Price, 3 Promo, 4 PriceFull, 5 PromoFull; empty WDate = the current files);
   *  Download.aspx?FileNm= answers JSON [{ SPath }] with the real file URL; the archive is gzip or ZIP.
   *  Online stores are StoreType 2 in the Stores file and named "אונליין - <area>" in the listing. */
  async bina(src) {
    const base = `https://${src.host}`;
    const post = async (page, body) => {
      const res = await fetchRetry(`${base}/${page}`, { method: 'POST', headers: { 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });
      if (!res.ok) throw new Error(`${base}/${page} -> ${res.status}`);
      return res.json();
    };
    const latestPerStore = (rows) => {
      const map = new Map();
      for (const r of rows) { const m = r.FileNm.match(/-(\d{3})-(\d{8}-?\d{4,6})/); if (!m) continue; if (!map.has(m[1]) || stamp(r.FileNm) > stamp(map.get(m[1]).FileNm)) map.set(m[1], r); }
      return map;
    };
    const prices = latestPerStore(await post('MainIO_Hok.aspx', { WStore: '0', WDate: '', WFileType: '4' }));
    const promos = latestPerStore(await post('MainIO_Hok.aspx', { WStore: '0', WDate: '', WFileType: '5' }));
    if (!prices.size) throw new Error(`bina ${src.host}: no PriceFull files listed`);
    let store = src.store && prices.has(src.store) ? src.store : null;
    if (!store) {
      const online = [...prices.values()].filter((r) => /אונליין|online|אינטרנט/i.test(r.Store ?? ''));
      const pick = online[0] ?? [...prices.values()][0];
      store = pick.FileNm.match(/-(\d{3})-/)[1];
      src.store = store;
      src.storeName = `${(pick.Store ?? '').trim()}${online.length ? '' : ' (no online store listed)'}`;
      if (!online.length) src.onlineStore = false;
    } else {
      src.storeName = (prices.get(store).Store ?? src.storeName ?? '').trim() || src.storeName;
    }
    const resolve = async (row) => {
      if (!row) return null;
      const res = await fetchRetry(`${base}/Download.aspx?FileNm=${encodeURIComponent(row.FileNm)}`, { headers: { 'user-agent': UA } });
      const meta = await res.json().catch(() => null);
      return meta?.[0]?.SPath ?? null;
    };
    return { price: await resolve(prices.get(store)), promo: await resolve(promos.get(store)) };
  },
  /** Laib (Victory, Mahsanei Hashuk, H. Cohen): a JSON API behind laibcatalog.co.il/<chain>/index.html.
   *  getbranches lists branches, getfiles lists every file; downloads are /webapi/<edi>/<fileName>. */
  async laib(src, { wait = (ms) => new Promise((r) => setTimeout(r, ms)), tries = 3, waitMs = 20000 } = {}) {
    const api = (path) => fetch(`https://laibcatalog.co.il/webapi/api/${path}?edi=${src.chain}`, { headers: { 'user-agent': UA } }).then((r) => { if (!r.ok) throw new Error(`laib ${path}: HTTP ${r.status}`); return r.json(); });
    const num = (b) => String(b.number ?? b.Number).padStart(3, '0');
    // getbranches sometimes answers [] (or fails) in the early morning while getfiles is fine: a configured store
    // does not need the branch list (the every-store listing never asks for it).
    let branches = [];
    try { const b = await api('getbranches'); if (Array.isArray(b)) branches = b; } catch (err) { if (!src.store) throw err; }
    let branch = branches.find((b) => src.store && num(b) === src.store) ?? (src.store ? null : branches.find((b) => /אינטרנט|אונליין|online|מרלוג/i.test(b.name ?? b.Name ?? '')));
    if (!branch && !src.store) throw new Error(`laib: no online branch for ${src.chain}: ${branches.map((b) => b.name ?? b.Name).join(', ')}`);
    if (branch) { src.store = num(branch); src.storeName = branch.name ?? branch.Name ?? src.storeName; }
    const pick = (files, type) => latest(files.filter((f) => String(f.branchNumber).padStart(3, '0') === src.store && String(f.fileType).toLowerCase() === type).map((f) => f.fileName));
    let files = [], priceName = null;
    for (let i = 0; i < tries; i++) {
      files = await api('getfiles');
      if (!Array.isArray(files)) files = [];
      priceName = pick(files, 'pricefull');
      if (priceName) break;
      if (i < tries - 1) await wait(waitMs);
    }
    if (!priceName) {
      const newest = latest(files.map((f) => f.fileName).filter(Boolean));
      throw new Error(`${src.chainId ?? src.chain}: no PriceFull published yet for store ${src.store} (portal listed ${files.length} files, newest ${newest ?? 'none'})`);
    }
    const url = (n) => (n ? `https://laibcatalog.co.il/webapi/${src.chain}/${n}` : null);
    return { price: url(priceName), promo: url(pick(files, 'promofull')) };
  },
};

async function download(target) {
  if (!target) return null;
  const url = typeof target === 'string' ? target : target.url;
  const headers = typeof target === 'string' ? {} : target.headers;
  return decodeXml(await fetchBuffer(url, { headers }));
}

/**
 * A second store's rows added to a catalog for the barcodes the first store does not list (Hazi Hinam 203
 * behind 103, 3.10). The primary store's row always wins for a code it has; a filled row carries `sourceStore`
 * so it stays traceable (additive item field, docs/PIPELINE-CONTRACT.md §2.2). Pure, so it is tested.
 */
export function fillCatalog(catalog, fill, store) {
  const have = new Set(catalog.items.map((i) => String(i.code)));
  const added = fill.items.filter((i) => !have.has(String(i.code))).map((i) => ({ ...i, sourceStore: store }));
  return { ...catalog, items: [...catalog.items, ...added], filled: (catalog.filled ?? 0) + added.length };
}

/**
 * Is a freshly parsed catalogue fit to replace the one on disk? (main session 20.12.2026). From 19.12 the publishedprices
 * portal listed Keshet's, Tiv Taam's and Yochananof's files as "...gz.locked"; they downloaded at their usual size, parsed
 * to 0 items, and the 0-item catalogue overwrote the last good one and went out as "ok" for two days (about 44k rows gone
 * from production). A catalogue with no items, or with fewer than REFUSE_BELOW of the last good one's, is refused: the
 * caller throws before writing anything, so the chain fails, keeps its last good files, and is retried like any failure.
 * Returns the refusal text, or null when the catalogue may be written. Pure.
 */
export const REFUSE_BELOW = 0.5;
export const CATALOGUE_REFUSED = 'catalogue refused';
export function catalogueRefusal({ items, lastGoodItems = null, file = null }) {
  const from = file ? ` from ${String(file).split('/').pop()}` : '';
  if (!items) return `${CATALOGUE_REFUSED}: parsed 0 items${from}${lastGoodItems ? ` (last good catalogue ${lastGoodItems})` : ''} - keeping the last good catalogue`;
  if (lastGoodItems && items < lastGoodItems * REFUSE_BELOW) return `${CATALOGUE_REFUSED}: parsed ${items} items${from}, under ${REFUSE_BELOW * 100}% of the last good catalogue's ${lastGoodItems} - keeping the last good catalogue`;
  return null;
}

/** `offline`: rebuild catalog.full.json from the PriceFull/PromoFull already on disk (no portal access). */
/** The source a fetch of `chainId` lists from: SOURCES plus what the last good catalogue on disk says (its store, and the
 *  stand-in rule's inputs). Shared by fetchChain and listChainFiles so a check lists exactly the files a fetch would take. */
function sourceFor(chainId, { offline = false } = {}) {
  if (!SOURCES[chainId]) throw new Error(`unknown chain ${chainId}`);
  const src = { ...SOURCES[chainId], chainId };
  const dir = path.join(OUT, chainId);
  let prev = null;
  try { prev = JSON.parse(readFileSync(path.join(dir, 'catalog.full.json'), 'utf8')); } catch { /* none on disk */ }
  src.lastGoodStore = prev?.source?.store ?? null;
  const standIn = STAND_IN.chains?.[chainId];
  if (standIn && !offline) {
    const lastGood = prev ? { store: prev.source?.store ?? null, sourceDate: prev.sourceDate ?? null } : null;
    src.standIn = { stores: standIn.stores, maxAgeHours: Number(STAND_IN.maxAgeHours), today: nowIsraelISO().slice(0, 10), lastGood };
  }
  return { src, dir };
}

/**
 * Which PriceFull/PromoFull a fetch of `chainId` would take right now, without downloading them (scripts/check-newer.mjs,
 * the 30-minute check, 23.12.2026). Returns { price, promo, store } as file names; throws like a fetch would.
 */
export async function listChainFiles(chainId) {
  const { src } = sourceFor(chainId);
  const files = await portals[src.portal](src);
  const name = (t) => (t ? String(typeof t === 'string' ? t : t.url).split('?')[0].split('/').pop() : null);
  return { price: name(files.price), promo: name(files.promo), store: src.store ?? null, listed: files.listed ?? null };
}

export async function fetchChain(chainId, { offline = false } = {}) {
  const { src, dir } = sourceFor(chainId, { offline });
  mkdirSync(dir, { recursive: true });
  let files, priceXml, promoXml;
  if (offline) {
    const pricePath = path.join(dir, 'PriceFull.xml');
    if (!existsSync(pricePath)) throw new Error(`${chainId}: no ${pricePath} to rebuild from`);
    priceXml = readFileSync(pricePath, 'utf8');
    promoXml = existsSync(path.join(dir, 'PromoFull.xml')) ? readFileSync(path.join(dir, 'PromoFull.xml'), 'utf8') : null;
    const prev = existsSync(path.join(dir, 'catalog.full.json')) ? JSON.parse(readFileSync(path.join(dir, 'catalog.full.json'), 'utf8')).source : null;
    files = { price: prev?.price ?? 'PriceFull.xml', promo: prev?.promo ?? (promoXml ? 'PromoFull.xml' : null) };
  } else {
    files = await portals[src.portal](src);
    if (!files.price) {
      if (files.listed != null) throw new Error(`${chainId}: no PriceFull published yet for ${src.store ? `store ${src.store}` : 'any store'} (portal listed ${files.listed} files, newest none)`);
      throw new Error(`${chainId}: no PriceFull found for store ${src.store}`);
    }
    priceXml = await download(files.price);
    promoXml = await download(files.promo);
  }
  // Nothing is written to disk until the catalogue passed catalogueRefusal below: the files on disk are the last good ones.
  const pending = offline ? [] : [[path.join(dir, 'PriceFull.xml'), priceXml], ...(promoXml ? [[path.join(dir, 'PromoFull.xml'), promoXml]] : [])];
  const price = parsePriceFile(priceXml);
  const promo = promoXml ? parsePromoFile(promoXml, { chainId }) : null;
  const storeItemIdFor = src.storeItemId ? (item) => src.storeItemId(item.code) : (item) => item.code;
  let catalog = buildCatalogFromFiles({ chainId, price, promo, storeItemIdFor });
  // Fill-in stores (see SOURCES.hazihinam): fetched the same way, written beside the primary's files as
  // PriceFull-<store>.xml, and merged after the primary so the primary's row always wins.
  const fills = [];
  for (const f of src.fill ?? []) {
    const fsrc = { ...src, store: f.store, storeName: f.storeName };
    const pp = path.join(dir, `PriceFull-${f.store}.xml`), mp = path.join(dir, `PromoFull-${f.store}.xml`);
    let fx, fmx, ffiles;
    if (offline) {
      if (!existsSync(pp)) { console.log(`${chainId}: fill store ${f.store}: no ${pp} on disk - skipped`); continue; }
      fx = readFileSync(pp, 'utf8'); fmx = existsSync(mp) ? readFileSync(mp, 'utf8') : null; ffiles = { price: `PriceFull-${f.store}.xml`, promo: fmx ? `PromoFull-${f.store}.xml` : null };
    } else {
      try { ffiles = await portals[src.portal](fsrc); } catch (err) { console.log(`${chainId}: fill store ${f.store} not listed (${err.message}) - skipped`); continue; }
      // A fill store that did not publish today is skipped, never fatal: the primary is the catalog.
      if (!ffiles.price) { console.log(`${chainId}: fill store ${f.store}: no PriceFull today - skipped`); continue; }
      fx = await download(ffiles.price); fmx = await download(ffiles.promo);
      pending.push([pp, fx]); if (fmx) pending.push([mp, fmx]);
    }
    const fcat = buildCatalogFromFiles({ chainId, price: parsePriceFile(fx), promo: fmx ? parsePromoFile(fmx, { chainId }) : null, storeItemIdFor });
    const before = catalog.items.length;
    catalog = fillCatalog(catalog, fcat, f.store);
    fills.push({ store: f.store, storeName: f.storeName, items: fcat.items.length, added: catalog.items.length - before, price: String(typeof ffiles.price === 'string' ? ffiles.price : ffiles.price.url).split('?')[0], promo: ffiles.promo ? String(typeof ffiles.promo === 'string' ? ffiles.promo : ffiles.promo.url).split('?')[0] : null });
  }
  catalog.generatedAt = new Date().toISOString();
  catalog.source = { portal: src.portal, store: src.store, storeName: src.storeName, onlineStore: src.onlineStore !== false, price: String(typeof files.price === 'string' ? files.price : files.price.url).split('?')[0], promo: files.promo ? String(typeof files.promo === 'string' ? files.promo : files.promo.url).split('?')[0] : null };
  if (fills.length) catalog.source.fill = fills;
  catalog.sourceDate = sourceDateFromName(catalog.source.price);
  let lastGoodItems = null;
  try { lastGoodItems = JSON.parse(readFileSync(path.join(dir, 'catalog.full.json'), 'utf8')).items?.length ?? null; } catch { /* none on disk */ }
  const refusal = catalogueRefusal({ items: catalog.items.length, lastGoodItems, file: catalog.source.price });
  if (refusal) throw new Error(`${chainId}: ${refusal}`);
  for (const [file, body] of pending) writeFileSync(file, body);
  writeFileSync(path.join(dir, 'catalog.full.json'), JSON.stringify(catalog));
  const st = promo?.stats ?? null;
  const withPromo = catalog.items.filter((i) => i.promotions.length).length;
  if (st) writeFileSync(path.join(dir, 'promo-report.json'), JSON.stringify({ chainId, layout: promo.layout, ...st, itemsWithPromo: withPromo }, null, 2));
  return { chainId, items: catalog.items.length, promos: st?.promotions ?? 0, promosParsed: st?.parsed ?? 0, promosClub: st?.club ?? 0, promosSkipped: st?.skipped ?? {}, itemsWithPromo: withPromo, store: src.store, storeName: src.storeName, sourceDate: catalog.sourceDate, fills };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const chains = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const offline = process.argv.includes('--offline');
  const targets = chains.length ? chains : Object.keys(SOURCES);
  let failed = 0;
  const outcomes = {};
  for (const chainId of targets) {
    const catalogPath = path.join(OUT, chainId, 'catalog.full.json');
    try {
      const r = await fetchChain(chainId, { offline });
      const sk = Object.entries(r.promosSkipped).map(([k, v]) => `${k} ${v}`).join(', ');
      const fl = (r.fills ?? []).map((f) => `, +${f.added} from store ${f.store}`).join('');
      console.log(`${chainId.padEnd(12)} store ${r.store} (${r.storeName}): ${r.items} items${fl}, promotions ${r.promosParsed}/${r.promos} usable${r.promosClub ? ` (${r.promosClub} club)` : ''}, ${r.itemsWithPromo} items with a promo${sk ? ` [skipped: ${sk}]` : ''}`);
      outcomes[chainId] = { status: 'ok', sourceDate: r.sourceDate ?? null };
    } catch (err) {
      failed++;
      console.log(`${chainId.padEnd(12)} FAILED: ${err.message}`);
      // A chain whose portal failed keeps comparing on its last good catalog.full.json (decision
      // 22.9): only a chain with no catalog at all is "missing" (products:build drops it).
      let catalogFallback = null;
      const hasCatalog = existsSync(catalogPath);
      if (hasCatalog) {
        try {
          const prev = JSON.parse(readFileSync(catalogPath, 'utf8'));
          catalogFallback = { sourceDate: prev.sourceDate ?? null, fetchedAt: prev.generatedAt ?? null };
        } catch { /* corrupt catalog on disk: fall through with no fallback dates */ }
      }
      outcomes[chainId] = { status: hasCatalog ? 'failed' : 'missing', error: err.message, catalogFallback };
    }
  }
  try {
    updatePipelineStatus(STATUS_PATH, outcomes);
  } catch (err) {
    // Never let a status-file write problem change the fetch result the caller already saw in the
    // console output above; daily-refresh.sh parses those lines and the exit code, not this file.
    console.log(`warn: could not write ${STATUS_PATH}: ${err.message}`);
  }
  process.exit(failed ? 1 : 0);
}
