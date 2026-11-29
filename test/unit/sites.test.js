const fs = require('fs')
const assert = require('node:assert/strict')
const { test, afterEach } = require('node:test')
const path = require('path')

const { extract } = require('../../extract')
const amazon = require('../../sites/amazon')
const lego = require('../../sites/lego')
const steam = require('../../sites/steam')

const fixture = name => fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'html', name), 'utf8')
const layerFor = site => [{ source: `site:${site.name}`, extract: site.extract }]

test('Amazon: reads title, price and largest image from a saved product page', () => {
  const url = 'https://www.amazon.com/dp/B0722KTW4T'
  const { data, sources } = extract(fixture('real-amazon-B0722KTW4T.html'), url, layerFor(amazon))
  assert.equal(data.name, 'Mini Shopping Cart, Red Handle & Sign')
  assert.equal(data.price, '$6.39')
  assert.match(data.image, /^https:\/\/m\.media-amazon\.com\/images\/I\/61rnQnTcrFL\./)
  assert.deepEqual(sources, { name: 'site:Amazon', price: 'site:Amazon', image: 'site:Amazon' })
})

test('Amazon: no price on "see all buying options" pages', () => {
  const html = '<span id="productTitle"> Thing </span><div id="unqualifiedBuyBox"></div><span class="a-price"><span class="a-offscreen">$1.00</span></span>'
  assert.deepEqual(amazon.extract(require('cheerio').load(html)), { name: 'Thing', price: undefined, image: undefined })
})

test('Steam: plain game name from the page, price from microdata', () => {
  const url = 'https://store.steampowered.com/app/620/Portal_2/'
  const { data, sources } = extract(fixture('real-steam-620.html'), url, layerFor(steam))
  assert.equal(data.name, 'Portal 2')
  assert.equal(data.price, '$9.99')
  assert.match(data.image, /^https:\/\/shared\.fastly\.steamstatic\.com\/.*620/)
  assert.deepEqual(sources, { name: 'site:Steam', price: 'meta', image: 'meta' })
})

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

test('LEGO: queries the GraphQL API with slug and locale', async () => {
  let request
  globalThis.fetch = async (url, init) => {
    request = { url, init, body: JSON.parse(init.body) }
    return new Response(JSON.stringify({
      data: { product: { name: 'Eiffel Tower', primaryImage: 'https://www.lego.com/cdn/10307.png', variant: { price: { formattedAmount: '629,99 €' } } } }
    }), { status: 200 })
  }
  const data = await lego.fetchData('https://www.lego.com/fr-fr/product/eiffel-tower-10307', { timeout: 5000 })
  assert.equal(request.url, 'https://www.lego.com/api/graphql/LegoProduct')
  assert.equal(request.body.variables.slug, 'eiffel-tower-10307')
  assert.equal(request.init.headers['x-locale'], 'fr-FR')
  assert.deepEqual(data, { name: 'Eiffel Tower', price: '629,99 €', image: 'https://www.lego.com/cdn/10307.png' })
})

test('LEGO: refuses to bypass a configured proxy', async () => {
  globalThis.fetch = async () => { throw new Error('should not be called') }
  await assert.rejects(
    lego.fetchData('https://www.lego.com/en-us/product/x-1', { timeout: 5000, proxy: 'http://p:1' }),
    /proxy is configured/
  )
})

test('LEGO: getProductData uses the API and skips the page when it has every field', async () => {
  process.env.GPD_CURL_IMPERSONATE = 'off'
  process.env.GPD_BROWSER = 'off'
  const urls = []
  globalThis.fetch = async (url) => {
    urls.push(String(url))
    return new Response(JSON.stringify({
      data: { product: { name: 'Millennium Falcon', primaryImage: 'https://www.lego.com/cdn/75192.png', variant: { price: { formattedAmount: '$849.99' } } } }
    }), { status: 200 })
  }
  const getProductData = require('../..')
  const data = await getProductData('https://www.lego.com/en-us/product/millennium-falcon-75192?utm_source=share')
  assert.deepEqual(data, { name: 'Millennium Falcon', price: '$849.99', image: 'https://www.lego.com/cdn/75192.png' })
  assert.deepEqual(urls, ['https://www.lego.com/api/graphql/LegoProduct'])
})
