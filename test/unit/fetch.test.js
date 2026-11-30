const fs = require('fs')
const assert = require('node:assert/strict')
const { test, before, after } = require('node:test')
const os = require('os')
const path = require('path')

const { fetchPage, defaultMethods, FetchError } = require('../../fetch')
const { parseProxy, browserAvailable, looksRefused } = require('../../fetch/browser')
const { blockReason } = require('../../fetch/detect')
const { fetchWithCurlImpersonate, findCurlImpersonate } = require('../../fetch/impersonate')

const PRODUCT_HTML = `<html><head><meta property="og:title" content="Thing"></head><body>${'x'.repeat(600)}</body></html>`
const CHALLENGE_HTML = `<html><head><title>Access Denied</title></head><body>${'x'.repeat(600)}</body></html>`

// ---- block detection -------------------------------------------------------

test('blockReason flags bad statuses, empty pages and challenge pages', () => {
  assert.equal(blockReason({ status: 403, html: PRODUCT_HTML }), 'HTTP 403')
  assert.equal(blockReason({ status: 503, html: PRODUCT_HTML }), 'HTTP 503')
  assert.equal(blockReason({ status: 200, html: '' }), 'empty page')
  assert.equal(blockReason({ status: 200, html: '<html></html>' }), 'empty page')
  assert.equal(blockReason({ status: 200, html: CHALLENGE_HTML }), 'bot challenge page')
  assert.equal(
    blockReason({ status: 200, html: `<div id="px-captcha"></div>${'x'.repeat(600)}` }),
    'bot challenge page'
  )
})

test('blockReason accepts product pages, even ones that mention captcha', () => {
  assert.equal(blockReason({ status: 200, html: PRODUCT_HTML }), undefined)
  const withRecaptcha = PRODUCT_HTML.replace('<body>', '<body><script src="/cdn-cgi/challenge-platform/x.js"></script>')
  assert.equal(blockReason({ status: 200, html: withRecaptcha }), undefined)
})

// ---- curl-impersonate wrapper, using stub scripts --------------------------

let stubDir
const stub = (name, body) => {
  const file = path.join(stubDir, name)
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return file
}
const isRunning = pid => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

before(() => { stubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpd-stub-')) })
after(() => fs.rmSync(stubDir, { recursive: true, force: true }))

test('fetchWithCurlImpersonate passes the right flags and parses status and final URL', async () => {
  // Echo the args as the page body, then the write-out marker curl would add.
  const binary = stub('echo-args', 'printf "%s\\n" "$@"; printf "\\n__GPD_RESULT__200 https://final.example.com/p"')
  const page = await fetchWithCurlImpersonate('https://example.com/p', {
    binary, proxy: 'http://proxy.local:8080', timeout: 5000, target: 'chrome146'
  })
  assert.equal(page.status, 200)
  assert.equal(page.finalUrl, 'https://final.example.com/p')
  const args = page.html.split('\n').filter(Boolean)
  assert.deepEqual(args.slice(args.indexOf('--impersonate'), args.indexOf('--impersonate') + 2), ['--impersonate', 'chrome146'])
  assert.ok(args.includes('--compressed'))
  assert.deepEqual(args.slice(args.indexOf('--proxy'), args.indexOf('--proxy') + 2), ['--proxy', 'http://proxy.local:8080'])
  assert.deepEqual(args.slice(-2), ['--', 'https://example.com/p'])
  assert.equal(args[args.indexOf('--max-time') + 1], '5')
})

test('fetchWithCurlImpersonate reports a non-zero exit with stderr', async () => {
  const binary = stub('fail', 'echo "curl: (92) HTTP/2 stream 1 was not closed cleanly" >&2; exit 92')
  await assert.rejects(
    fetchWithCurlImpersonate('https://example.com', { binary, timeout: 5000 }),
    /exited with 92: curl: \(92\) HTTP\/2 stream/
  )
})

test('fetchWithCurlImpersonate kills a hung process when time runs out', async () => {
  const pidFile = path.join(stubDir, 'hang.pid')
  // exec replaces the shell, so $$ is the pid of the process we must kill.
  const binary = stub('hang', `echo $$ > "${pidFile}"; exec sleep 30`)
  const started = Date.now()
  await assert.rejects(
    fetchWithCurlImpersonate('https://example.com', { binary, timeout: 300 }),
    /timed out after 300 ms/
  )
  assert.ok(Date.now() - started < 3000)
  const pid = Number(fs.readFileSync(pidFile, 'utf8'))
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.equal(isRunning(pid), false, 'stub process should be killed')
})

test('fetchWithCurlImpersonate kills the process when the caller aborts', async () => {
  const pidFile = path.join(stubDir, 'abort.pid')
  const binary = stub('abortable', `echo $$ > "${pidFile}"; exec sleep 30`)
  const controller = new AbortController()
  const pending = fetchWithCurlImpersonate('https://example.com', { binary, timeout: 10000, signal: controller.signal })
  await new Promise(resolve => setTimeout(resolve, 200))
  controller.abort(new Error('lookup cancelled'))
  await assert.rejects(pending, /lookup cancelled/)
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.equal(isRunning(Number(fs.readFileSync(pidFile, 'utf8'))), false)
})

test('findCurlImpersonate prefers GPD_CURL_IMPERSONATE, then PATH', () => {
  assert.equal(findCurlImpersonate({ GPD_CURL_IMPERSONATE: '/opt/ci/curl-impersonate', PATH: '' }), '/opt/ci/curl-impersonate')
  const onPath = stub('curl-impersonate', 'exit 0')
  assert.equal(findCurlImpersonate({ PATH: `/nonexistent:${stubDir}` }), onPath)
  assert.equal(findCurlImpersonate({ PATH: '/nonexistent' }), undefined)
  assert.equal(findCurlImpersonate({ GPD_CURL_IMPERSONATE: 'off', PATH: stubDir }), undefined)
})

// ---- browser helpers ---------------------------------------------------------

test('parseProxy splits credentials out for Playwright', () => {
  assert.deepEqual(parseProxy('http://user:p%40ss@proxy.local:3128'), {
    server: 'http://proxy.local:3128', username: 'user', password: 'p@ss'
  })
  assert.equal(parseProxy(undefined), undefined)
})

test('looksRefused spots resets and refusals that a warm-up visit may fix', () => {
  assert.equal(looksRefused({ error: new Error('page.goto: net::ERR_HTTP2_PROTOCOL_ERROR at https://x') }), true)
  assert.equal(looksRefused({ error: new Error('page.goto: net::ERR_CONNECTION_RESET') }), true)
  assert.equal(looksRefused({ error: new Error('page.goto: Timeout 12000ms exceeded') }), false)
  assert.equal(looksRefused({ status: 403 }), true)
  assert.equal(looksRefused({ status: 404 }), false)
  assert.equal(looksRefused({ status: 200 }), false)
})

test('GPD_BROWSER=off disables the browser fallback', () => {
  assert.equal(browserAvailable({ GPD_BROWSER: 'off', GPD_CHROMIUM_PATH: '/usr/bin/chromium' }), false)
  assert.equal(browserAvailable({ GPD_CHROMIUM_PATH: '/usr/bin/chromium' }), true)
})

test('defaultMethods never uses plain fetch when a proxy is set', () => {
  const env = { PATH: '/nonexistent', GPD_BROWSER: 'off' }
  assert.deepEqual(defaultMethods({ env }).map(m => m.name), ['fetch'])
  assert.deepEqual(defaultMethods({ proxy: 'http://p:1', env }).map(m => m.name), [])
})

// ---- fetchPage orchestration -----------------------------------------------

const method = (name, impl) => {
  const calls = []
  return { name, calls, fetch: async (url, opts) => { calls.push(opts); return impl(url, opts) } }
}

test('fetchPage returns the first page that is not blocked', async () => {
  const first = method('first', () => ({ status: 200, html: PRODUCT_HTML, finalUrl: 'https://a' }))
  const second = method('second', () => { throw new Error('should not run') })
  const page = await fetchPage('https://a', { timeout: 20000, methods: [first, second] })
  assert.equal(page.method, 'first')
  assert.equal(second.calls.length, 0)
})

test('fetchPage falls back when the first method is blocked or throws', async () => {
  const blocked = method('first', () => ({ status: 403, html: '', finalUrl: 'https://a' }))
  const browser = method('browser', () => ({ status: 200, html: PRODUCT_HTML, finalUrl: 'https://a' }))
  const page = await fetchPage('https://a', { timeout: 20000, methods: [blocked, browser] })
  assert.equal(page.method, 'browser')
  assert.deepEqual(page.attempts, [{ method: 'first', reason: 'HTTP 403' }])

  const throws = method('first', () => { throw new Error('reset') })
  const page2 = await fetchPage('https://a', { timeout: 20000, methods: [throws, browser] })
  assert.equal(page2.method, 'browser')
})

test('fetchPage leaves time for the browser and gives it the rest', async () => {
  const first = method('first', () => ({ status: 403, html: '' }))
  const last = method('browser', () => ({ status: 200, html: PRODUCT_HTML }))
  await fetchPage('https://a', { timeout: 20000, methods: [first, last] })
  assert.equal(first.calls[0].timeout, 8000)
  assert.ok(last.calls[0].timeout > 19000)
  const short = method('first', () => ({ status: 403, html: '' }))
  await fetchPage('https://a', { timeout: 10000, methods: [short, method('browser', () => ({ status: 200, html: PRODUCT_HTML }))] })
  assert.equal(short.calls[0].timeout, 3000)
})

test('fetchPage stops at 404 instead of trying the browser', async () => {
  const gone = method('first', () => ({ status: 404, html: PRODUCT_HTML }))
  const browser = method('browser', () => ({ status: 200, html: PRODUCT_HTML }))
  await assert.rejects(fetchPage('https://a', { timeout: 20000, methods: [gone, browser] }), /not found \(HTTP 404\)/)
  assert.equal(browser.calls.length, 0)
})

test('fetchPage throws a summary when every method fails', async () => {
  const a = method('curl-impersonate', () => ({ status: 403, html: '' }))
  const b = method('browser', () => { throw new Error('Timeout 12000ms exceeded') })
  await assert.rejects(
    fetchPage('https://a', { timeout: 20000, methods: [a, b] }),
    err => err instanceof FetchError &&
      err.message === 'Could not load the product page (curl-impersonate: HTTP 403; browser: Timeout 12000ms exceeded)'
  )
})

test('fetchPage uses accept() and falls back to a partial page', async () => {
  const thin = method('first', () => ({ status: 200, html: PRODUCT_HTML, finalUrl: 'https://a' }))
  const challenge = method('browser', () => ({ status: 200, html: CHALLENGE_HTML }))
  const page = await fetchPage('https://a', { timeout: 20000, methods: [thin, challenge], accept: () => false })
  assert.equal(page.method, 'first')
  assert.equal(challenge.calls.length, 1)
})
