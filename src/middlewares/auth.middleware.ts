import { Request, Response, NextFunction } from "express";
import { verifyAccessToken } from "../utils/auth.js";

export interface AuthRequest extends Request {
  user?: {
    id: string;
    role: string;
  };
}

export function authMiddleware(required = true) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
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

      req.user = {
        id: payload.sub,
        role: payload.role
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
