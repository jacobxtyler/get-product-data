// LEGO product pages are bot-protected, but LEGO's own GraphQL API answers
// plain requests. Used when the page fetch fails or misses fields.

const PRODUCT_QUERY = `
  query LegoProduct($slug: String!) {
    product(slug: $slug) {
      ... on SingleVariantProduct {
        name
        primaryImage
        variant {
          price {
            formattedAmount
          }
        }
      }
    }
  }
`

module.exports = {
  name: 'LEGO',
  URLs: [
    /^https?:\/\/(www\.)?lego\.com\/[a-z]{2}-[a-z]{2}\/product\/.+/i
  ],
  testCases: [
    {
      name: 'Eiffel tower',
      price: '$629.99',
      image: 'https://www.lego.com/cdn/cs/set/assets/blt0e2b04c977a2dc2a/10307.png',
      url: 'https://www.lego.com/en-us/product/eiffel-tower-10307'
    },
    {
      name: 'Millennium Falcon™',
      price: '$849.99',
      image: 'https://www.lego.com/cdn/cs/set/assets/blt3349f56c6f192e18/75192_Prod.png',
      url: 'https://www.lego.com/en-us/product/millennium-falcon-75192'
    },
    {
      name: 'Red Five X-wing Starfighter™',
      price: '$199.99',
      image: 'https://www.lego.com/cdn/cs/set/assets/bltf35138c827a94df0/10240.jpg',
      url: 'https://www.lego.com/en-us/product/red-five-x-wing-starfighter-10240'
    },
    {
      name: 'Le croiseur d’assaut de classe Venator',
      price: '79,99 €',
      image: 'https://www.lego.com/cdn/cs/set/assets/bltc42756bf25d0dfb6/75441_Prod_en-gb.png',
      url: 'https://www.lego.com/fr-fr/product/venator-class-attack-cruiser-75441'
    },
    {
      name: 'Eiffelturm',
      price: '629,99 €',
      image: 'https://www.lego.com/cdn/cs/set/assets/blt0e2b04c977a2dc2a/10307.png',
      url: 'https://www.lego.com/de-de/product/eiffel-tower-10307'
    }
  ],
  /**
   * @param {string} url
   * @param {{ proxy?: string, timeout: number, signal?: AbortSignal }} options
   */
  async fetchData (url, { proxy, timeout, signal }) {
    // Node's fetch can't use a per-call proxy; don't bypass a configured one.
    if (proxy) throw new Error('LEGO API lookup skipped: a proxy is configured')

    const parsed = new URL(url)
    const pathParts = parsed.pathname.split('/').filter(Boolean)
    const slug = pathParts[pathParts.length - 1]
    // "en-us" -> "en-US"
    const locale = (pathParts[0] || 'en-us')
      .replace(/^([a-z]{2})-([a-z]{2})$/i, (_, lang, country) => `${lang.toLowerCase()}-${country.toUpperCase()}`)

    const signals = [AbortSignal.timeout(timeout)]
    if (signal) signals.push(signal)
    const res = await fetch('https://www.lego.com/api/graphql/LegoProduct', {
      method: 'POST',
      signal: AbortSignal.any(signals),
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36',
        Accept: 'application/json',
        'x-locale': locale
      },
      body: JSON.stringify({ query: PRODUCT_QUERY, variables: { slug }, extensions: { locale } })
    })
    if (!res.ok) throw new Error(`LEGO API returned HTTP ${res.status}`)

    const product = (await res.json())?.data?.product
    const rawPrice = product?.variant?.price?.formattedAmount
    return {
      name: product?.name || undefined,
      // European prices use non-breaking spaces.
      price: rawPrice ? rawPrice.replace(/\u00a0/g, ' ') : undefined,
      image: product?.primaryImage || undefined
    }
  }
}
