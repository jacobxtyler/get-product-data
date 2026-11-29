#!/usr/bin/env node
// Dry run for one URL: prints the normalized URL, each fetch attempt, and each
// field with the layer that produced it. Writes nothing.
//
//   node cli.js <url> [--proxy <url>] [--timeout <ms>]
process.env.GPD_DEBUG = '1'

const getProductData = require('.')

async function main () {
  const args = process.argv.slice(2)
  const option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
  const url = args.find((arg, i) => !arg.startsWith('--') && !['--proxy', '--timeout'].includes(args[i - 1]))
  if (!url) {
    console.error('Usage: node cli.js <url> [--proxy <url>] [--timeout <ms>]')
    process.exitCode = 2
    return
  }
  const started = Date.now()
  try {
    const data = await getProductData(url, option('--proxy'), Number(option('--timeout')) || undefined)
    console.log(JSON.stringify(data, null, 2))
  } catch (err) {
    console.error(`Error: ${err.message}`)
    process.exitCode = 1
  } finally {
    console.error(`[get-product-data] took ${Date.now() - started} ms`)
    await getProductData.closeBrowser()
  }
}

main()
