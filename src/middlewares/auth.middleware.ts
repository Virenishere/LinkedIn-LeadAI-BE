import { Request, Response, NextFunction, RequestHandler } from "express";
import { verifyAccessToken } from "../utils/auth.js";

export interface AuthRequest extends Request {
  user?: {
    id: string;
    role: string;
    tenantId: string | null; // null for admins
    email: string;
    isAdmin?: boolean; // Flag to identify admin users
  };
}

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
          return res.status(401).json({ message: "No token provided" });
        }
        return next();
      }

      const [type, token] = authHeader.split(" ");
      if (type !== "Bearer" || !token) {
        return res.status(401).json({ message: "Malformed token" });
      }

      const payload = verifyAccessToken(token);
      
      console.log("[auth.middleware] Token payload:", {
        sub: payload.sub,
        role: payload.role,
        hasTenantId: !!payload.tenantId,
        hasEmail: !!payload.email,
      });

      // If tenantId or email are missing from token (old tokens), fetch from database
      if (!payload.tenantId || !payload.email) {
        console.log("[auth.middleware] Token missing tenantId/email, fetching from database for:", payload.sub);
        const { prisma } = await import('../db/prisma/client.js');
        
        // Check if it's an admin (role is ADMIN)
        if (payload.role === "ADMIN") {
          console.log("[auth.middleware] Checking Admin table for admin user");
          const admin = await prisma.admin.findUnique({
            where: { id: payload.sub },
            select: {
              id: true,
              email: true,
              role: true,
            },
          });

          if (!admin) {
            console.error("[auth.middleware] Admin not found in database:", payload.sub);
            return res.status(401).json({
              message: "Admin not found. Please login again.",
            });
          }

          console.log("[auth.middleware] Admin fetched from database:", {
            id: admin.id,
            email: admin.email,
            role: admin.role,
          });

          (req as AuthRequest).user = {
            id: admin.id,
            role: admin.role || "ADMIN",
            tenantId: null, // Admins don't have tenants
            email: admin.email,
            isAdmin: true,
          };
        } else {
          // Regular user - check User table
          console.log("[auth.middleware] Checking User table for regular user");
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
            console.error("[auth.middleware] User not found in database:", payload.sub);
            // Check if there are any users in the database
            const userCount = await prisma.user.count();
            console.log("[auth.middleware] Total users in database:", userCount);
            return res.status(401).json({
              message: "User not found. Please login again.",
              debug: process.env.NODE_ENV === "development" ? {
                userId: payload.sub,
                totalUsers: userCount,
              } : undefined,
            });
          }

          if (!user.tenantId) {
            console.error("[auth.middleware] User found but has no tenantId:", user.id);
            return res.status(401).json({
              message: "User account is incomplete. Please contact support.",
            });
          }

          console.log("[auth.middleware] User fetched from database:", {
            id: user.id,
            email: user.email,
            tenantId: user.tenantId,
          });

          (req as AuthRequest).user = {
            id: user.id,
            role: user.role || payload.role || 'OPERATOR',
            tenantId: user.tenantId,
            email: user.email,
            isAdmin: false,
          };
        }
      } else {
        console.log("[auth.middleware] Using user data from token");
        (req as AuthRequest).user = {
          id: payload.sub,
          role: payload.role,
          tenantId: payload.tenantId || null, // Handle null for admins
          email: payload.email,
          isAdmin: payload.role === "ADMIN",
        };
      }

      next();
    } catch (err: any) {
      console.error("auth.middleware error:", err.message);

      if (required) {
        return res.status(401).json({
          message:
            err.name === "TokenExpiredError" ? "Token expired" : "Invalid token",
        });
      }

      next();
    }
  };
}

// Alias for consistency with the codebase
export const authenticateToken = authMiddleware(true);
