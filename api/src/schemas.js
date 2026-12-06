// Every rule about the shape of a request, in one place. Rules that need the database (does this title or
// city exist?) live in the services.
import { z } from "zod";
import { HttpError } from "./errors.js";

const SENIORITY_LEVELS = ["intern", "junior", "mid", "senior", "staff", "lead", "principal"];

/** The :id in /users/:id/... : 1-64 letters, digits, underscores or dashes. */
export const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** POST /users/:id/preferences body. Cleans as it checks: trims, lowercases, removes duplicate entries. */
export const preferencesBody = z
  .strictObject({
    titles: z
      .array(z.string().trim().toLowerCase().min(1))
      .min(1)
      .max(10)
      .transform((titles) => [...new Set(titles)]),
    seniority: z
      .array(z.enum(SENIORITY_LEVELS))
      .min(1)
      .transform((levels) => [...new Set(levels)])
      .optional(),
    locations: z
      .array(
        z.strictObject({
          city: z.string().trim().min(1),
          country: z.string().trim().length(2).toUpperCase(),
        }),
      )
      .min(1)
      .max(10)
      .optional(),
    // The user's own point (e.g. home) and how far from it a job may be.
    near: z
      .strictObject({
        lat: z.number().min(-90).max(90),
        lon: z.number().min(-180).max(180),
        radius_km: z.number().positive(),
      })
      .optional(),
    remote: z.boolean().default(false),
  })
  .refine((prefs) => prefs.locations || prefs.near || prefs.remote, {
    message: "give locations, a near point, or set remote to true",
    path: ["locations"],
  });

/**
 * GET /users/:id/matches query string.
 * A repeated parameter (?page=1&page=2) arrives as an array, which z.coerce.number() turns into NaN: a 400.
 */
export const matchesQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/** Returns `input` checked and cleaned by `schema`, or throws HttpError(400, message) listing the problems. */
export function parse(schema, input, message) {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
    throw new HttpError(400, message, { issues });
  }
  return result.data;
}
