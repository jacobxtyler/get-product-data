// Template for a site module. Add one only when the generic layers (JSON-LD and
// meta tags) miss a field for that site: check first with `node cli.js <url>`.
// Files starting with "_" are not loaded.
//
// A module can provide either or both of:
//   extract($, url)  reads fields from the fetched page; runs before the generic
//                    layers, which fill whatever it leaves undefined
//   fetchData(url, { proxy, timeout, signal })
//                    gets fields from the site's own API; runs before the page is
//                    fetched, and the page is only fetched if fields are missing

module.exports = {
  name: 'Example',
  URLs: [
    /^https?:\/\/(www\.)?store\.tld\/.*$/i
  ],
  testCases: [
    {
      name: '',
      price: '',
      image: '',
      url: ''
    }
  ],
  extract ($, url) {
    return {
      name: $('h1.product-title').first().text().trim() || undefined,
      price: $('.product-price').first().text().trim() || undefined,
      image: $('img.product-image').first().attr('src')
    }
  }
}
