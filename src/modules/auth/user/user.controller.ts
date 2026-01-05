// src/modules/auth/user/user.controller.ts
import { Request, Response } from 'express';
import { completeSignupSchema, loginSchema } from './user.validation.js';
import { userService } from './user.service.js';

const REFRESH_COOKIE = 'jid';

export class UserController {
  // STEP 1 — SEND SIGNUP LINK

  // GET ALL USERS (ADMIN)
  async getAllUsers(req: Request, res: Response) {
    try {
      const users = await userService.getAllUsers();

      return res.json({
        success: true,
        count: users.length,
        data: users,
      });
    } catch (err: any) {
      console.error(err);
      return res.status(500).json({
        success: false,
        message: err.message || 'Failed to fetch users',
      });
    }
  }

  
  async getPlan(req: Request, res: Response) {
    try {
      console.log('--- PLAN DEBUG START ---');
      console.log('req.user:', req.user);

      const tenantId = req.user?.tenantId;
      console.log('tenantId:', tenantId);

      if (!tenantId) {
        return res.status(400).json({
          success: false,
          message: 'TenantId missing in token',
        });
      }

      const plan = await userService.getPlan(tenantId);
      console.log('plan data:', plan);

      console.log('--- PLAN DEBUG END ---');

      return res.json({
        success: true,
        data: plan,
      });
    } catch (err: any) {
      console.error('🔥 PLAN ERROR FULL:', err);

      return res.status(500).json({
        success: false,
        message: err.message || 'Failed to fetch plan details',
      });
    }
  }

  async sendSignupLink(req: Request, res: Response) {
    try {
      const email = (req.query.email as string) || req.body.email;
      if (!email) return res.status(400).json({ message: 'Email is required' });

      const result = await userService.sendSignupLink(email);

      return res.json({
        message: 'Signup link sent',
        signupUrl: result.signupUrl,
        existingUser: result.existingUser,
      });
    } catch (err: any) {
      console.error(err);
      return res.status(500).json({ message: err.message || 'Server error' });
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

      // SET REFRESH TOKEN COOKIE
      res.cookie(REFRESH_COOKIE, result.refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });

      return res.json({
        message: result.message,
        accessToken: result.accessToken,
        user: result.user,
      });
    } catch (err: any) {
      console.error(err);
      if (err.errors) return res.status(400).json({ errors: err.errors });
      return res.status(500).json({ message: err.message || 'Server error' });
    }
  }

  // STEP 3 — LOGIN
  async login(req: Request, res: Response) {
    try {
      const data = loginSchema.parse(req.body);

      const result = await userService.login(data);

      res.cookie(REFRESH_COOKIE, result.refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });

      return res.json({
        accessToken: result.accessToken,
        user: result.user,
      });
    } catch (err: any) {
      console.error(err);
      return res.status(401).json({ message: err.message || 'Unauthorized' });
    }
  }

  // STEP 4 — REFRESH TOKEN
  async refresh(req: Request, res: Response) {
    try {
      const token = req.cookies[REFRESH_COOKIE];
      if (!token) return res.status(401).json({ message: 'No token' });

      const result = await userService.refresh(token);
      return res.json(result);
    } catch (err: any) {
      console.error(err);
      return res.status(401).json({ message: err.message || 'Invalid refresh token' });
    }
  }

  // STEP 5 — LOGOUT
  async logout(req: Request, res: Response) {
    try {
      const token = req.cookies[REFRESH_COOKIE];
      await userService.logout(token);

      res.clearCookie(REFRESH_COOKIE);

      return res.json({ ok: true });
    } catch (err: any) {
      console.error(err);
      return res.status(500).json({ message: 'Server error' });
    }
  }
}

export const userController = new UserController();
