// The rules for saving preferences that need the database: titles and cities must exist in the jobs table.
import { HttpError } from "../errors.js";

export function createPreferencesService({ jobsRepository, preferencesRepository, logger }) {
  return {
    /**
     * Saves `input` (already checked by preferencesBody) as the user's preferences, replacing earlier ones.
     * Throws HttpError(400) for unknown titles or cities, listing the valid ones: only values the jobs
     * table has can ever match.
     */
    async save(userId, { titles, seniority, locations, near, remote }) {
      const validTitles = await jobsRepository.listTitles();
      const unknown = titles.filter((title) => !validTitles.includes(title));
      if (unknown.length > 0) throw new HttpError(400, "unknown titles", { unknown, valid_titles: validTitles });

      let cities = [];
      if (locations) {
        // Each city as stored in jobs, matched on country and case-insensitive name.
        const validCities = await jobsRepository.listCities();
        const stored = (location) => validCities.find((valid) =>
          valid.country === location.country && valid.city.toLowerCase() === location.city.toLowerCase());
        const unknown = locations.filter((location) => !stored(location));
        if (unknown.length > 0) throw new HttpError(400, "unknown cities", { unknown, valid_cities: validCities });
        cities = [...new Set(locations.map(stored))]; // "athens" and "Athens" find the same city: keep it once
      }

      const { preferences, created } = await preferencesRepository.save({
        user_id: userId,
        titles,
        seniority: seniority ?? null,
        locations: cities,
        near: near ?? null,
        remote,
      });
      logger.info(`${created ? "New preferences saved" : "Preferences updated"} for user ${userId} (${describe(preferences)})`);
      return preferences;
    },
  };
}

/** "titles: backend engineer | seniority: any | locations: Athens, GR; Thessaloniki, GR | near: none | remote: yes" */
function describe({ titles, seniority, locations, near, remote }) {
  return [
    `titles: ${titles.join(", ")}`,
    `seniority: ${seniority ? seniority.join(", ") : "any"}`,
    `locations: ${locations.length > 0 ? locations.map((l) => `${l.city}, ${l.country}`).join("; ") : "none"}`,
    `near: ${near ? `within ${near.radius_km} km of ${near.lat}, ${near.lon}` : "none"}`,
    `remote: ${remote ? "yes" : "no"}`,
  ].join(" | ");
}
