import { Router } from "express";
import { linkedinController } from "./linkedin.controller.js";

const router = Router();

// LinkedIn account connection
router.post("/linkedin/connect", linkedinController.connect);

// Webhook endpoint for Unipile events
router.post("/linkedin/webhook", linkedinController.webhook);

// Get user's LinkedIn accounts (requires authentication)
router.get("/linkedin/accounts", linkedinController.getAccounts);

export default router;
