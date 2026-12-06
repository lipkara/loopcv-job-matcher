// Turns a user's saved preferences into one page of matching jobs.
import { HttpError } from "../errors.js";

export function createMatchingService({ jobsRepository, preferencesRepository, logger }) {
  return {
    /** One page of jobs matching the user's saved preferences. Throws HttpError(404) if they have none. */
    async matchesFor(userId, { page, limit }) {
      const prefs = await preferencesRepository.findByUserId(userId);
      if (!prefs) throw new HttpError(404, "no preferences saved for this user");

      const { total, jobs } = await jobsRepository.findMatches(prefs, { page, limit });
      const totalPages = Math.ceil(total / limit);
      logger.info(`Matches for user ${userId}: ${total} in total, page ${page} of ${totalPages} (${jobs.length} returned)`);
      return { page, limit, total, total_pages: totalPages, jobs };
    },
  };
}
