// Every SQL query on the preferences and preference_locations tables.
import { transaction } from "../db.js";

export function createPreferencesRepository(db) {
  return {
    /**
     * Inserts or replaces the user's preferences and their cities, in one transaction: if any step fails,
     * the earlier preferences stay as they were. Returns them as stored, and whether the user is new.
     * (xmax = 0) is Postgres's way to tell an inserted row from one ON CONFLICT updated: an update sets xmax.
     */
    async save({ user_id, titles, seniority, locations, near, remote }) {
      return transaction(db, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO preferences (user_id, titles, seniority, lat, lon, radius_km, remote)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (user_id) DO UPDATE SET
             titles = EXCLUDED.titles, seniority = EXCLUDED.seniority, lat = EXCLUDED.lat, lon = EXCLUDED.lon,
             radius_km = EXCLUDED.radius_km, remote = EXCLUDED.remote, updated_at = now()
           RETURNING (xmax = 0) AS created`,
          [user_id, titles, seniority, near?.lat ?? null, near?.lon ?? null, near?.radius_km ?? null, remote],
        );
        // Replace the cities: remove the old ones, insert the new ones (unnest pairs up the two arrays).
        await client.query("DELETE FROM preference_locations WHERE user_id = $1", [user_id]);
        await client.query(
          `INSERT INTO preference_locations (user_id, city, country)
           SELECT $1, city, country FROM unnest($2::text[], $3::text[]) AS l(city, country)`,
          [user_id, locations.map((l) => l.city), locations.map((l) => l.country)],
        );
        return { preferences: await read(client, user_id), created: rows[0].created };
      });
    },

    /** The user's preferences, or null if they have none. */
    async findByUserId(userId) {
      return read(db, userId);
    },
  };
}

/** One user's preferences with their cities (ordered by country, then city), read in one statement. */
async function read(db, userId) {
  const { rows } = await db.query(
    `SELECT p.*,
            COALESCE((SELECT json_agg(json_build_object('city', l.city, 'country', l.country) ORDER BY l.country, l.city)
                      FROM preference_locations l WHERE l.user_id = p.user_id), '[]') AS locations
     FROM preferences p
     WHERE p.user_id = $1`,
    [userId],
  );
  return rows[0] ? toPreferences(rows[0]) : null;
}

/** A preferences row, in the shape the rest of the API uses. */
function toPreferences(row) {
  return {
    user_id: row.user_id,
    titles: row.titles,
    seniority: row.seniority,
    locations: row.locations,
    near: row.lat === null ? null : { lat: row.lat, lon: row.lon, radius_km: row.radius_km },
    remote: row.remote,
  };
}
