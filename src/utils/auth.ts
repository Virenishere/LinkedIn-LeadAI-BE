// src/utils/auth.ts
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

const ACCESS_SECRET = process.env.JWT_ACCESS_TOKEN_SECRET || process.env.ACCESS_TOKEN_SECRET || 'access-secret';
const REFRESH_SECRET = process.env.JWT_REFRESH_TOKEN_SECRET || process.env.REFRESH_TOKEN_SECRET || 'refresh-secret';
const ACCESS_TOKEN_EXPIRES_IN = process.env.ACCESS_TOKEN_EXPIRES_IN || '7d';
const REFRESH_TOKEN_EXPIRES_IN = process.env.REFRESH_TOKEN_EXPIRES_IN || '7d';

export async function hashPassword(password: string) {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
}

export async function comparePassword(plain: string, hashed: string) {
  return bcrypt.compare(plain, hashed);
}

export function signAccessToken(payload: object, opts?: jwt.SignOptions) {
  // Access token expiration configurable via ACCESS_TOKEN_EXPIRES_IN env var (default: 7d)
  // Format: '7d', '14d', '30d', '1h', '24h', etc.
  return jwt.sign(payload, ACCESS_SECRET, { 
    expiresIn: opts?.expiresIn || ACCESS_TOKEN_EXPIRES_IN, 
    ...opts
  } as jwt.SignOptions);
}

export function signRefreshToken(payload: object, opts?: jwt.SignOptions) {
  // Refresh token expiration configurable via REFRESH_TOKEN_EXPIRES_IN env var (default: 7d)
  return jwt.sign(payload, REFRESH_SECRET, { 
    expiresIn: opts?.expiresIn || REFRESH_TOKEN_EXPIRES_IN, 
    ...opts
  } as jwt.SignOptions);
}

export function verifyAccessToken(token: string) {
  return jwt.verify(token, ACCESS_SECRET) as any;
}

export function verifyRefreshToken(token: string) {
  return jwt.verify(token, REFRESH_SECRET) as any;
}
