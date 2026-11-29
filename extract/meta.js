// Reads OpenGraph, product and Twitter card <meta> tags.
const { formatPrice } = require('./price')

function metaFactory ($) {
  return (...keys) => {
    for (const key of keys) {
      const el = $(`meta[property="${key}"], meta[name="${key}"], meta[itemprop="${key}"]`).first()
      const content = el.attr('content')
      if (content && content.trim()) return content.trim()
    }
    return undefined
  }
}

/**
 * @param {import('cheerio').CheerioAPI} $
 * @returns {{ name?: string, price?: string, image?: string }}
 */
function extractMeta ($) {
  const meta = metaFactory($)
  const name = meta('og:title', 'twitter:title')

  const amount = meta('og:price:amount', 'product:price:amount', 'product:sale_price:amount')
  const currency = meta('og:price:currency', 'product:price:currency', 'product:sale_price:currency')
  const price = formatPrice(amount, currency) || formatPrice(meta('og:price'))

  const image = meta('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src')

  return { name, price, image }
}

module.exports = { extractMeta, metaFactory }
