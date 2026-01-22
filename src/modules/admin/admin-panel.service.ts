import { prisma } from "../../db/prisma/client.js";
import { userService } from "../auth/user/user.service.js";
import { hashPassword } from "../../utils/auth.js";
import crypto from 'crypto';
import { CreateUserInput } from './admin-panel.validation.js';

export class AdminPanelService {
  /**
   * Get all LinkedIn accounts with their associated user emails
   * Returns accounts with tenant and user information
   */
  async getAllLinkedInAccountsWithUsers() {
    const accounts = await prisma.linkedInAccount.findMany({
      include: {
        tenant: {
          include: {
            users: {
              select: {
                id: true,
                email: true,
                firstName: true,
                lastName: true,
                role: true,
              },
            },
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    // Transform the data to include user emails
    return accounts.map((account) => ({
      id: account.id,
      unipileId: account.unipileId,
      profileName: account.profileName,
      profileUrl: account.profileUrl,
      avatarUrl: account.avatarUrl,
      accountType: account.accountType,
      isActive: account.isActive,
      status: account.status,
      lastSyncAt: account.lastSyncAt,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
      tenant: {
        id: account.tenant.id,
        name: account.tenant.name,
        slug: account.tenant.slug,
      },
      users: account.tenant.users.map((user) => ({
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
      })),
      // Primary user email (owner or first user)
      primaryUserEmail: account.tenant.users.find((u) => u.role === "OWNER")?.email 
        || account.tenant.users[0]?.email 
        || null,
    }));
  }

  /**
   * Disconnect/Disable a LinkedIn account
   */
  async disconnectLinkedInAccount(accountId: string) {
    const account = await prisma.linkedInAccount.findUnique({
      where: { id: accountId },
    });

    if (!account) {
      throw new Error("LinkedIn account not found");
    }

    // Set isActive to false instead of deleting to preserve data
    const updated = await prisma.linkedInAccount.update({
      where: { id: accountId },
      data: {
        isActive: false,
        status: "DISABLED",
      },
    });

    return updated;
  }

  /**
   * Remove/Delete a LinkedIn account completely
   */
  async removeLinkedInAccount(accountId: string) {
    const account = await prisma.linkedInAccount.findUnique({
      where: { id: accountId },
    });

    if (!account) {
      throw new Error("LinkedIn account not found");
    }

    // Delete the account (cascade will handle related records)
    await prisma.linkedInAccount.delete({
      where: { id: accountId },
    });

    return { success: true, message: "LinkedIn account removed successfully" };
  }

  /**
   * Re-enable a LinkedIn account
   */
  async enableLinkedInAccount(accountId: string) {
    const account = await prisma.linkedInAccount.findUnique({
      where: { id: accountId },
    });

    if (!account) {
      throw new Error("LinkedIn account not found");
    }

    const updated = await prisma.linkedInAccount.update({
      where: { id: accountId },
      data: {
        isActive: true,
        status: "OK",
      },
    });

    return updated;
  }

  /**
   * Get all users with their subscription/plan information
   */
  async getAllUsersWithSubscriptionInfo() {
    const users = await prisma.user.findMany({
      include: {
        tenant: {
          select: {
            id: true,
            name: true,
            slug: true,
            subscriptionTier: true,
            subscriptionStatus: true,
            stripeCustomerId: true,
            stripeSubscriptionId: true,
            trialEndsAt: true,
            createdAt: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return users.map((user) => ({
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      phone: user.phone,
      role: user.role,
      isVerified: user.isVerified,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      tenant: user.tenant
        ? {
            id: user.tenant.id,
            name: user.tenant.name,
            slug: user.tenant.slug,
            subscriptionTier: user.tenant.subscriptionTier,
            subscriptionStatus: user.tenant.subscriptionStatus,
            stripeCustomerId: user.tenant.stripeCustomerId,
            stripeSubscriptionId: user.tenant.stripeSubscriptionId,
            trialEndsAt: user.tenant.trialEndsAt,
            createdAt: user.tenant.createdAt,
          }
        : null,
    }));
  }

  /**
   * Disconnect/Disable a user (soft delete by marking as inactive)
   * Note: Since User model doesn't have isActive, we'll need to handle this differently
   * For now, we'll delete the user (cascade will handle related records)
   * Uses the same logic as removeUser for handling tenant ownership
   */
  async disconnectUser(userId: string) {
    // Use the same logic as removeUser but with different message
    const result = await this.removeUser(userId);
    return { success: result.success, message: "User disconnected successfully" };
  }

  /**
   * Transfer ownership of a tenant from one user to another
   */
  async transferOwnership(tenantId: string, newOwnerId: string) {
    return await prisma.$transaction(async (tx) => {
      // Verify the tenant exists
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
      });

      if (!tenant) {
        throw new Error("Tenant not found");
      }

      // Verify the new owner exists and belongs to the same tenant
      const newOwner = await tx.user.findUnique({
        where: { id: newOwnerId },
      });

      if (!newOwner) {
        throw new Error("New owner user not found");
      }

      if (newOwner.tenantId !== tenantId) {
        throw new Error("New owner must belong to the same tenant");
      }

      if (tenant.ownerId === newOwnerId) {
        throw new Error("User is already the owner of this tenant");
      }

      // Update the tenant owner
      await tx.tenant.update({
        where: { id: tenantId },
        data: { ownerId: newOwnerId },
      });

      return { success: true, message: "Ownership transferred successfully" };
    });
  }

  /**
   * Remove/Delete a user completely
   * If the user is a tenant owner, ownership will be automatically transferred to another user in the tenant
   */
  async removeUser(userId: string) {
    // Use a transaction to ensure atomicity
    return await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        include: { tenant: true },
      });

      if (!user) {
        throw new Error("User not found");
      }

      // Check if user is the owner of any tenants
      const tenantsOwnedByUser = await tx.tenant.findMany({
        where: { ownerId: userId },
      });

      const userTenant = user.tenant;

      // If user owns tenants, we need to transfer ownership or delete the tenant
      if (tenantsOwnedByUser.length > 0) {
        for (const tenant of tenantsOwnedByUser) {
          // Find other users in the same tenant
          const otherUsers = await tx.user.findMany({
            where: {
              tenantId: tenant.id,
              id: { not: userId },
            },
            take: 1,
          });

          if (otherUsers.length === 0) {
            // User is the only user in this tenant - delete the tenant
            // If this is the user's own tenant, deleting it will cascade delete the user
            if (tenant.id === userTenant.id) {
              await tx.tenant.delete({
                where: { id: tenant.id },
              });
              // Return early since user is already deleted via cascade
              return { success: true, message: "User and tenant removed successfully" };
            } else {
              // User owns a different tenant with no other users - delete it
              await tx.tenant.delete({
                where: { id: tenant.id },
              });
            }
          } else {
            // Transfer ownership to the first available user
            const newOwner = otherUsers[0];
            await tx.tenant.update({
              where: { id: tenant.id },
              data: { ownerId: newOwner.id },
            });
          }
        }
      }

      // Delete the user (cascade will handle related records like RefreshToken)
      // LinkedInAccount.userId will be set to null due to onDelete: SetNull
      await tx.user.delete({
        where: { id: userId },
      });

      return { success: true, message: "User removed successfully" };
    });
  }

  /**
   * Get all invoices with user and plan information
   */
  async getAllInvoicesWithUserInfo() {
    const invoices = await prisma.invoice.findMany({
      orderBy: {
        createdAt: "desc",
      },
    });

    // For each invoice, find the user by email and get their tenant/subscription info
    const invoicesWithUserInfo = await Promise.all(
      invoices.map(async (invoice) => {
        // Find user by email
        const user = await prisma.user.findFirst({
          where: { email: invoice.email },
          include: {
            tenant: {
              select: {
                id: true,
                name: true,
                slug: true,
                subscriptionTier: true,
                subscriptionStatus: true,
                stripeCustomerId: true,
                stripeSubscriptionId: true,
                trialEndsAt: true,
                createdAt: true,
              },
            },
          },
        });

        return {
          id: invoice.id,
          sessionId: invoice.sessionId,
          email: invoice.email,
          amount: invoice.amount,
          currency: invoice.currency,
          pdfPath: invoice.pdfPath,
          csvPath: invoice.csvPath,
          createdAt: invoice.createdAt,
          user: user
            ? {
                id: user.id,
                email: user.email,
                firstName: user.firstName,
                lastName: user.lastName,
                fullName: `${user.firstName || ""} ${user.lastName || ""}`.trim() || user.email,
              }
            : null,
          tenant: user?.tenant || null,
          subscriptionTier: user?.tenant?.subscriptionTier || null,
          subscriptionStatus: user?.tenant?.subscriptionStatus || null,
          subscriptionDate: user?.tenant?.createdAt || null,
        };
      })
    );

    return invoicesWithUserInfo;
  }

  /**
   * Resend signup link for a user who has already paid
   * - Link is valid for 24 hours (handled by userService.sendSignupLink)
   * - If user has already completed signup (has password), do NOT send link
   * - Requires that at least one invoice exists for this email (user has paid)
   */
  async resendSignupLinkForUser(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        password: true,
      },
    });

    if (!user) {
      throw new Error("User not found");
    }

    // If user already has a password, they have completed signup
    if (user.password) {
      throw new Error("User already exists and has completed signup");
    }

    // Ensure the user has at least one successful payment/invoice
    const invoice = await prisma.invoice.findFirst({
      where: { email: user.email },
    });

    if (!invoice) {
      throw new Error("No payment found for this user email");
    }

    // Reuse existing signup flow (generates 24h, single-use token)
    const result = await userService.sendSignupLink(user.email);

    return {
      email: user.email,
      signupUrl: result.signupUrl,
      // existingUser simply means a user record exists for this email
      existingUser: result.existingUser,
    };
  }

  /**
   * Create a new user (Admin only)
   * - Can create user in existing tenant (if tenantId provided)
   * - Can create user with new tenant (if tenantId not provided)
   * - Optionally sends signup link
   */
  async createUser(data: CreateUserInput) {
    // Check if user already exists
    const existingUser = await prisma.user.findUnique({
      where: { email: data.email },
    });

    if (existingUser) {
      throw new Error('User with this email already exists');
    }

    let tenantId = data.tenantId;
    let tenant: { id: string; name: string; slug: string } | null = null;

    // If tenantId is provided, verify it exists
    if (tenantId) {
      tenant = await prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { id: true, name: true, slug: true },
      });

      if (!tenant) {
        throw new Error('Tenant not found');
      }
    } else {
      // Create new tenant
      const emailPrefix = data.email.split('@')[0] || data.email.substring(0, 20) || 'user';
      const tenantName = data.tenantName || emailPrefix;
      const tenantSlug = `${tenantName.toLowerCase().replace(/[^a-z0-9-]/g, '-')}-${Date.now()}`;
      const tempOwnerId = crypto.randomUUID();

      // Create tenant with temporary ownerId (will be updated after user creation)
      tenant = await prisma.tenant.create({
        data: {
          name: tenantName,
          slug: tenantSlug,
          ownerId: tempOwnerId,
        },
        select: { id: true, name: true, slug: true },
      });

      tenantId = tenant.id;
    }

    // Hash password if provided
    const hashedPassword = data.password ? await hashPassword(data.password) : null;

    // Generate signup token if sending signup link (only if password not provided)
    const signupToken = (!data.password && data.sendSignupLink) 
      ? crypto.randomBytes(32).toString('hex') 
      : null;
    const signupTokenExpires = (!data.password && data.sendSignupLink)
      ? new Date(Date.now() + 24 * 60 * 60 * 1000)
      : null;

    // Create user - Admin-created users are automatically activated
    const result = await prisma.$transaction(async (tx) => {
      // Use the role selected by admin (respect their choice)
      const userRole = data.role;

      const newUser = await tx.user.create({
        data: {
          email: data.email,
          firstName: data.firstName,
          lastName: data.lastName,
          phone: data.phone,
          password: hashedPassword,
          role: userRole,
          tenantId: tenantId!,
          signupToken,
          signupTokenExpires,
          isVerified: true, // Admin-created users are directly activated
        },
      });

      // If this is a new tenant, update tenant ownerId to the new user
      // First user in a new tenant becomes the owner (required by schema)
      // If user role is not OWNER, we still make them owner of the new tenant
      // but they can be removed later (tenant will be deleted if they're the only user)
      if (!data.tenantId) {
        await tx.tenant.update({
          where: { id: tenantId! },
          data: { ownerId: newUser.id },
        });
      } else {
        // If adding to existing tenant and user role is OWNER, 
        // check if we should transfer ownership (optional - admin can handle this separately)
        // For now, just add the user - existing owner remains
      }

      return newUser;
    });

    // Send signup link if requested and password not provided
    let signupUrl: string | null = null;
    if (!data.password && data.sendSignupLink && signupToken) {
      const signupResult = await userService.sendSignupLink(data.email);
      signupUrl = signupResult.signupUrl;
    }

    return {
      user: result,
      tenant: tenant,
      signupUrl,
      activated: true, // User is directly activated
      hasPassword: !!hashedPassword,
    };
  }
}

export const adminPanelService = new AdminPanelService();
