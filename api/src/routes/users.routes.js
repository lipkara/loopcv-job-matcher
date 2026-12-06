import { Router } from "express";
import { HttpError } from "../errors.js";
import { USER_ID } from "../schemas.js";

/** Mounted at /users. */
export function createUsersRouter({ preferencesController, matchesController, applyRunsController }) {
  const router = Router();

  // Runs before every route below that has :id, so the user id is checked in one place.
  router.param("id", (req, res, next, id) => {
    next(USER_ID.test(id) ? undefined : new HttpError(400, "invalid user id"));
  });

  router.post("/:id/preferences", preferencesController.save);
  router.get("/:id/matches", matchesController.list);
  router.post("/:id/apply-runs", applyRunsController.start);
  router.get("/:id/applications", applyRunsController.list);
  return router;
}
