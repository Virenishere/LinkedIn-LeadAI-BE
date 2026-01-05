// src/modules/auth/admin/admin.controller.ts
import { Request, Response } from "express";
import { adminService } from "./admin.service.js";
import { registerSchema, loginSchema } from "./admin.validation.js";

export class AdminController {
  async register(req: Request, res: Response) {
    try {
      const data = registerSchema.parse(req.body);
      const admin = await adminService.register(data);
      return res.status(201).json({ message: "Admin registered", admin });
    } catch (err: any) {
      console.error(err);
      return res.status(400).json({ message: err.message || "Bad request" });
    }
  }

  async login(req: Request, res: Response) {
    try {
      const data = loginSchema.parse(req.body);
      const result = await adminService.login(data);
      return res.json(result);
    } catch (err: any) {
      console.error(err);
      return res.status(401).json({ message: err.message || "Unauthorized" });
    }
  }
}

export const adminController = new AdminController();
