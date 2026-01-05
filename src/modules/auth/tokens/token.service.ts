// src/modules/auth/tokens/token.service.ts
import crypto from "crypto";
import { prisma } from "../../../db/prisma/client.js";

export class TokenService {
  async createRefreshToken(userId: string, refreshToken: string, expiresAt: Date) {
    const tokenHash = crypto.createHash("sha256").update(refreshToken).digest("hex");
    return prisma.refreshToken.create({
      data: {
        tokenHash,
        userId,
        expiresAt,
      },
    });
  }

  async deleteRefreshToken(refreshToken: string) {
    const tokenHash = crypto.createHash("sha256").update(refreshToken).digest("hex");
    return prisma.refreshToken.deleteMany({
      where: { tokenHash },
    });
  }

  async findByHash(refreshToken: string) {
    const tokenHash = crypto.createHash("sha256").update(refreshToken).digest("hex");
    return prisma.refreshToken.findFirst({ where: { tokenHash } });
  }

  async revokeAllForUser(userId: string) {
    return prisma.refreshToken.deleteMany({ where: { userId } });
  }
}

export const tokenService = new TokenService();
