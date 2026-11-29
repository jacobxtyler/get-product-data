// Cleans up product URLs as people share them from phones: pulls the URL out
// of surrounding share text, resolves short links, and strips tracking
// parameters while keeping product identifiers such as skuId.

const TRACKING_PARAMS = new Set([
  'fbclid', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'msclkid', 'yclid',
  'twclid', 'ttclid', 'li_fat_id', 'mc_cid', 'mc_eid', 'igshid', 'igsh',
  'ref', 'ref_', 'ref_src', 'irclickid', 'irgwc', 'clickid', 'cjevent', 'cjdata',
  'ranmid', 'raneaid', 'ransiteid', '_branch_match_id', '_branch_referrer',
  'srsltid', 'spm'
])

// Short names that are only known to be tracking on Amazon.
const AMAZON_TRACKING_PARAMS = new Set([
  'linkcode', 'linkid', 'content-id', '_encoding', 'smid', 'qid', 'sr',
  'sprefix', 'crid', 'dib', 'dib_tag', 'ie'
])

const TRACKING_PREFIXES = ['utm_', 'pd_rd_', 'pf_rd_', 'mtm_', 'pk_', 'hsa_', 'oly_']

// Hosts that only redirect to the real product page.
const SHORTENER_HOSTS = new Set([
  'a.co', 'amzn.to', 'amzn.eu', 'amzn.asia', 'bit.ly', 'tinyurl.com', 't.co',
  'walmrt.us', 'ebay.us', 'etsy.me', 'tgt.biz', 'bby.us', 'goo.gl', 'rb.gy',
  'shorturl.at', 'ow.ly', 'buff.ly', 'lnkd.in', 'spr.ly', 'urlgeni.us', 'joinhoney.com'
])

const MAX_REDIRECTS = 5

const isAmazon = hostname => /(^|\.)amazon\.[a-z.]+$/i.test(hostname)

const isTracking = (key, hostname) => {
  const lower = key.toLowerCase()
  if (isAmazon(hostname) && AMAZON_TRACKING_PARAMS.has(lower)) return true
  return TRACKING_PARAMS.has(lower) || TRACKING_PREFIXES.some(prefix => lower.startsWith(prefix))
}

/**
 * Finds the first http(s) URL in shared text such as
 * "Check out this item at Best Buy https://www.bestbuy.com/...".
 * @param {string} text
 * @returns {string|undefined}
 */
function findUrl (text) {
  if (typeof text !== 'string') return undefined
  const match = text.match(/https?:\/\/[^\s<>"']+/i)
  if (match) return match[0].replace(/[),.;!?\]]+$/, '')
  const bare = text.trim()
  // Accept "www.example.com/item" without a scheme.
  if (/^www\.[^\s]+\.[^\s]+$/i.test(bare)) return `https://${bare}`
  return undefined
}

/**
 * Strips tracking parameters and fragments. Does not touch the network.
 * @param {string} input a URL or text containing one
 * @returns {string} the cleaned URL
 * @throws {Error} when no http(s) URL can be found
 */
function cleanUrl (input) {
  const found = findUrl(input)
  if (!found) throw new Error(`No product URL found in "${String(input).slice(0, 100)}"`)
  const url = new URL(found)
  url.hash = ''
  for (const key of [...url.searchParams.keys()]) {
    if (isTracking(key, url.hostname)) url.searchParams.delete(key)
  }
  // Amazon puts tracking in the path too: /dp/B000.../ref=sr_1_8
  if (isAmazon(url.hostname)) {
    url.pathname = url.pathname.replace(/\/ref=[^/]*$/i, '')
  }
  return url.href
}

const isShortLink = href => SHORTENER_HOSTS.has(new URL(href).hostname.toLowerCase().replace(/^www\./, ''))

/**
 * Follows redirects for known short-link hosts without downloading the
 * destination page. Other URLs are returned unchanged.
 * @param {string} href
 * @param {{ timeout?: number, fetch?: typeof fetch, signal?: AbortSignal }} [options]
 */
async function resolveShortLink (href, options = {}) {
  const fetchImpl = options.fetch || globalThis.fetch
  const timeout = options.timeout ?? 5000
  let current = href
  for (let hop = 0; hop < MAX_REDIRECTS && isShortLink(current); hop++) {
    const signals = [AbortSignal.timeout(timeout)]
    if (options.signal) signals.push(options.signal)
    const res = await fetchImpl(current, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.any(signals),
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' }
    })
    // We only need the Location header; drop the body.
    if (res.body && typeof res.body.cancel === 'function') res.body.cancel().catch(() => {})
    const location = res.headers.get('location')
    if (res.status < 300 || res.status >= 400 || !location) break
    current = new URL(location, current).href
  }
  return current
}

/**
 * Full normalization: find the URL, resolve short links, strip tracking.
 * If resolving a short link fails, the original URL is used.
 * @param {string} input
 * @param {{ timeout?: number, fetch?: typeof fetch, signal?: AbortSignal }} [options]
 * @returns {Promise<string>}
 */
async function normalizeUrl (input, options) {
  const cleaned = cleanUrl(input)
  let resolved = cleaned
  try {
    resolved = await resolveShortLink(cleaned, options)
  } catch {
    // Fall back to the short link; the page fetch follows redirects itself.
  }
  return resolved === cleaned ? cleaned : cleanUrl(resolved)
}

module.exports = { normalizeUrl, cleanUrl, findUrl, resolveShortLink, isShortLink }
