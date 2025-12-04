// src/modules/auth/user/user.service.ts
import prisma from "../../../db/prisma/client";
import { hashPassword, comparePassword, generateToken } from "../auth.utils";

export default {
  async create(data: any) {
    const hashed = await hashPassword(data.password);
    return prisma.user.create({
      data: { ...data, password: hashed },
    });
  },

  async login(data: any) {
    const user = await prisma.user.findUnique({
      where: { email: data.email },
    });

    if (!user) throw new Error("User not found");

    const match = await comparePassword(data.password, user.password);
    if (!match) throw new Error("Invalid password");

    const token = generateToken({ id: user.id, role: "user" });

    return { user, token };
  },
};
