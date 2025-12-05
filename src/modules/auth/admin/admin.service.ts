import { prisma } from "../../../db/prisma/client.js";
import { hashPassword, comparePassword, signAccessToken } from "../../../utils/auth.js";

export class AdminService {
  
  // REGISTER ADMIN
  async register(data: { email: string; password: string }) {
    const existingAdmin = await prisma.admin.findUnique({
      where: { email: data.email },
    });

    if (existingAdmin) {
      throw new Error("Admin already exists");
    }

    const hashedPassword = await hashPassword(data.password);

    const newAdmin = await prisma.admin.create({
      data: {
        email: data.email,
        password: hashedPassword,
      },
    });

    return newAdmin;
  }

  // LOGIN ADMIN
  async login(data: { email: string; password: string }) {
    const admin = await prisma.admin.findUnique({
      where: { email: data.email },
    });

    if (!admin) throw new Error("Invalid credentials");

    const match = await comparePassword(data.password, admin.password);
    if (!match) throw new Error("Invalid credentials");

    const accessToken = signAccessToken({
      sub: admin.id,
      role: "ADMIN",
    });

    return { accessToken, admin };
  }
}

export const adminService = new AdminService();
