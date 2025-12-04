// src/modules/auth/admin/admin.controller.ts
import { Request, Response } from "express";
import adminService from "./admin.service.js";

export const adminLogin = async (req: Request, res: Response) => {
  try {
    const result = await adminService.login(req.body);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
};

export const createAdmin = async (req: Request, res: Response) => {
  try {
    const result = await adminService.create(req.body);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
};
