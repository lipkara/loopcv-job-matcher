// HTTP side of POST /users/:id/apply-runs and GET /users/:id/applications.

export function createApplyRunsController({ applyRunsService }) {
  return {
    /** 202 Accepted: the applications are queued, the worker applies to them later. */
    async start(req, res) {
      res.status(202).json(await applyRunsService.start(req.params.id));
    },

    async list(req, res) {
      res.json(await applyRunsService.list(req.params.id));
    },
  };
}
