const fs = require('fs')
const path = require('path')

/**
 * Loads every site module in sites/, skipping files that start with "_".
 */
module.exports.sitesArray = () => {
  const dir = path.join(__dirname, 'sites')
  return fs.readdirSync(dir)
    .filter(filename => filename.endsWith('.js') && !filename.startsWith('_'))
    .sort()
    .map(filename => require(path.join(dir, filename)))
}
