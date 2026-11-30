#!/bin/sh
# Runs every VPS check inside the test container and writes one report.
#   docker run --rm -v "$PWD/report:/app/report" gpd-test
# Optional env: PROXY_URL (proxy to test with), SKIP_FULL=1 (skip the long run),
# SOAK_COUNT (default 50).
set -u
mkdir -p /app/report
REPORT=/app/report/report-$(date -u +%Y%m%dT%H%M%SZ).md
LIB=/app
cd "$LIB"

section () { printf '\n## %s\n\n' "$1" | tee -a "$REPORT"; }
run () {
  printf '```\n$ %s\n' "$*" >> "$REPORT"
  "$@" 2>&1 | tee -a "$REPORT"
  printf '```\n' >> "$REPORT"
}

printf '# get-product-data VPS test report\n\nStarted %s (UTC)\n' "$(date -u)" | tee "$REPORT"
printf 'Commit: %s\n' "$(cat /app/.commit 2>/dev/null || echo unknown)" | tee -a "$REPORT"

section "1. Environment"
run uname -m
run node --version
run sh -c 'curl-impersonate --version | head -1'
run chromium --version

section "2. Offline unit tests"
run npm test --silent

# Best Buy URLs come from test/fixtures/urls.txt (real phone-shared links).
BESTBUY_URLS=$(grep -vE '^[[:space:]]*(#|$)' test/fixtures/urls.txt | sed 's/[[:space:]]#.*$//' | grep -i 'bestbuy\.com' || true)
FIRST_BESTBUY=$(echo "$BESTBUY_URLS" | head -1)

section "3. Best Buy URLs from urls.txt, one at a time (the main check)"
if [ -z "$BESTBUY_URLS" ]; then
  echo "No Best Buy URLs in test/fixtures/urls.txt; skipped." | tee -a "$REPORT"
else
  for url in $BESTBUY_URLS; do
    run node cli.js "$url"
    sleep 5
  done

  section "4. Browser fallback forced on (curl-impersonate off)"
  run env GPD_CURL_IMPERSONATE=off node cli.js "$FIRST_BESTBUY"
  sleep 5

  if [ -n "${PROXY_URL:-}" ]; then
    section "4b. Best Buy through PROXY_URL"
    run node cli.js "$FIRST_BESTBUY" --proxy "$PROXY_URL"
    sleep 5
  fi
fi

section "5. Other phone-shared URLs in urls.txt"
OTHER_URLS=$(grep -vE '^[[:space:]]*(#|$)' test/fixtures/urls.txt | sed 's/[[:space:]]#.*$//' | grep -vi 'bestbuy\.com' || true)
if [ -n "$OTHER_URLS" ]; then
  for url in $OTHER_URLS; do
    run node cli.js "$url"
    sleep 5
  done
else
  echo "No non-Best Buy URLs in urls.txt yet; skipped." | tee -a "$REPORT"
fi

section "6. Live suite: Amazon"
run node test/live/run.js --site amazon

if [ "${SKIP_FULL:-0}" != "1" ]; then
  section "7. Live suite: everything else (slow)"
  run node test/live/run.js --skip amazon
fi

section "8. Soak: leftover processes and memory in one long-lived process"
run node test/vps/soak.js --count "${SOAK_COUNT:-50}"

section "9. Processes after all runs"
run sh -c "ps -o pid,comm,rss | grep -E 'curl-imperson|chrom' || echo 'none'"

printf '\nFinished %s (UTC)\n' "$(date -u)" | tee -a "$REPORT"
echo "Report written to $REPORT"
