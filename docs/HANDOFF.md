# מנגנון ההעברה (Handoff) - מדריך

## למה לא Deep Link?

רשתות השיווק בישראל לא מציעות קישור שמקבל רשימת ברקודים. לכן ההעברה מתבצעת ע"י קוד שרץ *בתוך*
אתר הרשת ומשחזר את בקשות "הוסף לעגלה" של האתר עצמו, עם העוגיות של המשתמש. יש שלוש דרכים להריץ
את הקוד הזה - כולן משתמשות באותו קובץ, `src/handoff/injector.cjs`:

| ערוץ | איך הקוד מגיע לדף | מתאים ל |
|---|---|---|
| **Bookmarklet עצמאי** (`/bookmarklet`, `GET /api/bookmarklet`) | סימנייה `javascript:` שמכילה את ה-injector כולו; הנתונים (פריטים + adapter) מגיעים בכתובת (`#cart_id=..&p=..`) והתוצאה חוזרת לטאב הפלטפורמה ב-`postMessage` | **Web - ערוץ הלקוח.** אין התקנה, לא תלוי ב-CSP של אתר הרשת (אומת בכל 4 הרשתות, כולל רמי לוי שחוסמת סקריפטים וחיבורים חיצוניים) |
| In-App WebView (`mobile/`) | `evaluateJavascript(GET /api/handoffs/:id/script)` - הסקריפט כולל את ה-payload, בלי קריאה לפלטפורמה מתוך הדף | מובייל |
| תוסף Chrome (`extension/`) | content script על דומייני הרשתות | כלי פיתוח / QA בלבד (מצב הקלטה, `scripts/e2e-handoff.mjs --channel extension`). לא מיועד ללקוחות |

## הזרימה

1. המשתמש לוחץ "הזמן ברשת X" → `POST /api/handoffs { lines | cartId, chainId }`.
2. השרת מתרגם את הסל ל-`storeItemId` של הרשת, שומר handoff ומחזיר `url = <chain baseUrl>#cart_id=<id>&p=<payload>`.
   ה-`p` הוא ה-payload המלא (פריטים, adapter, reportUrl) ב-base64url, כך שהדף של הרשת לא צריך לפנות לפלטפורמה.
3. האפליקציה פותחת את ה-URL בטאב חדש (עם opener) ומציגה בדיאלוג את סימניית "טען עגלה" (פעם אחת גוררים אותה לשורת הסימניות).
4. המשתמש לוחץ על הסימנייה בטאב של הרשת. ה-injector קורא את ה-payload מהכתובת (או, בלעדיו, מושך `GET /api/handoffs/<id>`), מוודא
   שהדף הנוכחי הוא אכן הדומיין של הרשת, ומריץ:
   * `session` - בקשת חימום אופציונלית (יוצרת עגלת אורח / עוגיות).
   * `add` לכל פריט, ברצף, עם השהיה `delayMs`. פריט שנכשל מסומן וממשיכים לפריט הבא.
   * דיווח `POST reportUrl`; אם ה-CSP של האתר חוסם את ה-fetch (רמי לוי) הדיווח יוצא כפיקסל תמונה
     (`GET reportUrl?s=<base64url>`, `img-src` פתוח כמעט בכל אתר), **וגם** `postMessage` לטאב הפלטפורמה שפתח את הדף.
   * חיווי למשתמש (banner) והפניה ל-`checkoutPath`.
5. האפליקציה מקבלת את התוצאה ב-`postMessage` (וגם עוקבת אחרי `GET /api/handoffs/<id>/status`) ומציגה "העגלה נטענה בהצלחה, כעת בחר מועד משלוח ובצע תשלום".

## מבנה adapter

ה-adapter הוא נתונים בלבד (JSON), ונשלח לתוסף בזמן ריצה. הדוגמה המלאה ביותר היא `src/handoff/adapters/carrefour.js`:

```js
{
  chainId: 'carrefour', name: 'קרפור', baseUrl: 'https://www.carrefour.co.il/',
  hashParam: 'cart_id', verified: true, verifiedAt: '2026-09-08', guestCart: true,
  domains: ['www.carrefour.co.il', 'carrefour.co.il'],
  itemIdKind: 'barcode',                              // מה מכיל storeItemId: 'barcode' | 'site-code'
  vars: {                                              // ערכים שנקראים מהדף לפני הריצה
    branchId: { source: 'localStorage', name: 'frontend', path: 'branchId', default: 3003 },
    cartId:   { source: 'localStorage', name: 'frontend', path: 'serverCartId' },   // waitMs: 10000 = להמתין שהאתר ייצר אותו
  },
  session: {                                           // חימום: יצירת עגלת אורח - רק אם אין cartId
    skipIfVar: 'cartId', method: 'POST', path: '/v2/retailers/1540/branches/{{branchId}}/carts', query: { appId: 4 },
    format: 'json', body: { lines: [], source: 'Category' },
    capture: [{ jsonPath: 'cart.id', var: 'cartId', localStorage: { key: 'frontend', path: 'serverCartId' } }],
  },
  lookup: {                                            // תרגום ברקוד -> מזהה פנימי של האתר (לפריט או bulk)
    method: 'GET', path: '/v2/retailers/1540/branches/{{branchId}}/products',
    query: { appId: 4, filters: '{"must":{"term":{"branch.isActive":true,"branch.isVisible":true}},"should":{"term":{"barcode":"{{barcode}}","localBarcode":"{{barcode}}"}},"mustNot":{"term":{"branch.isOutOfStock":true}}}', from: 0, size: 1 },
    bulk: false, itemsPath: 'products', idField: 'id',  // ב-bulk: matchField מזהה איזו שורה שייכת לאיזה ברקוד; קרפור שומרת קודי תוצרת רק ב-localBarcode (22.9)
  },
  add: {                                               // הוספה לעגלה - בקשה לפריט, או bulk: true לבקשה אחת לכל הסל
    method: 'POST', path: '/v2/retailers/1540/branches/{{branchId}}/carts/{{cartId}}', query: { appId: 4 },
    format: 'json', bulk: true,
    items: { as: 'list', template: { quantity: '{{qty}}', soldBy: null, retailerProductId: '{{resolvedId}}', type: 1 } },
    body: { lines: '{{items}}', source: 'Category' },
    headers: { 'X-HTTP-Method-Override': 'PATCH', Accept: 'application/json, text/plain, */*' },
    csrf: null,                                        // או { source: 'meta', name: '_csrf', header: 'CSRFToken', required: true }
    success: { statusOk: true, itemsPath: 'cart.lines', itemIdField: 'retailerProductId' },
  },
  delayMs: 150, checkoutPath: '/', redirectDelayMs: 2500,
  checkoutPrep: [{ localStorage: { key: 'frontend', path: 'cartClosed' }, value: '0' }], // דגלים שנכתבים לפני ההפניה (פותח את פאנל העגלה)
}
```

* **משתני תבנית** בכל בקשה: `storeItemId`, `barcode` (= storeItemId, או המועמד הנוכחי מ-`barcodeRewrite`), `resolvedId` (תוצאת ה-lookup, ברירת מחדל storeItemId),
  `qty`, `qtyFixed2`, `productId`, `isWeighted`, `unit`, `sellingMethod` (`BY_WEIGHT` / `BY_UNIT`), `handoffId`, `storeId`, `nowIso`, כל `vars`,
  וב-bulk גם `items` / `count` / `barcodes`. `'{{x}}'` כערך שלם שומר על הטיפוס (מספר / מערך / אובייקט) בגוף JSON.
* **מוצרים שקילים** (22.9.2026): פריט עם `isWeighted: true` ב-payload נושא `qty` בק"ג. ה-injector מצמיד את המשקל לצעד של הרשת
  (`weighted.stepPath` נקרא מאובייקט המוצר שחזר מה-`lookup` - רמי לוי `multiplication`, Self Point `unitResolution`; אחרת `weighted.step`, ברירת מחדל 0.5)
  ושולח אותו דרך הווריאנט השקיל: `add.weighted` (ספק חלקי שמתמזג מעל `add` - שופרסל `sellingMethod: BY_WEIGHT`, חצי חינם `Type: 2`),
  או ב-bulk `items.weightedTemplate` / `items.weightedValue` (Self Point `soldBy: "Weight"`). adapter שהבקשה הרגילה שלו כבר מקבלת ק"ג
  מצהיר `weighted: { supported: true }` (יוחננוף). adapter בלי אף אחד מאלה **נכשל** על השורה עם `weighted_unsupported` - קילו לעולם לא נשלח כ"N יחידות".
  התוצאה לפריט שקיל כוללת `isWeighted`, `unit` ואת ה-`qty` שנשלח בפועל (אחרי ההצמדה לצעד).
* **`lookup.barcodeRewrite`**: רשימת `{ match, replace }` (regex) שמייצרת מועמדים לחיפוש לפני הקוד המקורי - חצי חינם מפרסמת קודי תוצרת
  פנימיים כ-`7290000013008` בקובץ המחירים אבל האתר מכיר רק `13008`. המקורי תמיד נשאר אחרון, כך שברקוד אמיתי שמקרה תואם לכלל לא הולך לאיבוד.
* **מקורות** ל-`vars` ול-`csrf`: `meta` / `cookie` / `input` / `global` / `localStorage` / `sessionStorage` (עם `path` לשדה בתוך JSON), `default`, `required`, `waitMs`.
* **`success`**: `statusOk`, `jsonPath` + `equals` (למשל `user_errors.length` = 0), `textIncludes` (עם תבניות, למשל
  `data-product-code="{{storeItemId}}"`), או `itemsPath` + `itemIdField` לבקשות bulk (הפריט הצליח אם הוא מופיע ברשימה שחזרה).
  `errorPath` / `errorText` מחלצים הודעת שגיאה לדיווח.
* **`credentials`**: ברירת מחדל `include`; `omit` ל-API בדומיין אחר (יוחננוף).
* **`strategy: 'localStorageCart'`** (רמי לוי): לרשתות שבהן עגלת האורח חיה ב-localStorage. ה-injector מריץ `lookup`, מתמחר
  את הסל דרך `add` (bulk), ממזג את אובייקטי המוצר לתוך ה-store המתמיד (`localStorageCart: { key, itemsPath, idField, qtyField }`)
  ומנווט ל-`checkoutPath` כדי שהאתר יטען את הסל.

## מצב הרשתות (אומת מול האתרים החיים ב-8.9.2026)

ההקלטות המלאות (בקשות, כותרות, גופי בקשה ותגובות) נמצאות ב-`recon/<chain>*.json`; ההוכחה מקצה לקצה ב-`recon/e2e-<chain>.json`.

| רשת | פלטפורמה | עגלת אורח | בקשת ההוספה | זיהוי פריט (`storeItemId`) | אומת |
|---|---|---|---|---|---|
| שופרסל | SAP Hybris | כן (JSESSIONID; דף העגלה מפנה ל-login, הפריטים נשמרים בסשן ומתמזגים אחרי התחברות) | `POST /online/he/cart/add?cartContext[openFrom]=CATALOG&cartContext[recommendationType]=REGULAR`, JSON `{productCodePost, productCode, sellingMethod:"BY_UNIT", qty, frontQuantity, comment, affiliateCode}`, כותרת `CSRFToken` מ-`<meta name="_csrf">`; התשובה היא HTML של המיני-עגלה | קוד המוצר באתר `P_<ItemCode>`; ברקודים תחת הקידומת 729000 מקוצרים למספר שאחרי הקידומת (`7290000066318` → `P_66318`, `7290004131074` → `P_4131074`), שאר הברקודים כמו שהם (`P_7290107932080`). הכלל מיושם ב-`scripts/fetch-prices.mjs` ואומת מול ה-API של העגלה | ✅ תוסף, `e2e-shufersal.json` |
| רמי לוי | Nuxt SPA | אין עגלת שרת לאורח: הסל ב-localStorage (`ramilevy` → `cart.items`) ומתומחר ב-`POST /api/v2/cart {"store":331,"isClub":0,"supplyAt":..,"items":{"<id>":"1.00"}}` עם Bearer אנונימי סטטי מה-bundle של האתר | ראו `strategy: 'localStorageCart'`; פריטים מתורגמים ב-`POST /api/catalog {"items":"<ברקודים>","itemsBy":"barcode","store":331}` | ברקוד (מתורגם ל-id מספרי בזמן ריצה). משתמש מחובר = עגלת שרת, לא מכוסה | ✅ תוסף, `e2e-ramilevy.json` |
| קרפור | Self Point ("ZuZ", retailer 1540) | עגלת שרת לפי id בלבד, נשמר ב-localStorage `frontend.serverCartId` | `POST .../carts` (יצירה) ו-`POST .../carts/<id>` + `X-HTTP-Method-Override: PATCH` עם `lines:[{quantity, soldBy:null, retailerProductId, type:1}]`; אותו retailerProductId שוב = עדכון כמות | ברקוד → `retailerProductId` דרך `GET .../products?filters={"must":{"term":{"barcode":".."}}}` (פריט-פריט, התשובה לא מחזירה ברקוד) | ✅ ה-injector בדפדפן אמיתי, `e2e-carrefour.json` (Cloudflare חוסם דפדפנים אוטומטיים, ראו למטה) |
| ויקטורי, טיב טעם, יינות ביתן, מחסני השוק, קשת טעמים, קוויק, שוק העיר, אקספרס מהדרין | Self Point - אותה פלטפורמה כמו קרפור (`src/handoff/adapters/selfPoint.js`, מזהי retailer/branch לכל רשת) | כמו קרפור | כמו קרפור | ברקוד → `retailerProductId` | ✅ מול ה-API החי של כל אתר מדפדפן אמיתי (`recon/selfpoint-live.json`); Cloudflare חוסם דפדפנים אוטומטיים ברובם |
| חצי חינם | Angular מותאם מעל `/proxy/api` | `GET /proxy/init` מייצר סשן אורח (עוגיות H_UUID / H_Authentication) | `POST /proxy/api/item/addItemToCart {"Object":{"ItemId":7357,"Quantity":1,"Type":1,"IsCalculateCart":false}}` → `{IsOK:true}`; כשל → `ErrorResponse.ErrorDescription` | ברקוד → `Id` דרך `POST /proxy/api/item/getItemsBySearch` (התאמה לפי `BarKod`) | ✅ bookmarklet, `e2e-hazihinam.json` |
| יוחננוף | Magento 2 GraphQL (`api.yochananof.co.il`) | `createEmptyCart` → `localStorage.cartId` (האתר יוצר אותו אחרי הטעינה; ה-adapter ממתין לו עד 10 שניות) | `POST /graphql` mutation `AddProductsToCart(cartId, cartItems:[{sku, quantity}])`; הצלחה = `user_errors` ריק, כשל = `PRODUCT_NOT_FOUND`; ללא cookies (`credentials: omit`) | SKU = ברקוד | ✅ תוסף, `e2e-yochananof.json` |

**מוצרים שקילים** (נבדק מול העגלות החיות 22.9.2026, ראו "מוצרים שקילים" למעלה): שופרסל `sellingMethod: BY_WEIGHT` + `qty: "0.50"` → `data-entry-qty="0.5"`;
רמי לוי `{"<id>":"0.50"}` מתומחר כחצי קילו ו-`amount` הוא המשקל (`multiplication` = הצעד); Self Point שורה עם `soldBy: "Weight"` וכמות בק"ג (`unitResolution` = הצעד;
`soldBy: "Unit"` היה מתרגם יחידות לק"ג לפי משקל ממוצע); חצי חינם `Type: 2` (= ק"ג, `Interval 0.5`) במקום `Type: 1`; יוחננוף `quantity: 0.5` על SKU עם `item_unit: "ק״ג"`.
ההוכחה מקצה לקצה עם פריט שקיל: `node scripts/e2e-handoff.mjs <chain>` (הסל כולל 0.5 ק"ג עגבניות) - עבר ב-22.9 בחצי חינם, יוחננוף, שופרסל ורמי לוי
(`recon/e2e-<chain>.json`); בקרפור ה-injector הורץ בטאב אמיתי של האתר ושורת העגלה `עגבניה 0.5 = 5.95` אושרה מול ה-API (הדיווח ל-localhost חסום ב-CSP).
קרפור מפתחת את קודי התוצרת של המחירון רק ב-`localBarcode` (ה-`barcode` הוא `SP_TOMATOES`), ולכן ה-lookup של Self Point מסנן `barcode` או `localBarcode`.

**מגבלות ידועות:** שופרסל דורשת קוד אתר לפריטים שאינם ברקוד;
הסניף/אזור המשלוח הוא ברירת המחדל של האתר (קרפור 3003, רמי לוי 331) עד שהמשתמש בוחר אחר.

## הוכחה מקצה לקצה

```bash
npm install --no-save playwright@1.47.2 && npx playwright install chromium
node scripts/e2e-handoff.mjs shufersal                 # ערוץ ה-bookmarklet (ברירת מחדל); גם ramilevy / yochananof
node scripts/e2e-handoff.mjs shufersal --channel extension
node scripts/e2e-handoff.mjs carrefour --manual        # מדפיס URL; פותחים אותו בדפדפן אמיתי ולוחצים על הסימנייה
```

הסקריפט מרים את הפלטפורמה על 127.0.0.1 (לא `localhost` - ב-macOS שרתי פיתוח אחרים עשויים לענות על `::1`), מחליף בקטלוג
שני מוצרים במזהים אמיתיים של הרשת, יוצר handoff, פותח טאב פלטפורמה ב-Chromium שפותח ממנו את אתר הרשת (`window.open`, כמו
ה-UI), מריץ בטאב של הרשת את קוד הסימנייה, ממתין לדיווח (ברמי לוי הוא מגיע רק דרך טאב הפלטפורמה), ואז קורא את עגלת הרשת
בעצמאות (ה-API/האחסון של האתר) ומשווה. התוצאה נכתבת ל-`recon/e2e-<chain>.json`.

**קרפור** מוגנת ב-Cloudflare: Chromium אוטומטי (גם `channel: 'chrome'`) מקבל דף אימות, ולכן שם האימות נעשה עם אותו injector
מתוך דפדפן אמיתי (לא אוטומטי) ו-`--manual`.

## נוהל אימות adapter מול אתר חי

**הדרך המהירה: מצב ההקלטה של התוסף.** אתרי הרשתות חוסמים דפדפנים מכתובות IP של ענן
(Cloudflare / 403), ולכן ההקלטה נעשית מהדפדפן של משתמש אמיתי: מפעילים "מצב הקלטה" בפופאפ
של התוסף, מוסיפים מוצר אחד לעגלה באתר הרשת, ולוחצים "העתק דוח". הדוח (JSON) מכיל את כל
המידע שהנוהל הידני למטה אוסף.

**ממכונת פיתוח:** `node scripts/recon-chain.mjs <chain> --out recon --headed` פותח את האתר ב-Chromium ומקליט את
קריאות הרשת; `recon/*.json` בריפו נוצרו כך (בתוספת סקריפטים ממוקדים לכל אתר).

**הנוהל הידני:**

1. פתח את אתר הרשת, פתח DevTools → Network, סנן ל-XHR/Fetch.
2. הוסף מוצר לעגלה ידנית. רשום: URL, method, content-type, גוף הבקשה, כותרות מיוחדות (CSRF, `X-Requested-With`), ותגובת הצלחה.
3. הוסף מוצר שאזל / לא קיים ורשום איך נראית תגובת כשל (זה מה שנכנס ל-`success`).
4. בדוק במצב אורח (חלון פרטי): האם הבקשה עובדת ללא התחברות? אם נדרשת בקשת חימום - הגדר `session`.
5. עדכן את הקובץ ב-`src/handoff/adapters/<chain>.js`.
6. הרץ `node scripts/e2e-handoff.mjs <chain>`; רק כשהעגלה באתר באמת מתמלאת מסמנים `verified: true`.
7. אם יש הגבלת קצב, הגדל `delayMs`.

## סוגי שגיאות שה-injector מסווג

| `errorType` | משמעות | טיפול |
|---|---|---|
| `rejected` | האתר ענה אבל סירב (למשל אזל מהמלאי) | הפריט מסומן למשתמש, שאר הסל נטען |
| `not_in_catalog` | ה-`lookup` לא מצא את הברקוד בקטלוג האתר | הפריט מסומן למשתמש, שאר הסל נטען |
| `endpoint_missing` | 404/405/410 | התראה קריטית - כנראה שינוי API |
| `unexpected_response` | תגובה שאינה במבנה הצפוי (למשל HTML במקום JSON) | התראה קריטית |
| `csrf_missing` | לא נמצא טוקן CSRF בדף | התראה קריטית; לא נשלחות בקשות |
| `auth` | 401/403 | המשתמש יתבקש להתחבר; אפשר לנסות שוב אחרי התחברות |
| `server_error` | 5xx | מנוסה שוב בהעברה הבאה |
| `network` | הבקשה לא יצאה / CORS | בדוק שהקוד רץ בדומיין הנכון |
| `stale_injector` | שער הגרסה סירב לסימנייה (ראו למטה) | לא נשלחה אף בקשת הוספה; הלקוח מתבקש לגרור סימנייה חדשה |
| `weighted_unsupported` | פריט שקיל ל-adapter שאין לו נתיב שקיל (`add.weighted` / `weightedTemplate` / `weighted.supported`) | הפריט מסומן למשתמש; להוסיף את הנתיב השקיל ל-adapter |

## גרסאות הסימנייה ושער הגרסה (22.9) - חוזה

הסימנייה היא **עותק קפוא** של `src/handoff/injector.cjs` שיושב בשורת הסימניות של הלקוח. היא לא מתעדכנת
לבד: לקוח שגרר אותה לפני חודש ירוץ עם הקוד של לפני חודש, גם אחרי שהאדפטרים השתנו. לכן שלושה שדות גרסה,
ולכל אחד תפקיד אחר - אף אחד מהם לא מחליף את האחרים:

| שדה | מקור | למה הוא קיים | השוואה |
|---|---|---|---|
| `injectorVersion` | `INJECTOR_VERSION` ב-`injector.cjs` | semver מסודר וקריא לאדם. **השדה היחיד שהשער משווה** | `<` מותר (סדר אמיתי) |
| `displayName` | `BOOKMARK_DISPLAY_NAME` ב-`injector.cjs` | **שם הסימנייה המדויק** שהלקוח גורר, כולל הגרסה | השוואת מחרוזת |
| `version` | hash שהשרת מחשב על ה-build (`server/app.js`) | מזהה build יחיד לתמיכה ולבדיקת ההתקנה | `===` בלבד |

שלושתם חוזרים מ-`GET /api/bookmarklet`: `{ code, bytes, version, injectorVersion, displayName }`. השדות
`injectorVersion` ו-`displayName` **נוספו** ולא החליפו דבר - `version` נשאר כפי שהיה (docs/PIPELINE-CONTRACT:
החוזה המפורסם הוא תוסף בלבד).

**למה השער על ה-semver ולא על ה-hash.** ה-hash מערבב בתוכו את ה-origin, ולכן אותו קוד בדיוק מקבל hash
שונה ב-localhost ובפרודקשן; רשימת hash-ים בצד השרת הייתה נשברת בין הסביבות. בנוסף hash הוא חסר סדר -
`<` עליו הוא באג, לא אופטימיזציה. ה-semver מסודר, זהה בכל סביבה, וגם זה שהלקוח רואה בשורת הסימניות.

**למה `displayName` הוא שדה שרת ולא מחרוזת באתר.** האתר מפנה את הלקוח לסימנייה בשמה ("לחצו על טען
עגלה"). אם הכותרת של הסימנייה שנגררה שונה מהשם שבהוראה, ההוראה מצביעה על שם שלא קיים בשורת הסימניות של
הלקוח. לכן גם הכותרת וגם ההוראות נגזרות מאותו קבוע. החלטת נאור (22.9): השם נשאר `טען עגלה` והגרסה
מתווספת בסוף - `טען עגלה v1.1.0`. אין שינוי שם.

### שער הגרסה

ב-payload, שני שדות **אופציונליים** שה-backend שולח:

| שדה | טיפוס | משמעות |
|---|---|---|
| `minInjectorVersion` | semver | כל injector מתחת לזה מסורב. השער הרגיל: ערך אחד, מונוטוני |
| `blockedInjectorVersions` | מערך semver | משיכה של build בודד תקול, בלי להרים את הרצפה מעל builds תקינים |

**השער רדום כל עוד ה-payload לא מבקש אותו.** אין שדות - אין שער, וה-injector רץ כרגיל. לכן אפשר לפרסם
את ה-injector הזה לפני שה-backend שולח את השדה, ו-payload מ-backend ישן ממשיך לעבוד. `minInjectorVersion`
שלא ניתן לפענח מתעלמים ממנו (טעות backend אינה סיבה לסרב לכל הלקוחות); `blockedInjectorVersions` עדיין פועל.

השער רץ ב-`execute()`, **לפני בקשת ההוספה הראשונה**, ולא ב-`bootstrap` בלבד - כל נקודות הכניסה (סימנייה,
תוסף, WebView) עוברות דרכו, ועגלה שהתמלאה חצי היא בדיוק מה שהוא בא למנוע. כשהוא מסרב: הודעה לעברית
(`alert` + באנר) "הסימנייה שלכם ישנה. חזרו לנטוסל, מחקו אותה וגררו אותה מחדש.", אפס בקשות הוספה, אין
הפניה ל-checkout - ובכל זאת **נשלח דוח**, כדי שהפלטפורמה תדע איזה build סורב:

```json
{ "stale": true, "injectorVersion": "1.0.0", "requiredInjectorVersion": "1.1.0",
  "staleReason": "below_minimum", "version": "<build hash>",
  "total": 3, "okCount": 0, "failCount": 3, "warnings": ["stale_injector"],
  "results": [
    { "storeItemId": "P_1", "name": "חלב 3%", "qty": 2, "ok": false,
      "errorType": "stale_injector", "error": "הסימנייה ישנה - הפריט לא נוסף" }
  ] }
```

`staleReason` הוא `below_minimum` / `blocked` / `unknown_version`. `total` נשאר מספר הפריטים שסורבו, כדי
ש"0 מתוך 3" יהיה גלוי.

**שורה לכל פריט, לא מערך ריק.** רשימת התוצאות היא המקום היחיד שבו קונה רואה *למה* פריט מסוים חסר, ולכן
כל פריט שסורב מקבל שורה משלו עם `errorType: 'stale_injector'` ועם נוסח קריא ב-`error`. מכיוון שאלה כשלים
אמיתיים, `failCount` סופר אותם - וכך דוח מסורב נקרא כ"נכשל" ולא כ"הושלם עם אפס פריטים", עוד לפני שהפלטפורמה
לומדת לקרוא את `stale`.

**אבל זו אינה עדות נגד הרשת.** לא נשלחה אליה ולו בקשה אחת. `AlertMonitor.record` מדלג על סיכום עם
`stale: true` (`src/handoff/alerts.js`), אחרת גל של סימניות ישנות אחרי שחרור היה נראה כמו רשת שנשברה.
השמירה היא על `stale` ולא על סוג השגיאה, כדי שלא תבלע תקלה אמיתית שמגיעה באותו חלון.

**מה שעוד חסר (צד ה-backend, קומיט נפרד).** `handoffService.recordResults` לא שומר את `stale`. מאז
שהשורות נספרות ב-`failCount` הסטטוס כבר יוצא `failed` ולא `completed`, כלומר הבאג החמור נסגר - אבל
`failed` עדיין מערבב "הרשת סירבה לכל הפריטים" עם "הסימנייה של הלקוח ישנה". ה-backend צריך לשמור את
`stale` ולתת לו מצב משלו ("לא בוצעה העברה").

**מגבלה.** סימניות שכבר נמצאות אצל לקוחות נושאות injector שקדם לשער ולא יכבדו אותו. השער מגן על כל
שחרור מכאן והלאה, לא רטרואקטיבית.

**נוהל שחרור.** כל שינוי התנהגותי ב-`injector.cjs` מעלה את `INJECTOR_VERSION`. ה-hash מתעדכן לבד.
**גם מיזוג הוא שינוי כזה**, גם כשאיש לא נגע בקבוע.

*למה זה כתוב במפורש (22.9).* ה-branch של השער נחתך לפני ש-`cbf2910` לימד את ה-injector לשלוח ק"ג, ולכן
ה-build ממנו ידע לסרב לסימנייה ישנה אבל לא ידע לשלוח משקל. המיזוג `b74f543` הוסיף 107 שורות של שליחת
משקל ל-injector שעדיין קרא לעצמו `1.0.0` - שתי סימניות, אותו semver, התנהגות שונה. זה בדיוק מה שהשער
לא יכול להבחין בו, כי הוא משווה semver. הגרסה הועלתה ל-`1.1.0` וזו הסיבה. (לא היו משתמשים אמיתיים
בחלון הזה - דגלי סטייג'ינג.)

*מה שומר על זה עכשיו.* `weightedContract` ב-`test/injector.test.js` קורא את האדפטרים ושואל את ה-injector
אם הוא יודע לשרת כל אחד מהם שמכריז על נתיב שקיל. ה-branch של השער היה נכשל בו: הטסטים שלו היו ירוקים רק
משום שלא הריצו אף נתיב שקיל. זה לא תופס "שינוי התנהגותי" באופן כללי - שום טסט לא יתפוס - אבל הוא תופס את
הסוג שקרה כאן: injector ואדפטרים שנפרדו זה מזה.

## חנות ההדגמה

`/demo-store/` היא רשת מדומה שנבנתה לפי אותו חוזה: עגלת אורח בעוגייה, `<meta name="demo-csrf">`,
`POST /demo-store/api/cart/add` שמחזיר `{ ok: true }` או `{ ok: false, error }`, ודף `/demo-store/cart`.
בדף הדמו נטען `/handoff.js` ישירות (במקום תוסף) כדי שהזרימה תעבוד ללא התקנות. הבדיקה
`test/api.test.js` מריצה את ה-injector האמיתי מול החנות הזו ומוודאת שהעגלה שם מתמלאת.
