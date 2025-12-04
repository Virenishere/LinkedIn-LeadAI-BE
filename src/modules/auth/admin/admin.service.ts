// src/modules/auth/admin/admin.service.ts
import { prisma } from '../../../db/prisma/client.js';
import { hashPassword, comparePassword, generateToken } from '../auth.utils.js';

export default {
  async create(data: any) {
    const hashed = await hashPassword(data.password);
    return prisma.admin.create({
      data: { ...data, password: hashed },
    });
  },

  async login(data: any) {
    const admin = await prisma.admin.findUnique({
      where: { email: data.email },
    });

    if (!admin) throw new Error('Admin not found');

    const match = await comparePassword(data.password, admin.password);
    if (!match) throw new Error('Invalid password');

    const token = generateToken({ id: admin.id, role: 'admin' });

    return { admin, token };
  },
};
