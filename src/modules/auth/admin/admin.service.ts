// src/modules/auth/admin/admin.service.ts
import { prisma } from "../../../db/prisma/client.js";
import { hashPassword, comparePassword, signAccessToken } from "../../../utils/auth.js";

export class AdminService {
  async register(data: { email: string; password: string }) {
    const existing = await prisma.admin.findUnique({ where: { email: data.email } });
    if (existing) throw new Error("Admin already exists");

    const hashed = await hashPassword(data.password);
    const admin = await prisma.admin.create({
      data: { email: data.email, password: hashed },
    });

    return admin;
  }

  async login(data: { email: string; password: string }) {
    const admin = await prisma.admin.findUnique({ where: { email: data.email } });
    if (!admin) throw new Error("Invalid credentials");

    const match = await comparePassword(data.password, admin.password!);
    if (!match) throw new Error("Invalid credentials");

    const accessToken = signAccessToken({ sub: admin.id, role: "ADMIN" });

    return { accessToken, admin };
  }
}

export const adminService = new AdminService();
