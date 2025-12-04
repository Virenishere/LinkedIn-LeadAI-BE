// src/modules/auth/user/user.controller.ts
import { Request, Response } from "express";
import userService from "./user.service";

export const userLogin = async (req: Request, res: Response) => {
  try {
    const result = await userService.login(req.body);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
};

export const createUser = async (req: Request, res: Response) => {
  try {
    const result = await userService.create(req.body);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
};
