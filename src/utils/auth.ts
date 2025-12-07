// src/utils/auth.ts
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

const ACCESS_SECRET = process.env.ACCESS_TOKEN_SECRET || 'access-secret';
const REFRESH_SECRET = process.env.REFRESH_TOKEN_SECRET || 'refresh-secret';

export async function hashPassword(password: string) {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
}

export async function comparePassword(plain: string, hashed: string) {
  return bcrypt.compare(plain, hashed);
}

export function signAccessToken(payload: object, opts?: jwt.SignOptions) {
  return jwt.sign(payload, ACCESS_SECRET, { expiresIn: '15m', ...(opts || {}) });
}

export function signRefreshToken(payload: object, opts?: jwt.SignOptions) {
  return jwt.sign(payload, REFRESH_SECRET, { expiresIn: '7d', ...(opts || {}) });
}

export function verifyAccessToken(token: string) {
  return jwt.verify(token, ACCESS_SECRET) as any;
}

export function verifyRefreshToken(token: string) {
  return jwt.verify(token, REFRESH_SECRET) as any;
}
