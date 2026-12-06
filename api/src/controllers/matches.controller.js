// HTTP side of GET /users/:id/matches: check the query string, call the service.
import { matchesQuery, parse } from "../schemas.js";

export function createMatchesController({ matchingService }) {
  return {
    async list(req, res) {
      const { page, limit } = parse(matchesQuery, req.query, "invalid query");
      res.json(await matchingService.matchesFor(req.params.id, { page, limit }));
    },
  };
}
