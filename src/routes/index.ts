import { Router } from "express";
import adminRoutes from "../modules/auth/admin/admin.routes.js";
import userRoutes from "../modules/auth/user/user.routes.js";
import linkedinRoutes from "../modules/linkedin/linkedin.routes.js";

const router = Router();

router.use("/admin", adminRoutes);
router.use("/user", userRoutes);
router.use("/unipile", linkedinRoutes);
router.use("/payment", linkedinRoutes);

export default router;
