// src/modules/auth/user/user.routes.ts
import { Router } from "express";
import { userLogin, createUser } from "./user.controller";

const router = Router();

router.post("/login", userLogin);
router.post("/register", createUser);

export default router;
