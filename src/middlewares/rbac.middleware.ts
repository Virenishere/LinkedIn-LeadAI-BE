import { Request, Response, NextFunction } from 'express';
import { AuthRequest } from './auth.middleware.js';

export function allowRoles(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const authReq = req as AuthRequest;
    if (!authReq.user) {
      return res.status(401).json({ message: 'Not authenticated' });
    }

    if (!roles.includes(authReq.user.role)) {
      return res.status(403).json({ message: 'Access denied' });
    }

    next();
  };
}
