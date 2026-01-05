// src/modules/auth/index.ts
import userRoutes from "./user/user.routes.js";
import adminRoutes from "./admin/admin.routes.js";
import { Router } from "express";

const router = Router();

router.use("/user", userRoutes);
router.use("/admin", adminRoutes);

export default router;
