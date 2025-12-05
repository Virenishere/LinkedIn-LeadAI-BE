import { prisma } from "../../db/prisma/client.js";
import { unipile } from "../../config/unipile.js";
import type { ConnectLinkedInInput } from "./linkedin.validation.js";

class LinkedInService {
  async connectLinkedIn(data: ConnectLinkedInInput, userId?: string) {
    const { username, password } = data;

    try {
      // Connect LinkedIn account via Unipile
      const linked = await unipile.account.connectLinkedin({
        username,
        password,
      });

      if (!linked?.accountId) {
        throw new Error("Failed to connect LinkedIn account: No account ID returned");
      }

      // Store or update LinkedIn account in database
      const linkedInAccount = await prisma.linkedInAccount.upsert({
        where: { unipileId: linked.accountId },
        update: {
          profileName: username,
          userId: userId || undefined,
          isActive: true,
        },
        create: {
          unipileId: linked.accountId,
          profileName: username,
          userId: userId || undefined,
          isActive: true,
        },
      });

      return {
        accountId: linked.accountId,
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
      include: { user: true },
    });
  }

  async getUserLinkedInAccounts(userId: string) {
    return prisma.linkedInAccount.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
  }
}

export const linkedinService = new LinkedInService();
