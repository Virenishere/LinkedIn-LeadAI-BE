import { Request, Response, NextFunction, RequestHandler } from "express";
import { verifyAccessToken } from "../utils/auth.js";

export interface AuthRequest extends Request {
  user?: {
    id: string;
    role: string;
    tenantId: string;
    email: string;
  };
}

/**
 * Authentication Middleware
 * Verifies JWT token and attaches user context to request
 */
export function authMiddleware(required = true): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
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

      (req as AuthRequest).user = {
        id: payload.sub,
        role: payload.role,
        tenantId: payload.tenantId,
        email: payload.email,
      };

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
