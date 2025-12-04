// src/modules/auth/admin/admin.routes.ts
import { Router } from "express";
import { adminLogin, createAdmin } from "./admin.controller";

const router = Router();

router.post("/login", adminLogin);
router.post("/register", createAdmin);

export default router;
