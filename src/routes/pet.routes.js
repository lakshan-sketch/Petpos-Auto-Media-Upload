import { Router } from "express";
import { createLogger } from "../utils/logger.js";

const logger = createLogger("PetRoutes");

export function createPetRouter({ petIntakeJob, petposService, cognitoService, dbService }) {
  const router = Router();

  router.get("/connectivity", async (_req, res) => {
    const report = { timestamp: new Date().toISOString(), steps: {} };

    logger.info("GET /api/pet/connectivity — running diagnostics...");

    // Step 1: Cognito authentication
    try {
      report.steps.cognito = await cognitoService.diagnose();
    } catch (err) {
      report.steps.cognito = { authenticated: false, error: err.message };
    }

    // Step 2: Petpos API connectivity
    try {
      report.steps.petpos = await petposService.checkConnectivity();
    } catch (err) {
      report.steps.petpos = {
        reachable: false,
        authenticated: false,
        error: err.message,
      };
    }

    // Overall verdict
    const cognitoOk = report.steps.cognito?.authenticated === true;
    const petposReachable = report.steps.petpos?.reachable === true;
    const petposAuthed = report.steps.petpos?.authenticated === true;

    report.summary = {
      cognitoAuth: cognitoOk ? "PASS" : "FAIL",
      petposReachable: petposReachable ? "PASS" : "FAIL",
      petposAuthenticated: petposAuthed ? "PASS" : "FAIL",
      overall: cognitoOk && petposReachable && petposAuthed ? "HEALTHY" : "UNHEALTHY",
    };

    logger.info("GET /api/pet/connectivity — complete", report.summary);

    const statusCode = report.summary.overall === "HEALTHY" ? 200 : 503;
    res.status(statusCode).json(report);
  });

  router.post("/process", async (req, res) => {
    try {
      const patternOverride = req.body?.pattern || null;
      logger.info("POST /api/pet/process — starting folder routing pipeline", {
        patternOverride: patternOverride || "using default",
      });
      const result = await petIntakeJob.execute(patternOverride);
      logger.info("POST /api/pet/process — complete", {
        movedToIncoming: result.movedToIncoming,
        movedToNotFound: result.movedToNotFound,
        errors: result.errors,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      logger.error("POST /api/pet/process — failed", {
        error: err.message,
        stack: err.stack,
      });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Keep /intake as a deprecated alias so existing integrations don't break
  router.post("/intake", async (req, res) => {
    logger.warn("POST /api/pet/intake is deprecated — use POST /api/pet/process");
    try {
      const patternOverride = req.body?.pattern || null;
      const result = await petIntakeJob.execute(patternOverride);
      res.json({ success: true, deprecated: true, useInstead: "POST /api/pet/process", ...result });
    } catch (err) {
      logger.error("POST /api/pet/intake — failed", { error: err.message, stack: err.stack });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.post("/verify/:petId", async (req, res) => {
    try {
      const { petId } = req.params;
      logger.info(`POST /api/pet/verify/${petId} — checking pet availability`);
      const result = await petposService.findPetById(petId);
      logger.info(`POST /api/pet/verify/${petId} — success`, {
        petAvailable: result.petAvailable,
      });
      res.json({ success: true, petId, ...result });
    } catch (err) {
      logger.error(`POST /api/pet/verify/${req.params.petId} — failed`, {
        error: err.message,
        stack: err.stack,
      });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * GET /api/pet/collections
   * All pet_media_collection rows with status = 'media_processing_completed',
   * each including nested drive_media_assets, generated_images, generated_videos.
   */
  router.get("/collections", async (_req, res) => {
    logger.info("GET /api/pet/collections — fetching completed collections");
    try {
      const collections = await dbService.getCompletedCollectionsWithDetails();
      res.json({ success: true, count: collections.length, collections });
    } catch (err) {
      logger.error("GET /api/pet/collections — failed", {
        error: err.message,
        stack: err.stack,
      });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * PATCH /api/pet/media-collection/:id
   * Partial update of pet_media_collection by numeric DB id.
   * Body may include any of: status, notes, video_process_status, image_process_status,
   * image_generation_status, image_upload_status, video_upload_status.
   */
  router.put("/collections/:id", async (req, res) => {
    const { id } = req.params;
    logger.info(`PUT /api/pet/collections/${id}`, { body: req.body });
    try {
      const result = await dbService.updatePetMediaCollectionFields(id, req.body ?? {});
      if (result.error) {
        const code = result.error === "Collection not found" ? 404 : 400;
        res.status(code).json({ success: false, error: result.error });
        return;
      }
      res.json({ success: true, collection: result.row });
    } catch (err) {
      logger.error(`PATCH /api/pet/media-collection/${id} — failed`, {
        error: err.message,
        stack: err.stack,
      });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * GET /api/pet/collections/:petId
   * Single (most recent) pet_media_collection for a given pet_id,
   * with nested drive_media_assets, generated_images, generated_videos.
   */
  router.get("/collections/:petId", async (req, res) => {
    const { petId } = req.params;
    logger.info(`GET /api/pet/collections/${petId}`);
    try {
      const collection = await dbService.getCollectionDetailsByPetId(petId);
      if (!collection) {
        res.status(404).json({ success: false, error: `No collection found for pet_id "${petId}"` });
        return;
      }
      res.json({ success: true, collection });
    } catch (err) {
      logger.error(`GET /api/pet/collections/${petId} — failed`, {
        error: err.message,
        stack: err.stack,
      });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  return router;
}
