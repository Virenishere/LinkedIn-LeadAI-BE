import { Request, Response } from "express";
import { z } from "zod";
import { userService } from "./user.service.js";

const completeSignupSchema = z
  .object({
    token: z.string(),
    password: z.string().min(8),
    confirmPassword: z.string(),
    phone: z.string().min(10),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

const REFRESH_COOKIE = "jid";

export class UserController {
  // STEP 1 — SEND SIGNUP LINK
  async sendSignupLink(req: Request, res: Response) {
    try {
      const email = req.query.email as string;

      if (!email) return res.status(400).json({ message: "Email is required" });

      const result = await userService.sendSignupLink(email);

      return res.json({
        message: "Signup link sent",
        signupUrl: result.signupUrl,
        existingUser: result.existingUser,
      });

    } catch (err: any) {
      console.error(err);
      return res.status(500).json({ message: err.message });
    }
  }

  // STEP 2 — COMPLETE SIGNUP
  async completeSignup(req: Request, res: Response) {
    try {
      const data = completeSignupSchema.parse(req.body);

      const result = await userService.completeSignup({
        token: data.token,
        password: data.password,
        phone: data.phone,
      });

      return res.json(result);

    } catch (err: any) {
      console.error(err);

      if (err.errors) {
        return res.status(400).json({ errors: err.errors });
      }

      return res.status(500).json({ message: err.message });
    }
  }

  // STEP 3 — LOGIN
  async login(req: Request, res: Response) {
    try {
      const data = loginSchema.parse(req.body);

      const result = await userService.login(data);

      res.cookie(REFRESH_COOKIE, result.refreshToken, {
        httpOnly: true,
        secure: false,
        sameSite: "lax",
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });

      return res.json({
        accessToken: result.accessToken,
        user: result.user,
      });

    } catch (err: any) {
      console.error(err);
      return res.status(401).json({ message: err.message });
    }
  }

  // STEP 4 — REFRESH TOKEN
  async refresh(req: Request, res: Response) {
    try {
      const token = req.cookies[REFRESH_COOKIE];

      if (!token) return res.status(401).json({ message: "No token" });

      const result = await userService.refresh(token);

      return res.json(result);

    } catch (err) {
      console.error(err);
      return res.status(401).json({ message: "Invalid refresh token" });
    }
  }

  // STEP 5 — LOGOUT
  async logout(req: Request, res: Response) {
    try {
      const token = req.cookies[REFRESH_COOKIE];

      await userService.logout(token);

      res.clearCookie(REFRESH_COOKIE);

      return res.json({ ok: true });

    } catch (err) {
      console.error(err);
      return res.status(500).json({ message: "Server error" });
    }
  }
}

export const userController = new UserController();
