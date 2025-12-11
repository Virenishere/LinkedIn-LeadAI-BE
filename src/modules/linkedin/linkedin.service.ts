import { prisma } from "../../db/prisma/client.js";
import { unipile, unipileConfig } from "../../config/unipile.js";
import type { ConnectLinkedInInput } from "./linkedin.validation.js";
import axios from "axios";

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

  /**
   * Generate Hosted Auth Wizard link for LinkedIn connection
   * @param userId - Internal user ID (will be returned in webhook callback)
   * @param tenantId - Tenant ID for storing the account
   * @param type - "create" for new connection, "reconnect" for existing account
   * @param accountId - Required for reconnect type
   * @returns Hosted auth URL
   */
  async generateHostedAuthLink(
    userId: string,
    tenantId: string,
    type: "create" | "reconnect" = "create",
    accountId?: string
  ) {
    if (!unipileConfig.enabled) {
      throw new Error(
        "Unipile is not configured. Please check UNIPILE_DSN and UNIPILE_ACCESS_TOKEN."
      );
    }

    let apiUrl = unipileConfig.dsn;
    const apiKey = unipileConfig.accessToken;
    const baseUrl = process.env.API_BASE_URL || "http://localhost:8000";
    const clientUrl = process.env.CLIENT_URL || "http://localhost:3000";

    // Ensure apiUrl has protocol (https://)
    if (!apiUrl.startsWith("http://") && !apiUrl.startsWith("https://")) {
      apiUrl = `https://${apiUrl}`;
    }

    // Remove trailing slash if present
    apiUrl = apiUrl.replace(/\/$/, "");

    // Generate expiration (5 minutes from now)
    const expiresOn = new Date(Date.now() + 5 * 60 * 1000).toISOString();

    // Webhook callback URL
    const notifyUrl = `${baseUrl}/api/v1/unipile/auth/callback`;

    // Success/failure redirect URLs
    const successRedirectUrl = `${clientUrl}/linkedin/auth/success`;
    const failureRedirectUrl = `${clientUrl}/linkedin/auth/failure`;

    const payload: any = {
      type,
      providers: ["LINKEDIN"], // Only LinkedIn
      api_url: apiUrl,
      expiresOn,
      notify_url: notifyUrl,
      success_redirect_url: successRedirectUrl,
      failure_redirect_url: failureRedirectUrl,
      name: userId, // Internal user ID - will be returned in webhook
    };

    // For reconnect, add account_id
    if (type === "reconnect" && accountId) {
      payload.reconnect_account = accountId;
    }

    try {
      // Construct full URL for axios request
      const requestUrl = `${apiUrl}/api/v1/hosted/accounts/link`;
      
      console.log("[LinkedIn Auth] Request URL:", requestUrl);
      console.log("[LinkedIn Auth] Payload:", JSON.stringify(payload, null, 2));

      const response = await axios.post(
        requestUrl,
        payload,
        {
          headers: {
            "X-API-KEY": apiKey,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
        }
      );

      if (!response.data?.url) {
        console.error("[LinkedIn Auth] Invalid response:", response.data);
        throw new Error("Invalid response from Unipile API: Missing URL");
      }

      console.log("[LinkedIn Auth] Success! Auth URL generated");

      return {
        url: response.data.url,
        expiresAt: expiresOn,
        type,
      };
    } catch (error: any) {
      console.error("[LinkedIn Auth] Error generating hosted auth link:", {
        message: error.message,
        code: error.code,
        response: error.response?.data,
        url: error.config?.url,
      });
      
      // Provide more helpful error messages
      if (error.code === "ERR_BAD_REQUEST" || error.message.includes("Unsupported protocol")) {
        throw new Error(
          `Invalid Unipile API URL. Please check UNIPILE_DSN in .env file. Expected format: https://apiXXX.unipile.com:XXXX. Current value: ${unipileConfig.dsn}`
        );
      }
      
      if (error.response?.status === 401) {
        throw new Error("Invalid Unipile API key. Please check UNIPILE_ACCESS_TOKEN in .env file.");
      }
      
      throw new Error(
        error.response?.data?.message ||
          error.message ||
          "Failed to generate hosted auth link"
      );
    }
  }

  /**
   * Handle webhook callback from Unipile after account connection
   * @param callbackData - Data from Unipile webhook
   */
  async handleAuthCallback(callbackData: {
    status: string;
    account_id: string;
    name: string; // This is the userId we passed
  }): Promise<{
    success: boolean;
    status: string;
    account: any;
    message: string;
  }> {
    const { status, account_id, name: userId } = callbackData;

    if (!userId || !account_id) {
      throw new Error("Missing required fields in callback");
    }

    // Find user to get tenantId
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { tenantId: true },
    });

    if (!user?.tenantId) {
      throw new Error(`User ${userId} not found or has no tenant`);
    }

    // Check if account already exists
    const existingAccount = await prisma.linkedInAccount.findUnique({
      where: { unipileId: account_id },
    });

    if (existingAccount) {
      // Update existing account
      const updated = await prisma.linkedInAccount.update({
        where: { unipileId: account_id },
        data: {
          isActive: status === "CREATION_SUCCESS" || status === "RECONNECTED",
          status: status === "CREATION_SUCCESS" || status === "RECONNECTED" ? "OK" : "CREDENTIALS",
          lastSyncAt: new Date(),
        },
      });

      return {
        success: true,
        status,
        account: updated,
        message: status === "RECONNECTED" ? "Account reconnected" : "Account updated",
      };
    }

    // Create new account
    // Try to get account details from Unipile (optional - can be done async)
    let profileName: string | undefined;
    let profileUrl: string | undefined;

    try {
      if (unipile) {
        // Try to get account info from Unipile
        // Note: This might not be available immediately, so we make it optional
        // You can enhance this later with actual Unipile API call
      }
    } catch (error) {
      console.warn("Could not fetch account details from Unipile:", error);
    }

    const newAccount = await prisma.linkedInAccount.create({
      data: {
        unipileId: account_id,
        tenantId: user.tenantId,
        profileName: profileName || `LinkedIn Account ${account_id.slice(0, 8)}`,
        isActive: status === "CREATION_SUCCESS",
        status: status === "CREATION_SUCCESS" ? "OK" : "CREDENTIALS",
        lastSyncAt: new Date(),
      },
    });

    return {
      success: true,
      status,
      account: newAccount,
      message: "LinkedIn account connected successfully",
    };
  }
}

export const linkedinService = new LinkedInService();
