// Decides whether a fetched page is a real product page or a block/challenge.

const NOT_FOUND_STATUS = new Set([404, 410])

const CHALLENGE_PATTERNS = [
  /<title>\s*(access denied|just a moment|attention required|pardon our interruption|robot or human|are you a (robot|human)|security check|request (blocked|rejected)|verify you are human)/i,
  /px-captcha|_Incapsula_Resource|cf-chl-|\/cdn-cgi\/challenge-platform|errors\/validateCaptcha|captcha-delivery\.com|perimeterx/i
]

const PRODUCT_SIGNAL = /application\/ld\+json|property=["']og:title|product:price/i

const MIN_BODY_LENGTH = 512

/**
 * @param {{ status?: number, html?: string }} page
 * @returns {string|undefined} why the page looks blocked, or undefined if it looks usable
 */
function blockReason ({ status, html }) {
  if (status >= 400) return `HTTP ${status}`
  if (!html || html.trim().length < MIN_BODY_LENGTH) return 'empty page'
  if (!PRODUCT_SIGNAL.test(html) && CHALLENGE_PATTERNS.some(pattern => pattern.test(html))) {
    return 'bot challenge page'
  }
  return undefined
}

const isNotFound = status => NOT_FOUND_STATUS.has(status)

module.exports = { blockReason, isNotFound }
