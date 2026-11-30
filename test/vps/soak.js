// Runs many lookups in ONE long-lived process, as the app does, and checks for
// leftover curl-impersonate / Chromium processes and memory growth.
//
//   node test/vps/soak.js [--count 50] [--pause 5000] [--idle-wait 70000]
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const getProductData = require('../..')
const cases = require('../live/cases')

const args = process.argv.slice(2)
const option = (name, fallback) => args.includes(name) ? Number(args[args.indexOf(name) + 1]) : fallback
const COUNT = option('--count', 50)
const PAUSE_MS = option('--pause', 5000)
const IDLE_WAIT_MS = option('--idle-wait', 70000)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// The first Best Buy URL from urls.txt, then one URL per site from a spread of
// stores, so no single site gets hammered.
const bestBuy = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'urls.txt'), 'utf8')
  .split('\n')
  .map(line => line.replace(/\s+#.*$/, '').trim())
  .find(line => /bestbuy\.com/i.test(line) && !line.startsWith('#'))
const WANTED = ['Zappos', 'Macy\'s', 'IKEA', 'Target', 'Apple', 'Etsy', 'Home Depot']
const urls = [
  ...(bestBuy ? [bestBuy] : []),
  'https://www.amazon.com/dp/B0722KTW4T',
  'https://store.steampowered.com/app/620/Portal_2/',
  ...WANTED.map(site => cases.find(c => c.site === site)).filter(Boolean).map(c => c.url)
]

function childCounts () {
  let out = ''
  try {
    out = execFileSync('ps', ['-o', 'comm'], { encoding: 'utf8' })
  } catch {
    return { curl: -1, chrome: -1 }
  }
  const names = out.split('\n').slice(1).map(s => s.trim())
  return {
    curl: names.filter(n => n.startsWith('curl-imperson')).length,
    chrome: names.filter(n => /chrom/i.test(n)).length
  }
}

const rssMb = () => Math.round(process.memoryUsage().rss / 1024 / 1024)

async function main () {
  console.log(`Soak: ${COUNT} lookups over ${urls.length} URLs, ${PAUSE_MS} ms apart, one process.`)
  console.log('| # | Host | Result | name | price | image | ms | curl procs | chrome procs | node RSS MB |')
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  let ok = 0
  let maxCurl = 0
  for (let i = 0; i < COUNT; i++) {
    if (i) await sleep(PAUSE_MS)
    const url = urls[i % urls.length]
    const started = Date.now()
    let result = 'ok'
    let data = {}
    try {
      data = await getProductData(url)
      ok++
    } catch (err) {
      result = `error: ${err.message.slice(0, 50).replace(/\|/g, '/')}`
    }
    const ms = Date.now() - started
    const counts = childCounts()
    maxCurl = Math.max(maxCurl, counts.curl)
    const yes = v => (v ? 'yes' : 'NO')
    console.log(`| ${i + 1} | ${new URL(url).hostname} | ${result} | ${yes(data.name)} | ${yes(data.price)} | ${yes(data.image)} | ${ms} | ${counts.curl} | ${counts.chrome} | ${rssMb()} |`)
  }
  console.log(`\nLookups OK: ${ok}/${COUNT}. Max curl-impersonate processes seen after a lookup: ${maxCurl} (expect 0).`)
  console.log(`Waiting ${IDLE_WAIT_MS} ms for the idle browser to close...`)
  await sleep(IDLE_WAIT_MS)
  const after = childCounts()
  console.log(`After idle wait: curl-impersonate processes ${after.curl} (expect 0), Chromium processes ${after.chrome} (expect 0). Node RSS ${rssMb()} MB.`)
  const leaked = after.curl > 0 || after.chrome > 0 || maxCurl > 0
  console.log(leaked ? 'SOAK RESULT: FAIL (leftover processes)' : 'SOAK RESULT: PASS (no leftover processes)')
  await getProductData.closeBrowser()
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1) })
