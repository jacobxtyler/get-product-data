// Node's built-in fetch with browser-like headers. Used only when
// curl-impersonate is not installed and no proxy is configured.

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9'
}

/**
 * @param {string} url
 * @param {{ timeout: number, signal?: AbortSignal }} options
 */
async function fetchPlain (url, { timeout, signal }) {
  const signals = [AbortSignal.timeout(timeout)]
  if (signal) signals.push(signal)
  const res = await fetch(url, { headers: HEADERS, redirect: 'follow', signal: AbortSignal.any(signals) })
  const html = await res.text()
  return { status: res.status, html, finalUrl: res.url || url }
}

module.exports = { fetchPlain }
