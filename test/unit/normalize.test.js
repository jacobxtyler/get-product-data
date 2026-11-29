const { test } = require('node:test')
const assert = require('node:assert/strict')

const { normalizeUrl, cleanUrl, findUrl } = require('../../normalize')

test('findUrl pulls the URL out of phone share text', () => {
  assert.equal(
    findUrl('Check out this deal at Best Buy! https://www.bestbuy.com/site/foo/6290167.p?skuId=6290167'),
    'https://www.bestbuy.com/site/foo/6290167.p?skuId=6290167'
  )
  assert.equal(findUrl('  https://a.co/d/7WpDUNl  '), 'https://a.co/d/7WpDUNl')
  assert.equal(findUrl('(see https://example.com/item).'), 'https://example.com/item')
  assert.equal(findUrl('www.target.com/p/thing/-/A-123'), 'https://www.target.com/p/thing/-/A-123')
  assert.equal(findUrl('just a gift idea'), undefined)
})

test('cleanUrl strips tracking params and keeps product identifiers', () => {
  assert.equal(
    cleanUrl('https://www.bestbuy.com/site/samsung-tv/6290167.p?skuId=6290167&utm_source=share&utm_medium=ios&irclickid=abc&ref=212#reviews'),
    'https://www.bestbuy.com/site/samsung-tv/6290167.p?skuId=6290167'
  )
  assert.equal(
    cleanUrl('https://www.target.com/p/lego/-/A-89123456?preselect=89123456&fbclid=x&gclid=y'),
    'https://www.target.com/p/lego/-/A-89123456?preselect=89123456'
  )
  assert.equal(
    cleanUrl('https://shop.example.com/item?id=42&UTM_Campaign=Holiday'),
    'https://shop.example.com/item?id=42'
  )
})

test('cleanUrl removes Amazon path and query tracking but keeps psc', () => {
  assert.equal(
    cleanUrl('https://www.amazon.com/Supermarket-Handcart/dp/B0722KTW4T/ref=sr_1_8?ie=UTF8&qid=1&sr=8-8&psc=1'),
    'https://www.amazon.com/Supermarket-Handcart/dp/B0722KTW4T?psc=1'
  )
})

test('cleanUrl leaves Amazon-only names alone on other sites', () => {
  assert.equal(
    cleanUrl('https://shop.example.com/search?sr=1&qid=2&utm_source=x'),
    'https://shop.example.com/search?sr=1&qid=2'
  )
})

test('cleanUrl rejects text with no URL', () => {
  assert.throws(() => cleanUrl('socks'), /No product URL/)
  assert.throws(() => cleanUrl('ftp://example.com/file'), /No product URL/)
})

// A fake fetch that serves a fixed redirect map and records calls.
function fakeFetch (redirects) {
  const calls = []
  const impl = async (url, init) => {
    calls.push({ url, init })
    const location = redirects[url]
    if (location instanceof Error) throw location
    return {
      status: location ? 301 : 200,
      headers: new Headers(location ? { location } : {}),
      body: null
    }
  }
  return { impl, calls }
}

test('normalizeUrl follows short-link redirects, then cleans the result', async () => {
  const { impl, calls } = fakeFetch({
    'https://a.co/d/7WpDUNl': 'https://www.amazon.com/dp/B01DFKC2SO/ref=cm_sw_r_cp_api?_encoding=UTF8&psc=1&pd_rd_i=x'
  })
  const url = await normalizeUrl('Look at this https://a.co/d/7WpDUNl', { fetch: impl })
  assert.equal(url, 'https://www.amazon.com/dp/B01DFKC2SO?psc=1')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].init.redirect, 'manual')
})

test('normalizeUrl follows chained short links and relative locations', async () => {
  const { impl } = fakeFetch({
    'https://bit.ly/abc': 'https://tinyurl.com/xyz',
    'https://tinyurl.com/xyz': '/landing?utm_source=x',
    'https://tinyurl.com/landing?utm_source=x': undefined
  })
  // tinyurl.com/landing is still a shortener host, so it is requested once and
  // returns 200; the result is cleaned.
  assert.equal(await normalizeUrl('https://bit.ly/abc', { fetch: impl }), 'https://tinyurl.com/landing')
})

test('normalizeUrl does not touch the network for normal product URLs', async () => {
  const { impl, calls } = fakeFetch({})
  const url = await normalizeUrl('https://www.bestbuy.com/site/x/123.p?skuId=123&utm_source=a', { fetch: impl })
  assert.equal(url, 'https://www.bestbuy.com/site/x/123.p?skuId=123')
  assert.equal(calls.length, 0)
})

test('normalizeUrl keeps the short link when resolving fails', async () => {
  const { impl } = fakeFetch({ 'https://amzn.to/3abc': new Error('network down') })
  assert.equal(await normalizeUrl('https://amzn.to/3abc', { fetch: impl }), 'https://amzn.to/3abc')
})
