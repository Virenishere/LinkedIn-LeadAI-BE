import 'express';

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        role: string;
        tenantId: string | null; // ✅ FIXED
        email: string;
        isAdmin?: boolean; // Optional admin flag
      };
    }
  }
}
