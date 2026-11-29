const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')

const { extract, mergeFields } = require('../../extract')
const { formatPrice } = require('../../extract/price')

const fixture = name => fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'html', name), 'utf8')
const PAGE = 'https://shop.example.com/products/item?id=1'

test('formatPrice formats amounts with a currency symbol', () => {
  assert.equal(formatPrice(849.99, 'USD'), '$849.99')
  assert.equal(formatPrice('1,299.00', 'usd'), '$1,299.00')
  assert.equal(formatPrice('89.00', 'CAD'), 'CA$89.00')
  assert.equal(formatPrice('12.5'), '$12.50')
  assert.equal(formatPrice('$12.99'), '$12.99')
  assert.equal(formatPrice('0', 'USD'), undefined)
  assert.equal(formatPrice('', 'USD'), undefined)
  assert.equal(formatPrice('Sold out'), undefined)
})

test('JSON-LD in @graph with ImageObject and AggregateOffer', () => {
  const { data, sources } = extract(fixture('jsonld-graph.html'), PAGE)
  assert.deepEqual(data, {
    name: 'Wool Socks & Liners',
    price: '$12.50',
    image: 'https://shop.example.com/img/socks.jpg'
  })
  assert.deepEqual(sources, { name: 'jsonld', price: 'jsonld', image: 'jsonld' })
})

test('JSON-LD array, full-URI type, image array, priceSpecification; bad JSON ignored', () => {
  const { data } = extract(fixture('jsonld-array.html'), PAGE)
  assert.deepEqual(data, {
    name: 'Desk Lamp',
    price: '$1,299.00',
    image: 'https://cdn.example.com/lamp-1.jpg'
  })
})

test('ProductGroup takes price and image from its first variant', () => {
  const { data } = extract(fixture('jsonld-productgroup.html'), PAGE)
  assert.deepEqual(data, {
    name: 'Fleece Jacket',
    price: 'CA$89.00',
    image: 'https://cdn.example.com/jacket.jpg'
  })
})

test('meta tags only, with a protocol-relative image', () => {
  const { data, sources } = extract(fixture('meta-only.html'), PAGE)
  assert.deepEqual(data, {
    name: 'Glitter Hoodie',
    price: '$55.00',
    image: 'https://cdn.example.com/hoodie.jpg'
  })
  assert.equal(sources.name, 'meta')
})

test('Twitter card tags as a last resort', () => {
  const { data } = extract(fixture('twitter-only.html'), PAGE)
  assert.deepEqual(data, { name: 'Board Game', image: 'https://cdn.example.com/game.png' })
})

test('fields merge across layers, earlier layer winning', () => {
  const { data, sources } = extract(fixture('mixed.html'), PAGE)
  assert.deepEqual(data, {
    name: 'Headphones',
    price: '$199.99',
    image: 'https://cdn.example.com/headphones.jpg'
  })
  assert.deepEqual(sources, { name: 'jsonld', price: 'jsonld', image: 'meta' })
})

test('a page with no product data returns no fields', () => {
  const { data } = extract(fixture('empty.html'), PAGE)
  assert.deepEqual(data, {})
})

test('site layers run first and generic layers fill the gaps', () => {
  const site = { source: 'site:test', extract: () => ({ name: 'Site name', price: '$1.00' }) }
  const { data, sources } = extract(fixture('twitter-only.html'), PAGE, [site])
  assert.equal(data.name, 'Site name')
  assert.equal(data.price, '$1.00')
  assert.equal(data.image, 'https://cdn.example.com/game.png')
  assert.deepEqual(sources, { name: 'site:test', price: 'site:test', image: 'meta' })
})

test('layers stop once every field is filled', () => {
  const site = { source: 'site:test', extract: () => ({ name: 'A', price: '$1.00', image: 'https://x/a.jpg' }) }
  const { sources } = extract(fixture('jsonld-graph.html'), PAGE, [site])
  assert.deepEqual(sources, { name: 'site:test', price: 'site:test', image: 'site:test' })
})

test('mergeFields ignores empty values', () => {
  const { data } = mergeFields([
    { source: 'a', fields: { name: '', price: undefined } },
    { source: 'b', fields: { name: 'B', price: '$2.00' } }
  ])
  assert.deepEqual(data, { name: 'B', price: '$2.00' })
})
