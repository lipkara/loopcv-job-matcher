// What a user can choose from: the titles and cities of active jobs.

export function createCatalogService({ jobsRepository, logger }) {
  return {
    async titles() {
      const titles = await jobsRepository.listTitles();
      logger.info(`Titles listed: ${titles.length}`);
      return titles;
    },

    async cities() {
      const cities = await jobsRepository.listCities();
      logger.info(`Cities listed: ${cities.length}`);
      return cities;
    },
  };
}
