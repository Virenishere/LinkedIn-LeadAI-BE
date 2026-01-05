import { Request, Response, NextFunction, RequestHandler } from 'express';
import { verifyAccessToken } from '../utils/auth.js';

export type AuthRequest = Request & {
  user?: {
    id: string;
    role: string;
    tenantId: string | null; // admins = null, users = string
    email: string;
    isAdmin?: boolean;
  };
};

/**
 * Authentication Middleware
 * Verifies JWT token and attaches user context to request
 */
export function authMiddleware(required = true): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authHeader = req.headers.authorization;

      if (!authHeader) {
        if (required) {
          return res.status(401).json({ message: 'No token provided' });
        }
        return next();
      }

      const [type, token] = authHeader.split(' ');
      if (type !== 'Bearer' || !token) {
        return res.status(401).json({ message: 'Malformed token' });
      }

      // Decode JWT
      const payload = verifyAccessToken(token);

      console.log('[auth.middleware] Token payload:', {
        sub: payload.sub,
        role: payload.role,
        hasTenantId: !!payload.tenantId,
        hasEmail: !!payload.email,
      });

      // Load prisma only when needed
      const { prisma } = await import('../db/prisma/client.js');

      // ───────────────────────────────────────────────
      // CASE 1: Token is missing tenantId or email → fetch from DB
      // ───────────────────────────────────────────────
      if (!payload.tenantId || !payload.email) {
        console.log(
          '[auth.middleware] Token missing tenantId/email, fetching from database for:',
          payload.sub,
        );

        if (payload.role === 'ADMIN') {
          // ADMIN user
          const admin = await prisma.admin.findUnique({
            where: { id: payload.sub },
            select: {
              id: true,
              email: true,
              role: true,
            },
          });

          if (!admin) {
            console.error('[auth.middleware] Admin not found in DB:', payload.sub);
            return res.status(401).json({
              message: 'Admin not found. Please login again.',
            });
          }

          (req as AuthRequest).user = {
            id: admin.id,
            role: admin.role || 'ADMIN',
            tenantId: null,
            email: admin.email,
            isAdmin: true,
          };
        } else {
          // NORMAL USER
          const user = await prisma.user.findUnique({
            where: { id: payload.sub },
            select: {
              id: true,
              email: true,
              tenantId: true,
              role: true,
            },
          });

          if (!user) {
            console.error('[auth.middleware] User not found:', payload.sub);
            return res.status(401).json({
              message: 'User not found. Please login again.',
            });
          }

          if (!user.tenantId) {
            return res.status(401).json({
              message: 'User has no tenant. Contact support.',
            });
          }

          (req as AuthRequest).user = {
            id: user.id,
            role: user.role || payload.role || 'OPERATOR',
            tenantId: user.tenantId,
            email: user.email,
            isAdmin: false,
          };
        }
      }

      // ───────────────────────────────────────────────
      // CASE 2: Token already contains everything (normal flow)
      // ───────────────────────────────────────────────
      else {
        console.log('[auth.middleware] Using user data from token');
        (req as AuthRequest).user = {
          id: payload.sub,
          role: payload.role,
          tenantId: payload.tenantId || null,
          email: payload.email,
          isAdmin: payload.role === 'ADMIN',
        };
      }

      next();
    } catch (err: any) {
      console.error('auth.middleware error:', err.message);

      if (required) {
        return res.status(401).json({
          message: err.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid token',
        });
      }

      next();
    }
  };
}

export const authenticateToken = authMiddleware(true);
