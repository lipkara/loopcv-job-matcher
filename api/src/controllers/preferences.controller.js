// HTTP side of POST /users/:id/preferences: check the body, call the service, return what was saved.
import { parse, preferencesBody } from "../schemas.js";

export function createPreferencesController({ preferencesService }) {
  return {
    async save(req, res) {
      const input = parse(preferencesBody, req.body, "invalid preferences");
      res.json(await preferencesService.save(req.params.id, input));
    },
  };
}
