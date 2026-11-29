// Turns structured price data into the display string the app stores, e.g. "$849.99".

const NUMBER = /^\d{1,3}(?:[,\s]\d{3})*(?:\.\d+)?$|^\d+(?:\.\d+)?$/

/**
 * @param {string|number|undefined} amount e.g. 849.99, "849.99", "1,299.00"
 * @param {string} [currency] ISO 4217 code such as "USD"; defaults to USD
 * @returns {string|undefined}
 */
function formatPrice (amount, currency) {
  if (amount === undefined || amount === null || amount === '') return undefined
  const text = String(amount).trim()
  if (!NUMBER.test(text)) {
    // Already a display string such as "$849.99"; keep it if it has a digit.
    return /\d/.test(text) ? text : undefined
  }
  const value = Number(text.replace(/[,\s]/g, ''))
  if (!Number.isFinite(value) || value <= 0) return undefined
  const code = typeof currency === 'string' && /^[A-Za-z]{3}$/.test(currency.trim())
    ? currency.trim().toUpperCase()
    : 'USD'
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).format(value)
  } catch {
    return `${value.toFixed(2)} ${code}`
  }
}

module.exports = { formatPrice }
