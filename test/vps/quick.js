// Short retest for Best Buy and missing prices, in ONE process so the browser's
// per-site cookies carry over between lookups. Debug logging is on.
//
//   node test/vps/quick.js
process.env.GPD_DEBUG = '1'

const fs = require('fs')
const path = require('path')

const getProductData = require('../..')
const cases = require('../live/cases')

const PAUSE_MS = 5000
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const bestBuy = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'urls.txt'), 'utf8')
  .split('\n')
  .map(line => line.replace(/\s+#.*$/, '').trim())
  .filter(line => line && !line.startsWith('#') && /bestbuy\.com/i.test(line))

const lookups = [
  ...bestBuy.map(url => ({ label: 'Best Buy', url })),
  // Repeat the first one: it should reuse cookies and skip the warm-up.
  ...bestBuy.slice(0, 1).map(url => ({ label: 'Best Buy again (cookies reused?)', url })),
  ...['Target', 'Macy\'s'].map(site => cases.find(c => c.site === site)).filter(Boolean)
    .map(c => ({ label: `${c.site} (price filled by JavaScript?)`, url: c.url }))
]

async function main () {
  for (const [i, { label, url }] of lookups.entries()) {
    if (i) await sleep(PAUSE_MS)
    console.log(`\n=== ${i + 1}/${lookups.length} ${label}\n${url}`)
    const started = Date.now()
    try {
      console.log(JSON.stringify(await getProductData(url), null, 2))
    } catch (err) {
      console.log(`Error: ${err.message.split('\n')[0]}`)
    }
    console.log(`took ${Date.now() - started} ms`)
  }
  await getProductData.closeBrowser()
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1) })
