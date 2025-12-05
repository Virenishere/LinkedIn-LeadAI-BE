import { Request, Response } from "express";
import { z } from "zod";
import { adminService } from "./admin.service.js";

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

export class AdminController {

  // REGISTER
  async register(req: Request, res: Response) {
    try {
      const data = registerSchema.parse(req.body);
      const admin = await adminService.register(data);

      return res.status(201).json({
        message: "Admin registered successfully",
        admin,
      });

    } catch (err: any) {
      console.error(err);
      return res.status(400).json({ message: err.message });
    }
  }

  // LOGIN
  async login(req: Request, res: Response) {
    try {
      const data = loginSchema.parse(req.body);
      const result = await adminService.login(data);

      return res.json(result);

    } catch (err: any) {
      console.error(err);
      return res.status(401).json({ message: err.message });
    }
  }
}

export const adminController = new AdminController();
