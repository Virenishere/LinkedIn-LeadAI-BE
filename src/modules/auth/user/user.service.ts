import { prisma } from '../../../db/prisma/client.js';
import crypto from 'crypto';
import {
  hashPassword,
  comparePassword,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../../../utils/auth.js';
import sendSignupEmail from "../../../utils/sendSignupEmail.js";

export class UserService {
  // ------------------------------
  // STEP 1 — SEND SIGNUP EMAIL
  // ------------------------------
  async sendSignupLink(email: string) {
    const signupToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    let user = await prisma.user.findUnique({ where: { email } });

    if (user) {
      user = await prisma.user.update({
        where: { email },
        data: {
          signupToken,
          signupTokenExpires: expiresAt,
          isVerified: false,
        },
      });
    } else {
      user = await prisma.user.create({
        data: {
          email,
          signupToken,
          signupTokenExpires: expiresAt,
          isVerified: false,
          role: 'USER',
        },
      });
    }

    const signupUrl = `${process.env.CLIENT_URL}/complete-signup?token=${signupToken}`;

    await sendSignupEmail(email, signupUrl, signupToken, user.id);

    return { signupUrl, existingUser: !!user };
  }

  // ------------------------------
  // STEP 2 — COMPLETE SIGNUP
  // ------------------------------
  async completeSignup(data: { token: string; password: string; phone: string }) {
    const user = await prisma.user.findFirst({
      where: {
        signupToken: data.token,
        signupTokenExpires: { gt: new Date() },
      },
    });

    if (!user) throw new Error('Invalid or expired token');

    const hashed = await hashPassword(data.password);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashed,
        phone: data.phone,
        isVerified: true,
        signupToken: null,
        signupTokenExpires: null,
      },
    });

    return { message: 'Signup completed successfully' };
  }

  // ------------------------------
  // STEP 3 — LOGIN USER
  // ------------------------------
  async login(data: { email: string; password: string }) {
    const user = await prisma.user.findUnique({
      where: { email: data.email },
    });

    if (!user) throw new Error('Invalid credentials');

    if (!user.password) throw new Error('Please complete signup first');

    const match = await comparePassword(data.password, user.password);
    if (!match) throw new Error('Invalid credentials');

    const accessToken = signAccessToken({ sub: user.id, role: 'USER' });
    const refreshToken = signRefreshToken({ sub: user.id, role: 'USER' });

    const hashed = crypto.createHash('sha256').update(refreshToken).digest('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await prisma.refreshToken.create({
      data: {
        tokenHash: hashed,
        userId: user.id,
        expiresAt,
      },
    });

    return { accessToken, refreshToken, user };
  }

  // ------------------------------
  // STEP 4 — REFRESH TOKEN
  // ------------------------------
  async refresh(refreshToken: string) {
    const payload = verifyRefreshToken(refreshToken);

    const hashed = crypto.createHash('sha256').update(refreshToken).digest('hex');

    const dbToken = await prisma.refreshToken.findFirst({
      where: { tokenHash: hashed },
    });

    if (!dbToken) throw new Error('Invalid refresh token');

    const accessToken = signAccessToken({
      sub: payload.sub,
      role: 'USER',
    });

    return { accessToken };
  }

  // ------------------------------
  // STEP 5 — LOGOUT
  // ------------------------------
  async logout(refreshToken?: string) {
    if (!refreshToken) return;

    const hashed = crypto.createHash('sha256').update(refreshToken).digest('hex');

    await prisma.refreshToken.deleteMany({
      where: { tokenHash: hashed },
    });
  }
}

export const userService = new UserService();
