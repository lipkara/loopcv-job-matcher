import { Router } from "express";

export function createCatalogRouter(catalogController) {
  const router = Router();
  router.get("/titles", catalogController.titles);
  router.get("/cities", catalogController.cities);
  return router;
}
