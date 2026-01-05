import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';

export const errorHandler = (err: any, req: Request, res: Response, next: NextFunction) => {
  console.error('❌ Error:', err);

  // Handle Zod validation errors
  if (err instanceof ZodError) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: err.issues,
    });
  }

  // Custom error with status
  if (err.status) {
    return res.status(err.status).json({
      success: false,
      message: err.message || 'Error',
    });
  }

  // Default 500 error
  return res.status(500).json({
    success: false,
    message: err.message || 'Internal Server Error',
  });
};
