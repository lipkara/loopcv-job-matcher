// HTTP side of GET /titles and GET /cities.

export function createCatalogController({ catalogService }) {
  return {
    async titles(req, res) {
      res.json({ titles: await catalogService.titles() });
    },

    async cities(req, res) {
      res.json({ cities: await catalogService.cities() });
    },
  };
}
