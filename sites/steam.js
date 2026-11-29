// Steam's og:title reads "<Game> on Steam"; the store page heading has the plain
// name. Price comes from the page's schema.org microdata via the generic layer.

module.exports = {
  name: 'Steam',
  URLs: [
    /^https?:\/\/store\.steampowered\.com\/app\/\d*\/([A-z0-9-_]*\/)?(\?.*)?$/i
  ],
  testCases: [
    {
      name: 'CODE VEIN',
      price: '$23.99',
      image: 'https://cdn.cloudflare.steamstatic.com/steam/apps/678960/capsule_616x353.jpg?t=1597152578',
      url: 'https://store.steampowered.com/app/678960/CODE_VEIN/'
    },
    {
      name: 'Factorio',
      price: '$30.00',
      image: 'https://cdn.cloudflare.steamstatic.com/steam/apps/427520/capsule_616x353.jpg?t=1597395512',
      url: 'https://store.steampowered.com/app/427520/Factorio/?snr=1_7_15__13'
    }
  ],
  extract ($) {
    return { name: $('#appHubAppName').first().text().trim() || undefined }
  }
}
