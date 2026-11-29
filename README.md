# get-product-data
![NPM Stats](https://nodei.co/npm/get-product-name.png?downloads=true&downloadRank=true&stars=true)

```js
const getProductData = require('get-product-name');

const url = 'http://a.co/d/0oMSrUW ';

async function main() {
  const productData = await getProductData(url);
  console.log(productData);
  // {
  //   name: 'Fire TV Stick with Alexa Voice Remote, streaming media player - Previous Generation',
  //   price: 'Currently unavailable.',
  //   image: 'https://images-na.ssl-images-amazon.com/images/I/61T9QpYb6ZL._AC_SX679_.jpg'
  // }
}

main();
```

# Supported Sites
Any store whose product pages include standard product data (schema.org JSON-LD,
microdata, or OpenGraph tags) works without site-specific code. Bot-protected
stores are fetched with a browser-like client, falling back to headless Chromium.

Site modules in `sites/` cover the few stores that need more:
* Amazon (reads the page directly; it has no structured data)
* LEGO (uses LEGO's product API)
* Steam (plain game name instead of "<Game> on Steam")

Setup and configuration are documented in `NOTES.md` until the rework is finished.

# Contributors
Thanks to @NicolaiVdS for adding support for Banggood and bol.com!