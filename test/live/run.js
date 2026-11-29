// Live checks against real retailer pages. Requests run one at a time with a
// pause between them so we never hammer a site. Not part of `npm test`.
//
//   npm run test:live                 # site module testCases + test/live/cases.js
//   npm run test:live -- --site best  # only sites whose name matches
//   npm run test:live -- --skip amazon  # leave out sites whose name matches
//   npm run test:live -- --urls       # URLs in test/fixtures/urls.txt
const fs = require('fs')
const path = require('path')

const getProductData = require('../..')
const { sitesArray } = require('../../util')

const PAUSE_MS = Number(process.env.GPD_LIVE_PAUSE_MS || 3000)
const TIMEOUT_MS = Number(process.env.GPD_TIMEOUT_MS || 20000)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function readUrls () {
  const file = path.join(__dirname, '..', 'fixtures', 'urls.txt')
  return fs.readFileSync(file, 'utf8')
    .split('\n')
    .map(line => line.replace(/\s+#.*$/, '').trim())
    .filter(line => line && !line.startsWith('#'))
    .map(url => ({ site: 'urls.txt', url }))
}

// Site modules' testCases (with expected values) plus URLs from removed modules.
function readSiteCases (filter, skip) {
  const matches = name =>
    (!filter || name.toLowerCase().includes(filter.toLowerCase())) &&
    (!skip || !name.toLowerCase().includes(skip.toLowerCase()))
  const moduleCases = sitesArray()
    .flatMap(site => site.testCases.map(tc => ({ site: site.name, url: tc.url, expected: tc })))
  return [...moduleCases, ...require('./cases')].filter(c => matches(c.site))
}

const short = value => value === undefined ? '' : String(value).replace(/[|\n]/g, ' ').slice(0, 60)

async function main () {
  const args = process.argv.slice(2)
  const option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
  const cases = args.includes('--urls')
    ? readUrls()
    : readSiteCases(option('--site'), option('--skip'))
  if (!cases.length) {
    console.log('No cases to run.')
    return
  }

  const proxy = process.env.GPD_PROXY || process.env.PROXY
  console.log('| Site | URL | name | price | image | Note |')
  console.log('| --- | --- | --- | --- | --- | --- |')
  const totals = { name: 0, price: 0, image: 0, errors: 0 }
  for (const [i, c] of cases.entries()) {
    if (i) await sleep(PAUSE_MS)
    let result, error
    try {
      result = await getProductData(c.url, proxy, TIMEOUT_MS)
    } catch (err) {
      error = err.message
      totals.errors++
    }
    const cells = ['name', 'price', 'image'].map(field => {
      const got = result && result[field]
      if (got) totals[field]++
      if (!got) return 'NO'
      if (!c.expected) return 'yes'
      return got === c.expected[field] ? 'match' : 'yes, differs'
    })
    const note = error ? `error: ${short(error)}` : short(result && result.name)
    console.log(`| ${c.site} | ${short(c.url)} | ${cells.join(' | ')} | ${note} |`)
  }
  console.log(`\n${cases.length} URLs. Got name: ${totals.name}, price: ${totals.price}, image: ${totals.image}. Errors: ${totals.errors}.`)
}

// Exit explicitly: the current getters can leave requests or curl children running.
main().then(() => process.exit(0), err => { console.error(err); process.exit(1) })
