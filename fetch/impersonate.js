// Fetches a page with curl-impersonate, which sends a real Chrome TLS and
// HTTP/2 fingerprint. Plain curl and Node's fetch are rejected by sites such as
// Best Buy at the HTTP/2 layer.
const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')

const DEFAULT_TARGET = 'chrome146'
const MAX_BYTES = 8 * 1024 * 1024
const MARKER = '\n__GPD_RESULT__'

/** Path to the curl-impersonate binary: GPD_CURL_IMPERSONATE (or "off"), else PATH. */
function findCurlImpersonate (env = process.env) {
  if (/^(off|false|0|no)$/i.test(env.GPD_CURL_IMPERSONATE || '')) return undefined
  if (env.GPD_CURL_IMPERSONATE) return env.GPD_CURL_IMPERSONATE
  for (const dir of (env.PATH || '').split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, 'curl-impersonate')
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      return candidate
    } catch {}
  }
  return undefined
}

/**
 * @param {string} url
 * @param {{ binary: string, target?: string, proxy?: string, timeout: number, signal?: AbortSignal }} options
 * @returns {Promise<{ status: number, html: string, finalUrl: string }>}
 */
function fetchWithCurlImpersonate (url, options) {
  const { binary, proxy, timeout, signal } = options
  const target = options.target || process.env.GPD_IMPERSONATE || DEFAULT_TARGET
  const args = [
    '--impersonate', target,
    '--compressed',
    '--location', '--max-redirs', '5',
    '--max-time', String(Math.max(1, Math.floor(timeout / 1000))),
    '--silent', '--show-error',
    '--write-out', `${MARKER}%{http_code} %{url_effective}`
  ]
  if (proxy) args.push('--proxy', proxy)
  args.push('--', url)

  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(signal.reason || new Error('Aborted'))
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks = []
    let size = 0
    let stderr = ''
    let settled = false

    const finish = (err, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      if (err) reject(err)
      else resolve(value)
    }
    const onAbort = () => finish(signal.reason || new Error('Aborted'))
    // curl's --max-time is the first line of defense; this kill is the backstop.
    const timer = setTimeout(() => finish(new Error(`curl-impersonate timed out after ${timeout} ms`)), timeout + 500)
    if (signal) signal.addEventListener('abort', onAbort, { once: true })

    child.stdout.on('data', chunk => {
      size += chunk.length
      if (size > MAX_BYTES) return finish(new Error('Page larger than 8 MB'))
      chunks.push(chunk)
    })
    child.stderr.on('data', chunk => { stderr += chunk.toString().slice(0, 2000) })
    child.on('error', err => finish(err))
    child.on('close', code => {
      if (code !== 0) {
        return finish(new Error(`curl-impersonate exited with ${code}: ${stderr.trim() || 'no output'}`))
      }
      const out = Buffer.concat(chunks).toString('utf8')
      const at = out.lastIndexOf(MARKER)
      if (at < 0) return finish(new Error('curl-impersonate output had no status line'))
      const [statusText, ...rest] = out.slice(at + MARKER.length).trim().split(' ')
      finish(null, { status: Number(statusText), html: out.slice(0, at), finalUrl: rest.join(' ') || url })
    })
  })
}

module.exports = { fetchWithCurlImpersonate, findCurlImpersonate, DEFAULT_TARGET }
