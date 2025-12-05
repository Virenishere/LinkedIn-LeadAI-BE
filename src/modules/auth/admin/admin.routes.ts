import { Router } from "express";
import { adminController } from "./admin.controller.js";

const router = Router();

router.post("/register", (req, res) => adminController.register(req, res));
router.post("/login", (req, res) => adminController.login(req, res));

export default router;
