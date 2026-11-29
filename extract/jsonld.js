// Reads schema.org Product data from <script type="application/ld+json"> blocks.
const { formatPrice } = require('./price')

const PRODUCT_TYPES = new Set(['product', 'productgroup', 'productmodel', 'individualproduct', 'vehicle'])

function typesOf (node) {
  const raw = node && node['@type']
  const list = Array.isArray(raw) ? raw : [raw]
  return list
    .filter(t => typeof t === 'string')
    .map(t => t.replace(/^.*[/:#]/, '').toLowerCase())
}

const isProduct = node => typesOf(node).some(t => PRODUCT_TYPES.has(t))

function parseJson (text) {
  const cleaned = text
    .replace(/^\s*<!--/, '')
    .replace(/-->\s*$/, '')
    .replace(/^\s*\/\/<!\[CDATA\[/, '')
    .replace(/\/\/\]\]>\s*$/, '')
    .trim()
  if (!cleaned) return undefined
  try {
    return JSON.parse(cleaned)
  } catch {
    // Some sites leave raw newlines or tabs inside strings.
    try {
      return JSON.parse(cleaned.replace(/[\n\r\t]+/g, ' '))
    } catch {
      return undefined
    }
  }
}

// Walks arrays, @graph and nested objects, collecting every product node.
function collectProducts (value, out = [], depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return out
  if (Array.isArray(value)) {
    for (const item of value) collectProducts(item, out, depth + 1)
    return out
  }
  if (isProduct(value)) out.push(value)
  for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item']) {
    if (value[key]) collectProducts(value[key], out, depth + 1)
  }
  return out
}

function firstString (value) {
  if (typeof value === 'string') return value.trim() || undefined
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = firstString(item)
      if (found) return found
    }
  }
  return undefined
}

function imageOf (value) {
  if (!value) return undefined
  if (typeof value === 'string') return value.trim() || undefined
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = imageOf(item)
      if (found) return found
    }
    return undefined
  }
  if (typeof value === 'object') return imageOf(value.url || value.contentUrl || value['@id'])
  return undefined
}

// Returns { amount, currency } from an Offer, AggregateOffer, or array of either.
function offerPrice (offers, inheritedCurrency) {
  if (!offers) return undefined
  if (Array.isArray(offers)) {
    for (const offer of offers) {
      const found = offerPrice(offer, inheritedCurrency)
      if (found) return found
    }
    return undefined
  }
  if (typeof offers !== 'object') return undefined
  const currency = offers.priceCurrency || inheritedCurrency
  const amount = [offers.price, offers.lowPrice, offers.highPrice]
    .find(v => v !== undefined && v !== null && v !== '')
  if (amount !== undefined) return { amount, currency }
  const spec = offerPrice(offers.priceSpecification, currency)
  if (spec) return spec
  return offerPrice(offers.offers, currency)
}

function fieldsOf (product) {
  let price = offerPrice(product.offers)
  let image = imageOf(product.image)
  const variants = Array.isArray(product.hasVariant) ? product.hasVariant : []
  for (const variant of variants) {
    if (!price) price = offerPrice(variant && variant.offers)
    if (!image) image = imageOf(variant && variant.image)
  }
  return {
    name: firstString(product.name),
    price: price ? formatPrice(price.amount, price.currency) : undefined,
    image
  }
}

/**
 * @param {import('cheerio').CheerioAPI} $
 * @returns {{ name?: string, price?: string, image?: string }}
 */
function extractJsonLd ($) {
  const products = []
  $('script[type="application/ld+json"]').each((_, el) => {
    const data = parseJson($(el).text())
    if (data) collectProducts(data, products)
  })
  // The first product that has a name is usually the page's main product;
  // fill any gaps from the others.
  const ordered = [...products.filter(p => firstString(p.name)), ...products.filter(p => !firstString(p.name))]
  const result = {}
  for (const product of ordered) {
    const fields = fieldsOf(product)
    for (const key of ['name', 'price', 'image']) {
      if (!result[key] && fields[key]) result[key] = fields[key]
    }
  }
  return result
}

module.exports = { extractJsonLd, collectProducts }
