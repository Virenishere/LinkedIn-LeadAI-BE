import { prisma } from "../../db/prisma/client.js";
import { unipile } from "../../config/unipile.js";
import type { ConnectLinkedInInput } from "./linkedin.validation.js";

class LinkedInService {
  async connectLinkedIn(data: ConnectLinkedInInput, userId?: string) {
    const { username, password } = data;

    if (!unipile) {
      throw new Error("Unipile client is not configured. Please check UNIPILE_DSN and UNIPILE_ACCESS_TOKEN environment variables.");
    }

    try {
      // Connect LinkedIn account via Unipile
      const linked = await unipile.account.connectLinkedin({
        username,
        password,
      });

      if (!linked?.account_id) {
        throw new Error("Failed to connect LinkedIn account: No account ID returned");
      }

      // Get tenantId from userId (need to find user first)
      let tenantId: string | undefined;
      if (userId) {
        const user = await prisma.user.findUnique({ where: { id: userId }, select: { tenantId: true } });
        tenantId = user?.tenantId;
      }
      
      if (!tenantId) {
        throw new Error('Tenant ID is required. User must be associated with a tenant.');
      }

      // Store or update LinkedIn account in database
      const linkedInAccount = await prisma.linkedInAccount.upsert({
        where: { unipileId: linked.account_id },
        update: {
          profileName: username,
          isActive: true,
        },
        create: {
          unipileId: linked.account_id,
          profileName: username,
          tenantId,
          isActive: true,
        },
      });

      return {
        accountId: linked.account_id,
        linkedInAccount,
        ...linked,
      };
    } catch (error: any) {
      console.error("Error connecting LinkedIn account:", error);
      throw new Error(
        error.message || "Failed to connect LinkedIn account"
      );
    }
  }

  async handleWebhook(event: any) {
    try {
      // Store webhook event in database
      await prisma.webhookEvent.create({
        data: {
          source: 'UNIPILE',
          type: event.type || "unknown",
          payload: event as any,
          processed: false,
        },
      });

      // Handle LinkedIn-specific events
      if (event.provider === "linkedin" || event.type?.includes("linkedin")) {
        console.log("LinkedIn Webhook Event:", {
          type: event.type,
          accountId: event.account_id,
          timestamp: new Date().toISOString(),
        });

        // TODO: Add specific event handling logic here
        // e.g., update account status, process messages, etc.
      }

      return { success: true };
    } catch (error: any) {
      console.error("Error handling webhook:", error);
      throw error;
    }
  }

  async getLinkedInAccount(unipileId: string) {
    return prisma.linkedInAccount.findUnique({
      where: { unipileId },
      include: { tenant: true },
    });
  }

  async getTenantLinkedInAccounts(tenantId: string) {
    return prisma.linkedInAccount.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
    });
  }

  async getUserLinkedInAccounts(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { tenantId: true },
    });

    if (!user?.tenantId) {
      return [];
    }

    return this.getTenantLinkedInAccounts(user.tenantId);
  }
}

export const linkedinService = new LinkedInService();
