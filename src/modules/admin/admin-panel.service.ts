import { prisma } from "../../db/prisma/client.js";
import { userService } from "../auth/user/user.service.js";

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
   */
  async disconnectUser(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { tenant: true },
    });

    if (!user) {
      throw new Error("User not found");
    }

    // If user is the owner of the tenant, we should handle this carefully
    if (user.tenant.ownerId === user.id) {
      throw new Error("Cannot disconnect tenant owner. Please transfer ownership first.");
    }

    // Delete the user (cascade will handle related records)
    await prisma.user.delete({
      where: { id: userId },
    });

    return { success: true, message: "User disconnected successfully" };
  }

  /**
   * Remove/Delete a user completely
   */
  async removeUser(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { tenant: true },
    });

    if (!user) {
      throw new Error("User not found");
    }

    // If user is the owner of the tenant, we should handle this carefully
    if (user.tenant.ownerId === user.id) {
      throw new Error("Cannot remove tenant owner. Please transfer ownership first.");
    }

    // Delete the user (cascade will handle related records)
    await prisma.user.delete({
      where: { id: userId },
    });

    return { success: true, message: "User removed successfully" };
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
}

export const adminPanelService = new AdminPanelService();
