// Every SQL query on the applications table.

export function createApplicationsRepository(db) {
  return {
    /**
     * Marks these jobs as queued for the user and returns the ids that should go on the queue now: new
     * ones, and ones whose earlier application failed. Queued and applied ones are left alone and not
     * returned, so calling it twice queues nothing twice (two calls at once can't both insert a row).
     */
    async queue(userId, jobIds) {
      const { rows } = await db.query(
        `INSERT INTO applications (user_id, job_id, status)
         SELECT $1, job_id, 'queued' FROM unnest($2::uuid[]) AS ids(job_id)
         ON CONFLICT (user_id, job_id) DO UPDATE
           SET status = 'queued', attempts = 0, error = NULL, updated_at = now()
           WHERE applications.status = 'failed'
         RETURNING job_id`,
        [userId, jobIds],
      );
      return rows.map((row) => row.job_id);
    },

    /** Records the outcome of an attempt. */
    async update(userId, jobId, { status, attempts, error }) {
      await db.query(
        `UPDATE applications SET status = $3, attempts = $4, error = $5, updated_at = now()
         WHERE user_id = $1 AND job_id = $2`,
        [userId, jobId, status, attempts, error],
      );
    },

    /** Marks these applications failed, e.g. when the queue refused them. The next run queues them again. */
    async failMany(userId, jobIds, error) {
      await db.query(
        `UPDATE applications SET status = 'failed', error = $3, updated_at = now()
         WHERE user_id = $1 AND job_id = ANY($2::uuid[])`,
        [userId, jobIds, error],
      );
    },

    /** The user's applications, newest change first, with each job's title, and how many are in each status. */
    async listForUser(userId) {
      const { rows } = await db.query(
        `SELECT a.job_id, j.title, j.company, j.city, j.country, a.status, a.attempts, a.error,
                a.updated_at::text AS updated_at
         FROM applications a JOIN jobs j ON j.id = a.job_id
         WHERE a.user_id = $1
         ORDER BY a.updated_at DESC, a.job_id`,
        [userId],
      );
      const counts = { queued: 0, applied: 0, failed: 0 };
      for (const row of rows) counts[row.status] += 1;
      return { counts, applications: rows };
    },
  };
}
