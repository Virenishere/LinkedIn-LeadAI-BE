import { Router } from "express";
import authRoutes from "../modules/auth/index.js";
import linkedinRoutes from "../modules/linkedin/linkedin.routes.js";
import billingRoutes from "../modules/billing/billing.routes.js";


const router = Router();

// ALL AUTH ROUTES
router.use("/auth", authRoutes);

// OTHER ROUTES
router.use("/unipile", linkedinRoutes);
router.use("/billing", billingRoutes);

export default router;
