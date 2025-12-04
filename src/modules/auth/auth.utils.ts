// src/modules/auth/auth.utils.ts
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

export const hashPassword = (password: string) => {
  return bcrypt.hash(password, 10);
};

export const comparePassword = (password: string, hashed: string) => {
  return bcrypt.compare(password, hashed);
};

export const generateToken = (payload: object) => {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET not set in env');
  return jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '1d' });
};
