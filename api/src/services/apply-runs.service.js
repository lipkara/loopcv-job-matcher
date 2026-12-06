// An apply run: every job matching the user's saved preferences goes on the apply queue, once.
// The applications table is written first and is the record; the queue only holds what is still to do.
import { HttpError } from "../errors.js";

export function createApplyRunsService({ preferencesRepository, jobsRepository, applicationsRepository, applyQueue, logger }) {
  async function preferencesOf(userId) {
    const prefs = await preferencesRepository.findByUserId(userId);
    if (!prefs) throw new HttpError(404, "no preferences saved for this user");
    return prefs;
  }

  return {
    /**
     * Queues the matches the user hasn't applied to yet. `skipped` are the ones already queued or applied.
     * Throws HttpError(404) without preferences, and HttpError(503) if the queue can't take them.
     */
    async start(userId) {
      const matchIds = await jobsRepository.findMatchIds(await preferencesOf(userId));
      const queuedIds = new Set(await applicationsRepository.queue(userId, matchIds));
      // In match order, newest job first, so the user's newest matches are applied to first.
      const toQueue = matchIds.filter((id) => queuedIds.has(id));

      if (toQueue.length > 0) {
        try {
          await applyQueue.enqueue(userId, toQueue);
        } catch (err) {
          // The rows say queued but no job will ever run them: mark them failed, so the next run queues them.
          logger.error(`Could not queue ${toQueue.length} applications for user ${userId}: ${err.message}`, err);
          await applicationsRepository.failMany(userId, toQueue, "could not be queued");
          throw new HttpError(503, "apply queue unavailable");
        }
      }

      const skipped = matchIds.length - toQueue.length;
      logger.info(`Apply run for user ${userId}: ${toQueue.length} queued, ${skipped} skipped (already queued or applied)`);
      return { queued: toQueue.length, skipped };
    },

    /** The user's applications and how many are in each status. Throws HttpError(404) without preferences. */
    async list(userId) {
      await preferencesOf(userId);
      return applicationsRepository.listForUser(userId);
    },
  };
}
