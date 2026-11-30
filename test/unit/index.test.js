// End-to-end tests of getProductData against a local HTTP server: no retailer
// traffic. curl-impersonate and the browser are switched off, so pages are
// fetched with Node's fetch.
const fs = require('fs')
const http = require('http')
const assert = require('node:assert/strict')
const { test, before, after } = require('node:test')
const path = require('path')

process.env.GPD_CURL_IMPERSONATE = 'off'
process.env.GPD_BROWSER = 'off'
delete process.env.GPD_PROXY

const getProductData = require('../..')

const fixture = name => fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'html', name), 'utf8')
const pad = html => html.replace('</body>', `${' '.repeat(600)}</body>`)

let server
let base
before(async () => {
  server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x')
    if (pathname === '/hang') return // never respond
    const pages = {
      '/graph': fixture('jsonld-graph.html'),
      '/mixed': fixture('mixed.html'),
      '/challenge': fixture('empty.html'),
      '/no-price': fixture('twitter-only.html'),
      '/empty': `<html><head><title>About us</title></head><body><p>${'We sell things. '.repeat(60)}</p></body></html>`
    }
    if (pathname === '/missing') {
      res.writeHead(404)
      return res.end('not found')
    }
    if (pathname === '/blocked') {
      res.writeHead(403)
      return res.end('denied')
    }
    if (!pages[pathname]) {
      res.writeHead(500)
      return res.end()
    }
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(pad(pages[pathname]))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})
after(() => {
  server.closeAllConnections()
  server.close()
})

test('returns name, price and image from a product page', async () => {
  const data = await getProductData(`${base}/graph?utm_source=share`)
  assert.deepEqual(data, {
    name: 'Wool Socks & Liners',
    price: '$12.50',
    image: `${base}/img/socks.jpg`
  })
})

test('accepts share text around the URL and merges layers', async () => {
  const data = await getProductData(`Look at these! ${base}/mixed`)
  assert.deepEqual(data, {
    name: 'Headphones',
    price: '$199.99',
    image: 'https://cdn.example.com/headphones.jpg'
  })
})

test('returns a partial result when no method finds a price', async () => {
  const data = await getProductData(`${base}/no-price`)
  assert.deepEqual(data, { name: 'Board Game', price: undefined, image: 'https://cdn.example.com/game.png' })
})

test('throws when the page has no product data', async () => {
  await assert.rejects(getProductData(`${base}/empty`), /Could not find product data/)
})

test('throws when the page is a bot challenge', async () => {
  const challenge = fixture('empty.html') // titled "Access Denied"
  assert.match(challenge, /Access Denied/)
  await assert.rejects(getProductData(`${base}/challenge`), /bot challenge page/)
})

test('throws on 404 and on blocked pages', async () => {
  await assert.rejects(getProductData(`${base}/missing`), /not found \(HTTP 404\)/)
  await assert.rejects(getProductData(`${base}/blocked`), /Could not load the product page \(fetch: HTTP 403\)/)
})

test('throws when there is no URL at all', async () => {
  await assert.rejects(getProductData('a red scarf'), /No product URL found/)
})

test('never outlives its timeout', async () => {
  const started = Date.now()
  await assert.rejects(getProductData(`${base}/hang`, undefined, 800), /Timed out after 800 milliseconds|Could not load/)
  assert.ok(Date.now() - started < 1500, `took ${Date.now() - started} ms`)
})

test('keeps the .sites and .version exports the app uses', () => {
  assert.ok(Array.isArray(getProductData.sites))
  for (const site of getProductData.sites) assert.equal(typeof site.name, 'string')
  assert.equal(getProductData.version, require('../../package.json').version)
})
