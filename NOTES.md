# Rework notes

Working notes for the pipeline rework (branch `rework/pipeline`). Newest phase last.

## How christmas-community uses this library

Checked against the `jacobxtyler/christmas-community` fork on 2026-11-29.

- Runtime: `node:24.22.3-alpine` Docker image, deployed on a VPS. Alpine (musl) matters for
  Chromium: Playwright's bundled browser does not run there, so Phase 3 uses Alpine's
  `chromium` package through `playwright-core`.
- Dependency: `"get-product-name": "1"` from the npm registry. `src/manager.js` runs
  `npm update get-product-name` every hour unless `UPDATE_GPD=false`. To use this fork the app
  must depend on it directly and set `UPDATE_GPD=false`.
- Calls:
  - `src/structures/Wishlist.js` `add()`: `getProductData(url, _CC.config.proxyServer)`. Errors are
    caught and shown to the user as non-fatal; the item is still saved with its URL.
  - `src/structures/Wishlist.js` `refreshItemData()`: `getProductData(item.url)`, no proxy (app bug).
    The route catches errors and flashes them.
  - Neither call passes `timeout`, so the library default applies.
- Other exports used: `.sites` (supported-sites page lists `site.name`), `.version` (admin page).
- Error behavior to keep: throw on fetch failure, timeout, or when nothing at all is extracted, so
  the user sees a message instead of a blank item or a false "refreshed" message.

## Phase 0: setup and baseline

- Removed stale `shrinkwrap.yaml` and `pnpm-lock.yaml`; added `.env` to `.gitignore`.
- `engines.node` is `>=24` to match the app.
- cheerio `1.0.0-rc.3` → `^1.2.0`.
- Replaced mocha and chai with Node's built-in test runner:
  - `npm test` runs offline unit tests in `test/unit/` and never touches the network.
  - `npm run test:live` runs `test/live/run.js`: one URL at a time with a 3 s pause
    (`GPD_LIVE_PAUSE_MS`), printing a Markdown table. `--site <name>`, `--skip <name>`, `--urls`.
- `test/fixtures/urls.txt` is for real phone-shared URLs, one per line.
- Deviation from the plan: node-fetch is not replaced yet. Built-in `fetch` cannot use the
  per-call `proxy` argument without adding undici. The old site modules keep node-fetch until
  Phase 4 prunes them; the new fetch layer (Phase 3) brings its own proxy handling.

### Baseline

Run on 2026-11-29 with `npm run test:live -- --skip amazon`
(Amazon skipped: its getter retries CAPTCHA pages forever in the background).

74 URLs: name for 12, price for 9, image for 11; 55 threw. "OK" below means name and price
were both returned, whether or not they matched the old expected values.

| Site | OK | Typical failure |
| --- | --- | --- |
| LEGO | 5/5 | |
| Steam | 2/2 | |
| Apple | 1/2 | selector error |
| Bing Shopping | 1/2 | empty fields |
| Target | 1/2 | 404 (product gone) |
| Generic (Shopify) | 1/2 | 404 (product gone) |
| Best Buy | 0/2 | curl exits: `HTTP/2 stream 1 was not closed cleanly: INTERNAL_ERROR` (fingerprint block) |
| eBay, Etsy, GOAT, Home Depot, Kobo, Kohl's, Macy's, Neiman Marcus, Bergdorf Goodman, Newegg, PCPartPicker, bol.com, Zazzle | 0 | 403 Forbidden |
| AliExpress | 0/2 | redirected to login |
| Banggood, GameStop, IKEA, Lowes | 0 | selector or data-shape errors |
| Teespring, Walmart, Zappos | 0 | empty fields |
| Google Shopping, Kitchen & Company, Wish, Christmas Tree Shops | 0 | 404 or site gone |

Takeaway: most failures are bot blocking (403, HTTP/2 resets), not extraction. Phase 3's
browser-like fetch is the main fix; JSON-LD extraction covers the selector rot.

## Phase 1: extraction layers

- `extract/jsonld.js`: every `application/ld+json` block, including arrays, `@graph`, full-URI
  types, `ProductGroup` variants, `ImageObject`, `AggregateOffer` and `priceSpecification`.
  Unparseable blocks are skipped.
- `extract/meta.js`: OpenGraph and `product:` price tags, then Twitter card tags. Reads
  `property`, `name` and `itemprop` attributes.
- `extract/price.js`: formats amount + currency as a display string (`$849.99`, `CA$89.00`).
  Defaults to USD when the currency is missing.
- `extract/index.js`: runs layers in order, merges per field (earliest wins), stops once all three
  fields are filled, and records which layer produced each field. Decodes entities, collapses
  whitespace and makes image URLs absolute.
- Offline tests use small hand-written fixtures in `test/fixtures/html/`. Real page fixtures wait
  for Phase 3: plain curl got 403 from lttstore.com even with a Chrome user agent.

## Phase 2: URL normalization

- `normalize.js`: finds the URL in share text, resolves known short-link hosts (`a.co`, `amzn.to`,
  `bit.ly`, ...) with `redirect: 'manual'` so the destination page is never downloaded, then strips
  tracking parameters (`utm_*`, `fbclid`, `gclid`, `irclickid`, `ref`, ...). Product identifiers such
  as `skuId`, `preselect` and Amazon's `psc` are kept. Amazon-only names (`qid`, `sr`, `ref=` path
  segment) are stripped only on Amazon hosts.
- If resolving a short link fails, the short link is used as-is; the page fetch follows redirects.
