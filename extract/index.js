// Runs the extraction layers over one HTML page, earliest layer winning per field.
// Order: site-specific layer (if any), JSON-LD, meta tags.
const cheerio = require('cheerio')

const { extractJsonLd } = require('./jsonld')
const { extractMeta } = require('./meta')

const FIELDS = ['name', 'price', 'image']

/**
 * Merges layer results per field. The first layer with a value wins.
 * @param {Array<{ source: string, fields: object }>} layers
 * @returns {{ data: { name?: string, price?: string, image?: string }, sources: object }}
 */
function mergeFields (layers) {
  const data = {}
  const sources = {}
  for (const { source, fields } of layers) {
    for (const key of FIELDS) {
      if (data[key] === undefined && fields && fields[key]) {
        data[key] = fields[key]
        sources[key] = source
      }
    }
  }
  return { data, sources }
}

const isComplete = data => FIELDS.every(key => data[key])

const decode = text => cheerio.load(text, null, false).text()

/**
 * Tidies the merged fields: collapses whitespace, decodes entities and makes
 * the image URL absolute.
 */
function cleanFields (data, pageUrl) {
  const out = {}
  if (data.name) out.name = decode(data.name).replace(/\s+/g, ' ').trim() || undefined
  if (data.price) out.price = decode(data.price).replace(/\s+/g, ' ').trim() || undefined
  if (data.image) {
    try {
      out.image = new URL(decode(data.image).trim(), pageUrl).href
    } catch {
      out.image = undefined
    }
  }
  return out
}

/**
 * @param {string} html
 * @param {string} pageUrl final URL of the page, for resolving relative images
 * @param {Array<{ source: string, extract: ($: import('cheerio').CheerioAPI) => object }>} [siteLayers]
 *   site-specific layers; they run first, and the generic layers fill any gaps
 */
function extract (html, pageUrl, siteLayers = []) {
  const $ = cheerio.load(html)
  const layers = [
    ...siteLayers,
    { source: 'jsonld', extract: extractJsonLd },
    { source: 'meta', extract: extractMeta }
  ]
  const results = []
  for (const layer of layers) {
    results.push({ source: layer.source, fields: layer.extract($) })
    if (isComplete(mergeFields(results).data)) break
  }
  const { data, sources } = mergeFields(results)
  return { data: cleanFields(data, pageUrl), sources }
}

module.exports = { extract, mergeFields, cleanFields, isComplete, FIELDS }
