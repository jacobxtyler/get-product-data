# VPS test plan for get-product-data

You are testing the `rework/pipeline` branch of get-product-data on a VPS. The library
takes a product URL and returns `{ name, price, image }`. It feeds a self-hosted Christmas
wishlist app, but **this test runs the library on its own in a Docker container that mirrors
the app's runtime** (`node:24.22.3-alpine`, running as root). The app itself is not needed.

The main question: **does Best Buy work from this VPS?** The Best Buy links to test are
real phone-shared links in `test/fixtures/urls.txt`. The new fetch layer tries
curl-impersonate (a curl build with Chrome's TLS fingerprint) first, then headless Chromium.
Neither has been tested on a real server yet.

## Rules

- Do not modify the library's code (anything outside `test/vps/`). Report problems instead.
- You may change `test/vps/Dockerfile` only to get the image to build or the tools to run
  (for example, a missing Alpine package). Record every change in the report.
- Keep requests slow. The scripts already run one URL at a time with pauses; do not run
  scripts in parallel, loop them, or shorten the pauses.
- Do not try to get past CAPTCHAs or login pages, add paid services, or add a proxy that
  the owner did not provide.
- Do not put credentials in files. If a proxy URL with a password is provided, pass it
  only as an environment variable on the command line.

## Steps

### 1. Get the code

```sh
git clone --branch rework/pipeline https://github.com/jacobxtyler/get-product-data.git
cd get-product-data
git log --oneline -1
```

### 2. Build the test image

```sh
docker build -f test/vps/Dockerfile --build-arg GIT_COMMIT=$(git rev-parse --short HEAD) -t gpd-test .
docker images gpd-test   # note the image size
```

If the build fails, fix only the Dockerfile (see Rules), rebuild, and note what you changed.

### 3. Smoke-check the tools

```sh
docker run --rm gpd-test sh -c 'uname -m; curl-impersonate --version | head -1; chromium --version'
```

All three lines must print versions. If `curl-impersonate` fails to start (for example, a
missing shared library), report the exact error. Try adding the missing Alpine package in
the Dockerfile, rebuild, and note it.

### 4. Run the full check

This takes about 30–45 minutes. It writes a Markdown report to `./report/`.

```sh
mkdir -p report
docker run --rm --name gpd-test -v "$PWD/report:/app/report" gpd-test
```

Options, passed as `-e NAME=value` to `docker run`:
- `SKIP_FULL=1` skips the slow run over every store (section 7). Use it for a quick first pass.
- `PROXY_URL=http://user:pass@host:port` also tests Best Buy through a proxy (section 4b).
  Use one only if the owner gives you one.
- `SOAK_COUNT=50` sets the number of lookups in the leak test.

While section 8 (soak) is running, in a second terminal, record memory twice, a few minutes
apart:

```sh
docker stats --no-stream gpd-test
```

### Quick retest (when asked for only this)

Rebuild the image first (step 2), then:

```sh
docker run --rm gpd-test node test/vps/quick.js 2>&1 | tee report/quick-$(date -u +%Y%m%dT%H%M%SZ).log
```

This takes about two minutes. It runs each Best Buy URL from `urls.txt`, the first one again,
then one Target and one Macy's page, all in one process with debug logging. Report the full
log. Lines to look for:
- `warming up on https://www.bestbuy.com/`: the browser was refused and visited the homepage.
- `browser: ok`: the product page loaded in the browser.
- On the repeated Best Buy lookup, no warm-up line means cookies were reused.
- For Target and Macy's, `price:` should name a source instead of `not found`.

### 5. If Best Buy fails everywhere

If sections 3 and 4 both show every Best Buy URL blocked (HTTP 403, `bot challenge page`, or
timeouts), run one manual comparison to separate "this VPS's IP is blocked" from "the tools
don't work":

```sh
docker run --rm gpd-test node cli.js 'https://www.zappos.com/p/beyond-yoga-spacedye-everyday-hoodie-silver-mist/product/9562917/color/187216'
docker run --rm gpd-test sh -c "curl-impersonate --impersonate chrome146 --compressed -s -o /dev/null -w '%{http_code}\n' https://www.bestbuy.com/"
```

Then stop and report. Do not keep retrying Best Buy.

## What counts as a pass

| Check | Pass |
| --- | --- |
| Image builds; curl-impersonate and Chromium start | yes |
| Offline unit tests (section 2) | 0 failures |
| Best Buy URLs from urls.txt (section 3) | name, price and image returned for each |
| Browser fallback alone (section 4) | the first Best Buy URL returns data with curl-impersonate off |
| Live runs (sections 6–7) | no crashes; record the counts. These are years-old links from the upstream repo, so many dead or changed products are expected |
| Soak (section 8) | `SOAK RESULT: PASS`; node RSS does not keep climbing across the run |
| Processes after runs (section 9) | `none` |

## What to report back

Reply with a short summary followed by the report file. The summary should include:

1. Pass or fail for each row of the table above.
2. For each Best Buy URL: which method fetched it (`curl-impersonate` or `browser`), how long
   it took, and which layer produced each field. This is in the `[get-product-data]` lines.
3. The summary line of each live run (`N URLs. Got name: …`).
4. Image size, the two `docker stats` memory readings, and the soak's first and last node RSS.
5. Every change you made to `test/vps/Dockerfile`, with the reason.
6. Anything unexpected, quoted exactly, such as error messages or stack traces.

Attach `report/report-*.md` in full.
