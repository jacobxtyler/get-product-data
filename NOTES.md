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

## Phase 3: fetch layer

- `fetch/index.js` `fetchPage(url, { timeout, proxy, signal, accept })` tries methods cheapest
  first inside one time budget. The first method gets at most 8 s (at least 3 s) so about 10 s
  stays for the browser; the last method gets whatever remains. A 404/410 stops immediately.
  An optional `accept(page)` check (Phase 4 will pass "extraction found a name") moves on to the
  next method; if every method fails that check, the best real page is still returned.
- `fetch/impersonate.js`: runs `curl-impersonate --impersonate chrome146 --compressed` (lexiforest
  fork, v2.3.2 published 2026-10-30, with musl builds for Alpine). Binary from
  `GPD_CURL_IMPERSONATE` or `PATH`; target from `GPD_IMPERSONATE`. curl's `--max-time` plus a
  SIGKILL backstop and abort-signal kill, so no child outlives its budget. Proxy via `--proxy`.
- `fetch/plain.js`: Node `fetch` with Chrome headers, used only when curl-impersonate is missing
  and no proxy is set, so a configured proxy is never bypassed.
- `fetch/browser.js`: `playwright-core` 1.65.1 driving an installed Chromium (`GPD_CHROMIUM_PATH`,
  else `/usr/bin/chromium` and similar). Loaded only when needed; one shared browser closed after
  `GPD_BROWSER_IDLE_MS` (default 60 s) idle; `GPD_BROWSER=off` disables it. Each lookup gets a
  fresh context with a normal Chrome user agent and per-context proxy; images, media and fonts
  are blocked. Adds `--no-sandbox` only when running as root, as the app's container does.
- `fetch/detect.js`: HTTP ≥ 400, pages under 512 bytes, or challenge markers (Access Denied,
  PerimeterX, Incapsula, Cloudflare, Amazon CAPTCHA) on pages with no product metadata.

Not yet verified live: running the downloaded curl-impersonate binary was blocked by this
session's permission checks, and no Chromium is installed here. Offline tests cover the process
handling with stub scripts and the orchestration with fake methods.

Container setup for christmas-community (to confirm in Phase 6):

```dockerfile
RUN apk --no-cache add chromium
ARG CURL_IMPERSONATE_VERSION=v2.3.2
RUN arch="$(uname -m)" && \
    wget -qO- "https://github.com/lexiforest/curl-impersonate/releases/download/${CURL_IMPERSONATE_VERSION}/curl-impersonate-${CURL_IMPERSONATE_VERSION}.${arch}-linux-musl.tar.gz" \
      | tar -xz -C /usr/local/bin curl-impersonate
ENV GPD_CHROMIUM_PATH=/usr/bin/chromium
```

## Phase 4: new entry point and site pruning

- `index.js` keeps `getProductData(url, proxy, timeout)` and the `.sites` / `.version` exports,
  plus `closeBrowser()`. Pipeline: normalize → site API (`fetchData`, if the module has one) →
  page fetch → extraction (site `extract` layer, then JSON-LD, then meta) → return.
  `timeout` is the total budget (default `GPD_TIMEOUT_MS` or 20000 ms; the app passes none).
  `proxy` defaults to `GPD_PROXY`. Throws when the page can't be loaded and nothing was found,
  or when a page loads but has no product data. Fields may be `undefined`.
- `GPD_DEBUG=1` logs the normalized URL, each fetch attempt, and the source of each field.
  `node cli.js <url>` is a dry run with that logging on.
- Deviation from the plan: site layers run before the generic layers instead of after. The only
  modules left exist because they know their site better (e.g. Steam's og:title is
  "<Game> on Steam"), so they should win; generic layers fill their gaps.
- The meta layer also reads schema.org microdata (`<meta itemprop="price">`), which gives Steam
  its price and should help other stores.

Live run of the new pipeline with only Node fetch available here (no curl-impersonate, no
Chromium), 85 URLs: name 19 (old code: 12), price 6 (old: 9), image 18 (old: 11). The lost prices
were LEGO (page now blocked) and Steam (no structured price), both fixed by the kept modules
below. Best Buy timed out: Node's fetch hangs on it, as the old code's comment warned.

Kept site modules (everything else deleted):

| Module | Why kept | Shape |
| --- | --- | --- |
| Amazon | Pages have no JSON-LD or OpenGraph product data | `extract($)`; the recursive CAPTCHA retry is gone |
| LEGO | Product pages return 403; LEGO's GraphQL API answers plain requests | `fetchData()`; skipped when a proxy is set (Node fetch can't use one) |
| Steam | og:title is "<Game> on Steam" | `extract($)` for the name only |

Verified live after the rewrite: Amazon, LEGO, Steam and Zappos (generic) return all three fields.

- URLs from deleted modules whose pages still exist moved to `test/live/cases.js` (52 URLs, no
  expected values). `.sites` now lists the three modules plus "Most other stores (any page with
  standard product data)" so the app's supported-sites page stays accurate.
- Removed dependencies: node-fetch, https-proxy-agent, child-process-promise. Runtime deps are now
  cheerio and playwright-core.
- Offline tests (50): end-to-end against a local HTTP server, plus saved real Amazon and Steam pages.
