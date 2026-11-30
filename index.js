// getProductData(url, proxy, timeout) -> Promise<{ name, price, image }>
//
// Pipeline: normalize the URL; ask the site's API if its module has one; fetch
// the page (curl-impersonate, then headless Chromium if blocked); extract fields
// with the site's layer (if any), then JSON-LD, then meta tags; return whatever
// was found. Throws when nothing at all could be found.
const { extract, FIELDS } = require('./extract')
const { fetchPage } = require('./fetch')
const { closeBrowser } = require('./fetch/browser')
const { normalizeUrl } = require('./normalize')
const { sitesArray } = require('./util')

const DEFAULT_TIMEOUT_MS = 20000
const SHORT_LINK_MAX_MS = 5000

const sites = sitesArray()

function siteFor (url) {
  return sites.find(site => site.URLs.some(regex => regex.test(url)))
}

function makeLogger () {
  if (!/^(1|true|on|yes)$/i.test(process.env.GPD_DEBUG || '')) return () => {}
  return message => console.error(`[get-product-data] ${message}`)
}

// Rejects as soon as the signal aborts, so a lookup never outlives its budget.
function withDeadline (promise, signal, timeout) {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new Error(`Timed out after ${timeout} milliseconds.`))
    if (signal.aborted) return onAbort()
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

async function lookup (input, proxy, timeout, signal, log) {
  const deadline = Date.now() + timeout
  const url = await normalizeUrl(input, { timeout: Math.min(SHORT_LINK_MAX_MS, timeout / 4), signal })
  log(`url: ${url}`)

  const site = siteFor(url)
  const fields = {}
  const sources = {}
  const fill = (found, source) => {
    for (const field of FIELDS) {
      if (!fields[field] && found[field]) {
        fields[field] = found[field]
        sources[field] = source
      }
    }
  }
  const complete = () => FIELDS.every(field => fields[field])

  // 1. A site API, when one exists, is the cheapest and most reliable source.
  if (site && typeof site.fetchData === 'function') {
    try {
      fill(await site.fetchData(url, { proxy, timeout: deadline - Date.now(), signal }), `api:${site.name}`)
    } catch (err) {
      if (signal.aborted) throw err
      log(`api:${site.name}: failed: ${err.message}`)
    }
  }

  // 2. Fetch the page and run the extraction layers.
  let pageError
  if (!complete()) {
    const layers = site && typeof site.extract === 'function'
      ? [{ source: `site:${site.name}`, extract: $ => site.extract($, url) }]
      : []
    // Parse each page once: accept() and the final read see the same HTML.
    let cached = { html: null, result: null }
    const extractFrom = page => {
      if (cached.html !== page.html) cached = { html: page.html, result: extract(page.html, page.finalUrl || url, layers) }
      return cached.result
    }
    try {
      const page = await fetchPage(url, {
        timeout: deadline - Date.now(),
        proxy,
        signal,
        log,
        // Missing a name or price (e.g. filled in later by JavaScript) moves on to
        // the browser; the partial page is still used if nothing better comes.
        accept: page => {
          const { data } = extractFrom(page)
          return Boolean(data.name && data.price)
        }
      })
      log(`fetched with ${page.method} (HTTP ${page.status}) from ${page.finalUrl || url}`)
      const result = extractFrom(page)
      for (const field of FIELDS) {
        if (result.data[field]) fill({ [field]: result.data[field] }, result.sources[field])
      }
    } catch (err) {
      if (signal.aborted) throw err
      pageError = err
      log(`page: ${err.message}`)
    }
  }

  for (const field of FIELDS) log(`${field}: ${sources[field] || 'not found'}`)
  if (!fields.name && !fields.price && !fields.image) {
    throw pageError || new Error(`Could not find product data at ${url}`)
  }
  return { name: fields.name, price: fields.price, image: fields.image }
}

/**
 * @param {string} url product URL, or share text containing one
 * @param {string} [proxy] proxy URL for all requests; defaults to GPD_PROXY
 * @param {number} [timeout] total time budget in ms; defaults to GPD_TIMEOUT_MS or 20000
 * @returns {Promise<{ name?: string, price?: string, image?: string }>}
 */
async function getProductData (url, proxy, timeout) {
  const budget = Number(timeout) || Number(process.env.GPD_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS
  const signal = AbortSignal.timeout(budget)
  const log = makeLogger()
  return withDeadline(lookup(url, proxy || process.env.GPD_PROXY || undefined, budget, signal, log), signal, budget)
}

module.exports = getProductData
// The app's supported-sites page lists each entry's name. Only a few sites need
// their own module now, so say that every other store with standard product data
// works too.
module.exports.sites = [
  ...sites,
  { name: 'Most other stores (any page with standard product data)', URLs: [], testCases: [] }
]
module.exports.closeBrowser = closeBrowser
module.exports.version = require('./package.json').version
