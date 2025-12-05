import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';

const SALT_ROUNDS = 10;

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

export async function comparePassword(password: string, hash: string) {
  return bcrypt.compare(password, hash);
}

// ACCESS TOKEN
export function signAccessToken(payload: object) {
  return jwt.sign(payload, process.env.JWT_ACCESS_TOKEN_SECRET || 'dev_access_secret', {
    expiresIn: process.env.ACCESS_TOKEN_EXPIRES_IN || '15m',
  });
}

// REFRESH TOKEN
export function signRefreshToken(payload: object) {
  return jwt.sign(payload, process.env.JWT_REFRESH_TOKEN_SECRET || 'dev_refresh_secret', {
    expiresIn: process.env.REFRESH_TOKEN_EXPIRES_IN || '7d',
  });
}

// VERIFY ACCESS TOKEN
export function verifyAccessToken(token: string) {
  return jwt.verify(token, process.env.JWT_ACCESS_TOKEN_SECRET || 'dev_access_secret');
}

// VERIFY REFRESH TOKEN
export function verifyRefreshToken(token: string) {
  return jwt.verify(token, process.env.JWT_REFRESH_TOKEN_SECRET || 'dev_refresh_secret');
}
