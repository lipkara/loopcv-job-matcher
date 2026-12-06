// Every SQL query on the jobs table that Part 1 fills. Readers only ever see active jobs (removed_at IS NULL).

const EARTH_RADIUS_KM = 6371;

export function createJobsRepository(db) {
  return {
    async listTitles() {
      const { rows } = await db.query(
        `SELECT DISTINCT normalized_title FROM jobs
         WHERE removed_at IS NULL
         ORDER BY normalized_title`,
      );
      return rows.map((row) => row.normalized_title);
    },

    /** The cities of active jobs, as { city, country } pairs, sorted by country then city. */
    async listCities() {
      const { rows } = await db.query(
        `SELECT DISTINCT city, country FROM jobs
         WHERE removed_at IS NULL AND city IS NOT NULL
         ORDER BY country, city`,
      );
      return rows;
    },

    /**
     * One page of active jobs matching saved preferences, newest first, plus the total count.
     * Values only ever reach the database as query parameters.
     */
    async findMatches(prefs, { page, limit }) {
      const { whereSql, distance, params, param } = matchFilter(prefs);
      const countParams = [...params];

      const { rows } = await db.query(
        `SELECT id, title, normalized_title, seniority, company, city, country, is_remote,
                posted_at::text AS posted_at, url, salary,
                round((${distance})::numeric, 1)::double precision AS distance_km
         FROM jobs
         WHERE ${whereSql}
         ORDER BY posted_at DESC, id
         LIMIT ${param(limit)} OFFSET ${param((page - 1) * limit)}`,
        params,
      );
      const count = await db.query(`SELECT count(*)::int AS total FROM jobs WHERE ${whereSql}`, countParams);
      return { total: count.rows[0].total, jobs: rows };
    },

    /** The ids of every active job matching saved preferences, newest first (for an apply run). */
    async findMatchIds(prefs) {
      const { whereSql, params } = matchFilter(prefs);
      const { rows } = await db.query(`SELECT id FROM jobs WHERE ${whereSql} ORDER BY posted_at DESC, id`, params);
      return rows.map((row) => row.id);
    },
  };
}

/**
 * The WHERE clause that matches saved preferences, the SQL for each job's distance from the `near` point,
 * and the query parameters so far. `param(value)` adds one more parameter and returns its placeholder.
 */
function matchFilter(prefs) {
  const params = [];
  const param = (value) => {
    params.push(value);
    return `$${params.length}`;
  };

  // Saved titles and cities are spelled exactly as in jobs (they were checked against it on save), so
  // plain `=` comparisons work and let Postgres use the indexes on normalized_title and city.
  const where = ["removed_at IS NULL", `normalized_title = ANY(${param(prefs.titles)})`];

  if (prefs.seniority) where.push(`(seniority IS NULL OR seniority = ANY(${param(prefs.seniority)}))`);

  // Where the job is: in one of the saved cities, within radius_km of the user's own point, or remote.
  // Saved preferences guarantee at least one of the three.
  const places = [];
  let distance = "NULL::double precision";
  const { locations, near } = prefs;
  if (locations.length > 0) {
    const pairs = locations.map((l) => `(${param(l.city)}, ${param(l.country)})`);
    places.push(`(city, country) IN (${pairs.join(", ")})`);
  }
  if (near) {
    const lat = param(near.lat);
    const lon = param(near.lon);
    // Haversine; least(1, ...) guards asin against rounding just above 1.
    distance = `(2 * ${EARTH_RADIUS_KM} * asin(least(1, sqrt(
      power(sin(radians(lat - ${lat}) / 2), 2) +
      cos(radians(${lat})) * cos(radians(lat)) * power(sin(radians(lon - ${lon}) / 2), 2)
    ))))::double precision`;
    places.push(`${distance} <= ${param(near.radius_km)}`);
  }
  if (prefs.remote) places.push("is_remote");
  where.push(`(${places.join(" OR ")})`);

  return { whereSql: where.join(" AND "), distance, params, param };
}
