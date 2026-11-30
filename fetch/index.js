// Fetches a product page, cheapest method first, within one time budget:
//   1. curl-impersonate (Chrome fingerprint), or Node fetch if it isn't installed
//   2. headless Chromium, if the first attempt looks blocked
const { fetchWithBrowser, browserAvailable } = require('./browser')
const { blockReason, isNotFound } = require('./detect')
const { fetchWithCurlImpersonate, findCurlImpersonate } = require('./impersonate')
const { fetchPlain } = require('./plain')

// Time kept back for the browser while the first method runs, and the most the
// first method may take.
const BROWSER_RESERVE_MS = 10000
const FIRST_METHOD_MAX_MS = 8000
const FIRST_METHOD_MIN_MS = 3000

class FetchError extends Error {
  constructor (message, attempts) {
    super(message)
    this.name = 'FetchError'
    this.attempts = attempts
  }
}

/** The methods available in this environment, in the order to try them. */
function defaultMethods ({ proxy, env = process.env } = {}) {
  const methods = []
  const binary = findCurlImpersonate(env)
  if (binary) {
    methods.push({ name: 'curl-impersonate', fetch: (url, opts) => fetchWithCurlImpersonate(url, { ...opts, binary }) })
  } else if (!proxy) {
    // Node's fetch can't use the proxy argument; never bypass a configured proxy.
    methods.push({ name: 'fetch', fetch: fetchPlain })
  }
  if (browserAvailable(env)) methods.push({ name: 'browser', fetch: fetchWithBrowser })
  return methods
}

function budgetFor (index, methods, remaining) {
  if (index === methods.length - 1) return remaining
  const wanted = Math.min(FIRST_METHOD_MAX_MS, remaining - BROWSER_RESERVE_MS)
  return Math.min(remaining, Math.max(FIRST_METHOD_MIN_MS, wanted))
}

/**
 * @param {string} url
 * @param {object} options
 * @param {number} options.timeout total time budget in ms
 * @param {string} [options.proxy]
 * @param {AbortSignal} [options.signal]
 * @param {(page: { html: string, finalUrl: string }) => boolean} [options.accept]
 *   extra check that the page has complete product data; failing it moves on to the next
 *   method, and the last page that failed only this check is returned if nothing better comes
 * @param {Array<{ name: string, fetch: Function }>} [options.methods] override, for tests
 * @param {(message: string) => void} [options.log]
 * @returns {Promise<{ html: string, finalUrl: string, status: number, method: string, attempts: object[] }>}
 */
async function fetchPage (url, options) {
  const { timeout, proxy, signal, accept, log = () => {} } = options
  const methods = options.methods || defaultMethods({ proxy })
  if (!methods.length) {
    throw new FetchError('No fetch method available: a proxy is set but curl-impersonate and Chromium are not installed', [])
  }
  const deadline = Date.now() + timeout
  const attempts = []
  let partial

  for (const [index, method] of methods.entries()) {
    const remaining = deadline - Date.now()
    if (remaining < 500) break
    const budget = budgetFor(index, methods, remaining)
    let page
    try {
      page = await method.fetch(url, { proxy, timeout: budget, signal, log })
    } catch (err) {
      if (signal && signal.aborted) throw err
      attempts.push({ method: method.name, error: err.message })
      log(`${method.name}: failed: ${err.message}`)
      continue
    }
    if (isNotFound(page.status)) {
      throw new FetchError(`Product page not found (HTTP ${page.status})`, attempts)
    }
    let reason = blockReason(page)
    if (!reason && accept && !accept(page)) {
      reason = 'incomplete product data'
      partial = { ...page, method: method.name }
    }
    if (!reason) {
      log(`${method.name}: ok (HTTP ${page.status})`)
      return { ...page, method: method.name, attempts }
    }
    attempts.push({ method: method.name, reason })
    log(`${method.name}: ${reason}`)
  }

  // A real page with only some of the product data is still worth extracting from.
  if (partial) return { ...partial, attempts }
  const summary = attempts.map(a => `${a.method}: ${a.reason || a.error}`).join('; ') || 'out of time'
  throw new FetchError(`Could not load the product page (${summary})`, attempts)
}

module.exports = { fetchPage, defaultMethods, FetchError }
