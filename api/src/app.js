import express from "express";
import { createApplyRunsController } from "./controllers/apply-runs.controller.js";
import { createCatalogController } from "./controllers/catalog.controller.js";
import { createMatchesController } from "./controllers/matches.controller.js";
import { createPreferencesController } from "./controllers/preferences.controller.js";
import { createErrorHandler } from "./errors.js";
import { createLogger } from "./logger.js";
import { createApplicationsRepository } from "./repositories/applications.repository.js";
import { createJobsRepository } from "./repositories/jobs.repository.js";
import { createPreferencesRepository } from "./repositories/preferences.repository.js";
import { createCatalogRouter } from "./routes/catalog.routes.js";
import { createUsersRouter } from "./routes/users.routes.js";
import { createApplyRunsService } from "./services/apply-runs.service.js";
import { createCatalogService } from "./services/catalog.service.js";
import { createMatchingService } from "./services/matching.service.js";
import { createPreferencesService } from "./services/preferences.service.js";

/**
 * Builds the API around `db`: anything with query(text, values).
 * In production that's a pg Pool; tests pass a client inside a rolled-back transaction.
 *
 * Each request goes route → controller (HTTP) → service (rules) → repository (SQL).
 * This function is the one place where the layers are created and connected.
 * `logger` defaults to one that follows LOG_LEVEL; tests pass their own to read the lines.
 * `applyQueue` is the BullMQ apply queue (src/queue/apply-queue.js); tests pass a fake.
 */
export function createApp({ db, logger = createLogger(), applyQueue }) {
  const jobsRepository = createJobsRepository(db);
  const preferencesRepository = createPreferencesRepository(db);
  const applicationsRepository = createApplicationsRepository(db);

  const catalogService = createCatalogService({ jobsRepository, logger });
  const preferencesService = createPreferencesService({ jobsRepository, preferencesRepository, logger });
  const matchingService = createMatchingService({ jobsRepository, preferencesRepository, logger });
  const applyRunsService = createApplyRunsService({
    preferencesRepository, jobsRepository, applicationsRepository, applyQueue, logger,
  });

  const app = express();
  app.use(express.json());
  app.use(createCatalogRouter(createCatalogController({ catalogService })));
  app.use("/users", createUsersRouter({
    preferencesController: createPreferencesController({ preferencesService }),
    matchesController: createMatchesController({ matchingService }),
    applyRunsController: createApplyRunsController({ applyRunsService }),
  }));
  app.use(createErrorHandler(logger));
  return app;
}
