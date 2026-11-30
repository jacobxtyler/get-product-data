// Headless Chromium fallback through playwright-core. It uses a Chromium that is
// already installed (Alpine: `apk add chromium`), never one Playwright downloads.
// One browser is shared across lookups and closed after a period of idle time.
const fs = require('fs')

const CANDIDATE_PATHS = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable'
]
const IDLE_MS = Number(process.env.GPD_BROWSER_IDLE_MS || 60000)
const BLOCKED_RESOURCES = new Set(['image', 'media', 'font'])
// How long a site's cookies are reused across lookups, and how long to let the
// site's own scripts run on its homepage during a warm-up visit.
const COOKIE_TTL_MS = Number(process.env.GPD_BROWSER_COOKIE_TTL_MS || 30 * 60 * 1000)
const WARM_UP_SETTLE_MS = 3000

// Per-site cookies (Playwright storage state), kept in memory only.
const cookieJar = new Map()

function savedState (host) {
  const entry = cookieJar.get(host)
  if (!entry) return undefined
  if (entry.expires < Date.now()) {
    cookieJar.delete(host)
    return undefined
  }
  return entry.state
}

/**
 * True when a navigation result looks like the site refused a visitor without
 * its cookies: an HTTP/2 or connection reset, or a 403/429 response.
 * @param {{ error?: Error, status?: number }} outcome
 */
function looksRefused ({ error, status }) {
  if (error) return /ERR_HTTP2_PROTOCOL_ERROR|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|ERR_CONNECTION_CLOSED/.test(error.message)
  return status === 403 || status === 429
}

let browserPromise = null
let idleTimer = null
let active = 0

function chromiumPath (env = process.env) {
  if (env.GPD_CHROMIUM_PATH) return env.GPD_CHROMIUM_PATH
  return CANDIDATE_PATHS.find(candidate => fs.existsSync(candidate))
}

/** True unless GPD_BROWSER is off/false/0 or no Chromium can be found. */
function browserAvailable (env = process.env) {
  if (/^(off|false|0|no)$/i.test(env.GPD_BROWSER || '')) return false
  return Boolean(chromiumPath(env))
}

function parseProxy (proxy) {
  if (!proxy) return undefined
  const url = new URL(proxy)
  const server = `${url.protocol}//${url.host}`
  return {
    server,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined
  }
}

function getBrowser () {
  if (!browserPromise) {
    const { chromium } = require('playwright-core')
    const args = ['--disable-dev-shm-usage']
    // Chromium refuses to start its sandbox as root, which is how the app's container runs.
    if (typeof process.getuid === 'function' && process.getuid() === 0) args.push('--no-sandbox')
    browserPromise = chromium.launch({ executablePath: chromiumPath(), headless: true, args })
      .then(browser => {
        browser.on('disconnected', () => { browserPromise = null })
        return browser
      })
      .catch(err => {
        browserPromise = null
        throw err
      })
  }
  return browserPromise
}

async function closeBrowser () {
  clearTimeout(idleTimer)
  const pending = browserPromise
  browserPromise = null
  if (pending) await pending.then(browser => browser.close()).catch(() => {})
}

function scheduleIdleClose () {
  clearTimeout(idleTimer)
  idleTimer = setTimeout(() => { if (active === 0) closeBrowser() }, IDLE_MS)
  // Don't keep the process alive just to close the browser later.
  idleTimer.unref()
}

// A normal desktop Chrome user agent; headless Chromium otherwise says "HeadlessChrome".
const userAgentFor = version =>
  `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version.split('.')[0]}.0.0.0 Safari/537.36`

/**
 * @param {string} url
 * @param {{ proxy?: string, timeout: number, signal?: AbortSignal, log?: (message: string) => void }} options
 * @returns {Promise<{ status: number, html: string, finalUrl: string }>}
 */
async function fetchWithBrowser (url, { proxy, timeout, signal, log = () => {} }) {
  const deadline = Date.now() + timeout
  active++
  clearTimeout(idleTimer)
  let context
  const onAbort = () => { if (context) context.close().catch(() => {}) }
  if (signal) signal.addEventListener('abort', onAbort, { once: true })
  const host = new URL(url).host
  try {
    const browser = await getBrowser()
    context = await browser.newContext({
      userAgent: userAgentFor(browser.version()),
      locale: 'en-US',
      viewport: { width: 1366, height: 900 },
      proxy: parseProxy(proxy),
      storageState: savedState(host)
    })
    if (signal && signal.aborted) throw signal.reason || new Error('Aborted')
    await context.route('**/*', route =>
      BLOCKED_RESOURCES.has(route.request().resourceType()) ? route.abort() : route.continue()
    )
    const page = await context.newPage()
    const remaining = () => Math.max(1000, deadline - Date.now())

    const visit = async () => {
      try {
        const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: remaining() })
        return { response, status: response ? response.status() : 0 }
      } catch (error) {
        return { error }
      }
    }

    let outcome = await visit()
    // Some sites (Best Buy's bot protection, for one) refuse a deep link from a
    // visitor with no cookies but serve the homepage. Visit the homepage like a
    // person would, let its scripts set cookies, then try the product again.
    if (looksRefused(outcome) && deadline - Date.now() > WARM_UP_SETTLE_MS + 3000) {
      log(`browser: ${outcome.error ? outcome.error.message.split('\n')[0] : `HTTP ${outcome.status}`}; warming up on ${new URL(url).origin}/`)
      try {
        await page.goto(`${new URL(url).origin}/`, { waitUntil: 'load', timeout: Math.min(8000, remaining()) })
        await page.waitForTimeout(Math.min(WARM_UP_SETTLE_MS, Math.max(0, deadline - Date.now() - 3000)))
      } catch (err) {
        log(`browser: warm-up failed: ${err.message.split('\n')[0]}`)
      }
      outcome = await visit()
    }
    if (outcome.error) throw outcome.error

    // Product data is sometimes injected after DOMContentLoaded; wait briefly for it.
    const waitMs = Math.min(5000, deadline - Date.now() - 250)
    if (waitMs > 0) {
      await page.waitForFunction(
        () => document.querySelector('script[type="application/ld+json"], meta[property="og:title"], meta[property="og:image"]'),
        null,
        { timeout: waitMs }
      ).catch(() => {})
    }
    const result = {
      status: outcome.status,
      html: await page.content(),
      finalUrl: page.url()
    }
    if (result.status && result.status < 400) {
      cookieJar.set(host, { state: await context.storageState(), expires: Date.now() + COOKIE_TTL_MS })
    }
    return result
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort)
    if (context) await context.close().catch(() => {})
    active--
    if (active === 0) scheduleIdleClose()
  }
}

module.exports = { fetchWithBrowser, browserAvailable, chromiumPath, closeBrowser, parseProxy, looksRefused }
