import { prisma } from "../../db/prisma/client.js";
import { unipile, unipileConfig } from "../../config/unipile.js";
import type { ConnectLinkedInInput } from "./linkedin.validation.js";
import axios from "axios";
import { detectAccountTypeFromFeatures, type AccountType } from "../../config/linkedin-limits.js";

class LinkedInService {
  /**
   * Get or create a system tenant for admin users
   * Admins don't have tenants, so we create a special "ADMIN" tenant for them
   */
  async getOrCreateAdminTenant(adminId: string): Promise<string> {
    // Try to find existing admin tenant
    const adminTenant = await prisma.tenant.findFirst({
      where: {
        slug: "admin-system",
      },
    });

    if (adminTenant) {
      console.log("[getOrCreateAdminTenant] Found existing admin tenant:", adminTenant.id);
      return adminTenant.id;
    }

    // Create new admin tenant
    console.log("[getOrCreateAdminTenant] Creating new admin system tenant");
    const newTenant = await prisma.tenant.create({
      data: {
        name: "Admin System",
        slug: "admin-system",
        ownerId: adminId, // Use admin ID as owner
        subscriptionStatus: "ACTIVE",
        subscriptionTier: "ENTERPRISE",
      },
    });

    console.log("[getOrCreateAdminTenant] Created admin tenant:", newTenant.id);
    return newTenant.id;
  }

  /**
   * Detect LinkedIn account type from Unipile account details
   * Checks for Sales Navigator in Premium Features array
   * @param accountDetails - Raw Unipile account response
   * @returns Account type: SALES_NAVIGATOR | PREMIUM | BASIC
   */
  private detectAccountType(accountDetails: any): AccountType {
    console.log('[detectAccountType] Analyzing account details...');
    
    if (!accountDetails) {
      console.log('[detectAccountType] No account details provided, defaulting to BASIC');
      return 'BASIC';
    }

    // Log the structure we're analyzing
    console.log('[detectAccountType] Account structure:', {
      hasConnectionParams: !!accountDetails.connection_params,
      hasIm: !!accountDetails.connection_params?.im,
      hasPremiumFeatures: !!accountDetails.connection_params?.im?.premiumFeatures,
      premiumFeatures: accountDetails.connection_params?.im?.premiumFeatures,
      premium_type: accountDetails.premium_type,
      account_type: accountDetails.account_type,
      subscription: accountDetails.subscription,
      is_premium: accountDetails.is_premium,
    });

    // Check connection_params for premium features (PRIMARY CHECK - this is where "sales_navigator" will be found)
    const premiumFeatures = accountDetails.connection_params?.im?.premiumFeatures;
    if (premiumFeatures && Array.isArray(premiumFeatures)) {
      console.log('[detectAccountType] ✅ Found premiumFeatures array:', premiumFeatures);
      const detectedType = detectAccountTypeFromFeatures(premiumFeatures);
      console.log('[detectAccountType] ✅ Detected from features:', detectedType);
      if (detectedType === 'SALES_NAVIGATOR') {
        console.log('[detectAccountType] ✅✅✅ SALES_NAVIGATOR DETECTED from premiumFeatures!');
      }
      return detectedType;
    } else {
      console.log('[detectAccountType] ⚠️ No premiumFeatures array found in connection_params.im');
    }

    // Check for Sales Navigator indicators in other fields (including trial variations)
    const subscriptionLower = accountDetails.subscription?.toLowerCase() || '';
    const planLower = accountDetails.plan?.toLowerCase() || '';
    const premiumType = accountDetails.premium_type?.toLowerCase() || '';
    const accountType = accountDetails.account_type?.toLowerCase() || '';
    const features = Array.isArray(accountDetails.features) 
      ? accountDetails.features.map((f: any) => String(f).toLowerCase())
      : [];

    const salesNavIndicators = [
      premiumType === 'sales_navigator' || premiumType === 'sales navigator',
      accountType === 'sales_navigator' || accountType === 'sales navigator',
      subscriptionLower.includes('sales') && subscriptionLower.includes('navigator'),
      subscriptionLower.includes('sales_navigator'),
      subscriptionLower.includes('sales navigator'),
      subscriptionLower.includes('salesnav'),
      subscriptionLower.includes('navigator'),
      planLower.includes('sales') && planLower.includes('navigator'),
      planLower.includes('sales_navigator'),
      planLower.includes('sales navigator'),
      features.some((f: string) => f.includes('sales') && f.includes('navigator')),
      features.some((f: string) => f.includes('sales_navigator')),
      features.some((f: string) => f.includes('sales navigator')),
      features.some((f: string) => f === 'sales_navigator' || f === 'sales navigator'),
      // Check connection_params.im for additional fields
      accountDetails.connection_params?.im?.subscription?.toLowerCase().includes('sales'),
      accountDetails.connection_params?.im?.subscription?.toLowerCase().includes('navigator'),
      accountDetails.connection_params?.im?.plan?.toLowerCase().includes('sales'),
      accountDetails.connection_params?.im?.plan?.toLowerCase().includes('navigator'),
      accountDetails.connection_params?.im?.account_type?.toLowerCase() === 'sales_navigator',
      accountDetails.connection_params?.im?.premium_type?.toLowerCase() === 'sales_navigator',
    ];

    console.log('[detectAccountType] Sales Nav indicators:', salesNavIndicators);

    if (salesNavIndicators.some(indicator => indicator === true)) {
      console.log('[detectAccountType] Detected SALES_NAVIGATOR from indicators');
      return 'SALES_NAVIGATOR';
    }

    // Check for Premium indicators
    const premiumIndicators = [
      accountDetails.premium_type === 'PREMIUM',
      accountDetails.account_type === 'PREMIUM',
      accountDetails.is_premium === true,
      accountDetails.subscription?.toLowerCase().includes('premium'),
    ];

    console.log('[detectAccountType] Premium indicators:', premiumIndicators);

    if (premiumIndicators.some(indicator => indicator === true)) {
      console.log('[detectAccountType] Detected PREMIUM from indicators');
      return 'PREMIUM';
    }

    // Default to SALES_NAVIGATOR if account seems active (keeping backward compatibility)
    // This is safer than BASIC as it won't restrict features
    console.log('[detectAccountType] No clear indicators found, defaulting to SALES_NAVIGATOR for safety');
    return 'SALES_NAVIGATOR';
  }

  /**
   * Manually update account type for an account
   * @param accountId - Database account ID or Unipile ID
   * @param accountType - New account type
   */
  async updateAccountType(accountId: string, accountType: AccountType): Promise<any> {
    console.log(`[updateAccountType] Updating account ${accountId} to ${accountType}`);

    // Try to find by database ID first
    let account = await prisma.linkedInAccount.findUnique({
      where: { id: accountId },
    });

    // If not found, try by unipileId
    if (!account) {
      account = await prisma.linkedInAccount.findUnique({
        where: { unipileId: accountId },
      });
    }

    if (!account) {
      throw new Error(`Account ${accountId} not found`);
    }

    const updated = await prisma.linkedInAccount.update({
      where: { id: account.id },
      data: { accountType },
    });

    console.log(`[updateAccountType] Successfully updated account type to ${accountType}`);
    return updated;
  }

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
    console.log(`[getTenantLinkedInAccounts] Querying accounts for tenantId: ${tenantId}`);
    
    const accounts = await prisma.linkedInAccount.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
    });
    
    console.log(`[getTenantLinkedInAccounts] Found ${accounts.length} accounts for tenantId: ${tenantId}`);
    if (accounts.length > 0) {
      console.log(`[getTenantLinkedInAccounts] Account IDs:`, accounts.map(a => ({ id: a.id, unipileId: a.unipileId, profileName: a.profileName })));
    } else {
      // Debug: Check if there are any accounts at all
      const allAccounts = await prisma.linkedInAccount.findMany({
        select: { id: true, unipileId: true, tenantId: true, profileName: true },
        take: 10,
      });
      console.log(`[getTenantLinkedInAccounts] DEBUG: Found ${allAccounts.length} total accounts in database (showing first 10):`, allAccounts);
    }
    
    return accounts;
  }

  async getUserLinkedInAccounts(userId: string, isAdmin: boolean = false, tenantId: string | null = null) {
    console.log(`[getUserLinkedInAccounts] Called with userId: ${userId}, isAdmin: ${isAdmin}, tenantId: ${tenantId}`);
    
    // If tenantId is provided (from token), use it directly
    if (tenantId) {
      console.log(`[getUserLinkedInAccounts] Using provided tenantId: ${tenantId}`);
      return this.getTenantLinkedInAccounts(tenantId);
    }

    // For admins, get or create admin tenant
    if (isAdmin) {
      console.log(`[getUserLinkedInAccounts] Admin user, getting/creating admin tenant`);
      const adminTenantId = await this.getOrCreateAdminTenant(userId);
      console.log(`[getUserLinkedInAccounts] Admin tenantId: ${adminTenantId}`);
      return this.getTenantLinkedInAccounts(adminTenantId);
    }

    // For regular users, find their tenant
    console.log(`[getUserLinkedInAccounts] Regular user, looking up tenantId from database`);
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { tenantId: true, email: true },
    });

    if (!user) {
      console.error(`[getUserLinkedInAccounts] User ${userId} not found in database`);
      return [];
    }

    if (!user.tenantId) {
      console.error(`[getUserLinkedInAccounts] User ${userId} (${user.email}) has no tenantId`);
      return [];
    }

    console.log(`[getUserLinkedInAccounts] User tenantId: ${user.tenantId}`);
    return this.getTenantLinkedInAccounts(user.tenantId);
  }

  /**
   * Get LinkedIn accounts with full details for dashboard
   * Fetches latest information from Unipile for each account
   */
  async getUserLinkedInAccountsWithDetails(userId: string, isAdmin: boolean = false, tenantId: string | null = null) {
    const accounts = await this.getUserLinkedInAccounts(userId, isAdmin, tenantId);
    
    console.log(`[getUserLinkedInAccountsWithDetails] Found ${accounts.length} accounts for user ${userId}`);
    
    // Fetch latest details from Unipile for each account
    const accountsWithDetails = await Promise.allSettled(
      accounts.map(async (account) => {
        // Check if account has unipileId before attempting to fetch
        if (!account.unipileId) {
          console.warn(`[getUserLinkedInAccountsWithDetails] Account ${account.id} has no unipileId, skipping Unipile fetch`);
          return {
            ...account,
            unipileDetails: null,
            fetchError: "Account has no unipileId",
          };
        }

        try {
          console.log(`[getUserLinkedInAccountsWithDetails] Fetching Unipile details for account ${account.id} with unipileId: ${account.unipileId}`);
          const unipileDetails = await this.fetchAccountDetailsFromUnipile(account.unipileId);
          
          console.log(`[getUserLinkedInAccountsWithDetails] Successfully fetched Unipile details for account ${account.id}`);
          
          // Update account in database with latest info if available
          if (unipileDetails) {
            // Detect account type using our detection method
            const detectedAccountType = this.detectAccountType(unipileDetails);
            console.log(`[getUserLinkedInAccountsWithDetails] Detected account type for account ${account.id}: ${detectedAccountType}`);
            
            const updated = await prisma.linkedInAccount.update({
              where: { id: account.id },
              data: {
                profileName: unipileDetails.name || unipileDetails.profileName || account.profileName,
                profileUrl: unipileDetails.profileUrl || unipileDetails.url || account.profileUrl,
                avatarUrl: unipileDetails.avatarUrl || unipileDetails.avatar || unipileDetails.picture || account.avatarUrl,
                accountType: detectedAccountType, // Use detected type instead of raw Unipile field
                lastSyncAt: new Date(),
              },
            });

            return {
              ...updated,
              unipileDetails, // Include raw Unipile data for reference
            };
          }

          console.warn(`[getUserLinkedInAccountsWithDetails] Unipile returned null/empty details for account ${account.id}`);
          return {
            ...account,
            unipileDetails: null,
          };
        } catch (error: any) {
          console.error(`[getUserLinkedInAccountsWithDetails] Failed to fetch details for account ${account.id} (unipileId: ${account.unipileId}):`, {
            error: error.message,
            stack: error.stack,
            response: error.response?.data,
            status: error.response?.status,
          });
          // Return account without Unipile details if fetch fails, but still include basic account info
          return {
            ...account,
            unipileDetails: null,
            fetchError: error.message,
          };
        }
      })
    );

    const results = accountsWithDetails.map((result, index) => {
      if (result.status === "fulfilled") {
        return result.value;
      }
      // If promise was rejected, return the original account with error info
      const account = accounts[index];
      console.error(`[getUserLinkedInAccountsWithDetails] Promise rejected for account ${account?.id}:`, result.reason);
      return {
        ...account,
        unipileDetails: null,
        fetchError: result.reason?.message || "Unknown error",
      };
    }).filter(Boolean);

    console.log(`[getUserLinkedInAccountsWithDetails] Returning ${results.length} accounts with details`);
    return results;
  }

  /**
   * Generate Hosted Auth Wizard link for LinkedIn connection
   * Follows Unipile's exact pattern: generates link, returns URL for redirect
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

    // Ensure apiUrl has protocol (https://)
    if (!apiUrl.startsWith("http://") && !apiUrl.startsWith("https://")) {
      apiUrl = `https://${apiUrl}`;
    }

    // Remove trailing slash if present
    apiUrl = apiUrl.replace(/\/$/, "");

    // Generate expiration (5 minutes from now)
    const expiresOn = new Date(Date.now() + 5 * 60 * 1000).toISOString();

    // Webhook callback URL - Unipile will call this after user connects
    const notifyUrl = `${baseUrl}/api/v1/unipile/auth/callback`;

    // Payload exactly as per Unipile documentation
    const payload: any = {
      type,
      providers: ["LINKEDIN"], // Only LinkedIn
      api_url: apiUrl,
      expiresOn,
      notify_url: notifyUrl,
      name: userId, // Internal user ID - will be returned in webhook as "name"
    };

    // For reconnect, add account_id
    if (type === "reconnect" && accountId) {
      payload.reconnect_account = accountId;
    }

    try {
      // Construct full URL for axios request
      const requestUrl = `${apiUrl}/api/v1/hosted/accounts/link`;
      
      console.log("[LinkedIn Auth] Generating Hosted Auth link for user:", userId);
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

      console.log("[LinkedIn Auth] ✅ Auth URL generated successfully");

      return {
        url: response.data.url,
        expiresAt: expiresOn,
        type,
      };
    } catch (error: any) {
      console.error("[LinkedIn Auth] ❌ Error generating hosted auth link:", {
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
   * Fetch account details from Unipile API
   * @param accountId - Unipile account ID
   */
  async fetchAccountDetailsFromUnipile(accountId: string) {
    if (!unipileConfig.enabled) {
      throw new Error("Unipile is not configured");
    }

    let apiUrl = unipileConfig.dsn;
    const apiKey = unipileConfig.accessToken;

    // Ensure apiUrl has protocol
    if (!apiUrl.startsWith("http://") && !apiUrl.startsWith("https://")) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, "");

    try {
      console.log(`[fetchAccountDetailsFromUnipile] Fetching account ${accountId} from: ${apiUrl}/api/v1/accounts/${accountId}`);
      
      const response = await axios.get(
        `${apiUrl}/api/v1/accounts/${accountId}`,
        {
          headers: {
            "X-API-KEY": apiKey,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
        }
      );

      console.log(`[fetchAccountDetailsFromUnipile] Response status: ${response.status}`);
      console.log(`[fetchAccountDetailsFromUnipile] Response data keys:`, Object.keys(response.data || {}));
      console.log(`[fetchAccountDetailsFromUnipile] Full response:`, JSON.stringify(response.data, null, 2));

      return response.data;
    } catch (error: any) {
      console.error("Error fetching account details from Unipile:", error);
      if (error.response?.status === 404) {
        throw new Error(`Account ${accountId} not found in Unipile`);
      }
      throw new Error(
        error.response?.data?.message ||
          error.message ||
          "Failed to fetch account details from Unipile"
      );
    }
  }

  /**
   * Fetch all accounts from Unipile API
   * Returns list of all connected LinkedIn accounts
   */
  async fetchAllUnipileAccounts() {
    console.log("[fetchAllUnipileAccounts] ====== START ======");
    console.log("[fetchAllUnipileAccounts] Unipile config:", {
      enabled: unipileConfig.enabled,
      dsn: unipileConfig.dsn,
      hasAccessToken: !!unipileConfig.accessToken,
    });

    if (!unipileConfig.enabled) {
      throw new Error("Unipile is not configured. Check UNIPILE_DSN and UNIPILE_ACCESS_TOKEN in .env");
    }

    let apiUrl = unipileConfig.dsn;
    const apiKey = unipileConfig.accessToken;

    if (!apiUrl.startsWith("http://") && !apiUrl.startsWith("https://")) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, "");

    try {
      const fullUrl = `${apiUrl}/api/v1/accounts`;
      console.log(`[fetchAllUnipileAccounts] Making request to: ${fullUrl}`);
      console.log(`[fetchAllUnipileAccounts] Using API key: ${apiKey?.substring(0, 10)}...`);
      
      const response = await axios.get(fullUrl, {
        headers: {
          "X-API-KEY": apiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        timeout: 10000, // 10 second timeout
      });

      console.log(`[fetchAllUnipileAccounts] ✅ Response status: ${response.status}`);
      console.log(`[fetchAllUnipileAccounts] Response data type:`, typeof response.data);
      console.log(`[fetchAllUnipileAccounts] Response data:`, JSON.stringify(response.data, null, 2));

      // Unipile might return an array or an object with accounts array
      let accounts = [];
      if (Array.isArray(response.data)) {
        accounts = response.data;
      } else if (response.data?.accounts) {
        accounts = response.data.accounts;
      } else if (response.data?.data) {
        accounts = response.data.data;
      } else if (response.data?.items) {
        accounts = response.data.items;
      }

      console.log(`[fetchAllUnipileAccounts] ✅ Found ${accounts.length} accounts`);
      if (accounts.length > 0) {
        console.log(`[fetchAllUnipileAccounts] First account:`, JSON.stringify(accounts[0], null, 2));
      }

      console.log("[fetchAllUnipileAccounts] ====== END ======");
      return accounts;
    } catch (error: any) {
      console.error("[fetchAllUnipileAccounts] ❌ ERROR:", error.message);
      if (error.response) {
        console.error("[fetchAllUnipileAccounts] Response status:", error.response.status);
        console.error("[fetchAllUnipileAccounts] Response data:", JSON.stringify(error.response.data, null, 2));
        console.error("[fetchAllUnipileAccounts] Response headers:", error.response.headers);
      } else if (error.request) {
        console.error("[fetchAllUnipileAccounts] No response received. Request details:", {
          url: error.config?.url,
          method: error.config?.method,
          timeout: error.code === 'ECONNABORTED' ? 'Request timed out' : 'No timeout',
        });
      }
      throw new Error(
        error.response?.data?.message ||
          error.message ||
          "Failed to fetch accounts from Unipile"
      );
    }
  }

  /**
   * Sync all Unipile accounts to database for a user
   * Fetches all accounts from Unipile and creates/updates them in database
   */
  /**
   * Verify tenant exists in database
   */
  async verifyTenantExists(tenantId: string): Promise<boolean> {
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, name: true, slug: true },
    });
    
    if (!tenant) {
      console.error(`[verifyTenantExists] Tenant ${tenantId} does not exist in database`);
      return false;
    }
    
    console.log(`[verifyTenantExists] Tenant verified: ${tenant.name} (${tenant.slug})`);
    return true;
  }

  async syncAllUnipileAccounts(userId: string, isAdmin: boolean = false, tenantId: string | null = null) {
    console.log(`[syncAllUnipileAccounts] ====== SYNC START ======`);
    console.log(`[syncAllUnipileAccounts] Parameters:`, { userId, isAdmin, tenantId });
    
    // Determine tenantId
    let finalTenantId: string;
    if (tenantId) {
      finalTenantId = tenantId;
      console.log(`[syncAllUnipileAccounts] Using provided tenantId: ${finalTenantId}`);
    } else if (isAdmin) {
      console.log(`[syncAllUnipileAccounts] Admin user, getting admin tenant...`);
      finalTenantId = await this.getOrCreateAdminTenant(userId);
      console.log(`[syncAllUnipileAccounts] Admin tenantId: ${finalTenantId}`);
    } else {
      console.log(`[syncAllUnipileAccounts] Regular user, looking up tenantId...`);
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { tenantId: true, email: true },
      });
      if (!user) {
        throw new Error(`User ${userId} not found in database`);
      }
      if (!user.tenantId) {
        throw new Error(`User ${user.email} has no tenant associated. Please contact support.`);
      }
      finalTenantId = user.tenantId;
      console.log(`[syncAllUnipileAccounts] User tenantId: ${finalTenantId}`);
    }

    // Verify tenant exists in database
    console.log(`[syncAllUnipileAccounts] Verifying tenant ${finalTenantId} exists...`);
    const tenantExists = await this.verifyTenantExists(finalTenantId);
    if (!tenantExists) {
      throw new Error(`Tenant ${finalTenantId} does not exist in database. Please check your tenant configuration.`);
    }
    console.log(`[syncAllUnipileAccounts] ✅ Tenant verified`);

    // Fetch all accounts from Unipile
    console.log(`[syncAllUnipileAccounts] Fetching accounts from Unipile...`);
    const unipileAccounts = await this.fetchAllUnipileAccounts();
    console.log(`[syncAllUnipileAccounts] ✅ Found ${unipileAccounts.length} accounts in Unipile`);

    const results = {
      created: 0,
      updated: 0,
      errors: [] as string[],
      accounts: [] as any[],
    };

    if (unipileAccounts.length === 0) {
      console.log(`[syncAllUnipileAccounts] ⚠️ No accounts found in Unipile. User may not have connected any accounts yet.`);
      return results;
    }

    // Process each account
    console.log(`[syncAllUnipileAccounts] Processing ${unipileAccounts.length} accounts...`);
    for (let i = 0; i < unipileAccounts.length; i++) {
      const unipileAccount = unipileAccounts[i];
      console.log(`[syncAllUnipileAccounts] [${i + 1}/${unipileAccounts.length}] Processing account:`, JSON.stringify(unipileAccount, null, 2));
      
      try {
        const accountId = unipileAccount.id || unipileAccount.account_id;
        if (!accountId) {
          console.warn(`[syncAllUnipileAccounts] Skipping account without ID:`, unipileAccount);
          continue;
        }

        console.log(`[syncAllUnipileAccounts] Account ID: ${accountId}`);

        // Check if account already exists
        const existing = await prisma.linkedInAccount.findUnique({
          where: { unipileId: accountId },
        });

        // Extract profile information from Unipile response
        const profileName = unipileAccount.name || 
                           unipileAccount.connection_params?.im?.username ||
                           unipileAccount.profileName || 
                           unipileAccount.username || 
                           `LinkedIn Account ${accountId.slice(0, 8)}`;
                           
        const publicIdentifier = unipileAccount.connection_params?.im?.publicIdentifier || '';
        const profileUrl = unipileAccount.profileUrl || 
                          unipileAccount.url || 
                          (publicIdentifier ? `https://linkedin.com/in/${publicIdentifier}` : null);
                          
        const avatarUrl = unipileAccount.avatarUrl || 
                         unipileAccount.avatar || 
                         unipileAccount.picture;
                         
        const accountType = this.detectAccountType(unipileAccount);
        
        // Check sources for status
        const hasOkSource = unipileAccount.sources?.some((s: any) => s.status === "OK");
        const status = hasOkSource ? "OK" : "CREDENTIALS";

        console.log(`[syncAllUnipileAccounts] Extracted data:`, {
          accountId,
          profileName,
          profileUrl,
          avatarUrl,
          accountType,
          status,
        });

        if (existing) {
          console.log(`[syncAllUnipileAccounts] Account exists, checking tenant...`);
          // Update existing account
          if (existing.tenantId !== finalTenantId) {
            console.warn(`[syncAllUnipileAccounts] ⚠️ Account ${accountId} belongs to different tenant (${existing.tenantId}), skipping update`);
            continue;
          }

          console.log(`[syncAllUnipileAccounts] Updating existing account ${existing.id}...`);
          const updated = await prisma.linkedInAccount.update({
            where: { unipileId: accountId },
            data: {
              profileName: profileName || existing.profileName,
              profileUrl: profileUrl || existing.profileUrl,
              avatarUrl: avatarUrl || existing.avatarUrl,
              accountType: accountType || existing.accountType,
              status: status || existing.status,
              isActive: status === "OK",
              lastSyncAt: new Date(),
            },
          });
          console.log(`[syncAllUnipileAccounts] ✅ Updated account ${updated.id}`);
          results.updated++;
          results.accounts.push(updated);
        } else {
          console.log(`[syncAllUnipileAccounts] Account doesn't exist, creating new...`);
          
          // Create new account
          console.log(`[syncAllUnipileAccounts] Creating account in database with tenantId: ${finalTenantId}`);
          const created = await prisma.linkedInAccount.create({
            data: {
              unipileId: accountId,
              tenantId: finalTenantId,
              profileName: profileName,
              profileUrl: profileUrl || null,
              avatarUrl: avatarUrl || null,
              accountType: accountType,
              isActive: status === "OK",
              status: status,
              lastSyncAt: new Date(),
            },
          });
          console.log(`[syncAllUnipileAccounts] ✅ Created account:`, {
            id: created.id,
            unipileId: created.unipileId,
            tenantId: created.tenantId,
            profileName: created.profileName,
          });
          results.created++;
          results.accounts.push(created);
        }
      } catch (error: any) {
        const errorMsg = `Failed to sync account ${unipileAccount.id || 'unknown'}: ${error.message}`;
        console.error(`[syncAllUnipileAccounts] ❌ ${errorMsg}`);
        console.error(`[syncAllUnipileAccounts] Error stack:`, error.stack);
        results.errors.push(errorMsg);
      }
    }

    console.log(`[syncAllUnipileAccounts] Sync complete: ${results.created} created, ${results.updated} updated, ${results.errors.length} errors`);
    return results;
  }

  /**
   * Fetch all Unipile data for an account (for admin testing)
   * Gets account details, messages, connections, etc.
   */
  async fetchAllUnipileData(accountId: string) {
    if (!unipileConfig.enabled) {
      throw new Error("Unipile is not configured");
    }

    let apiUrl = unipileConfig.dsn;
    const apiKey = unipileConfig.accessToken;

    if (!apiUrl.startsWith("http://") && !apiUrl.startsWith("https://")) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, "");

    const data: any = {
      account: null,
      messages: null,
      connections: null,
      profile: null,
      errors: [],
    };

    try {
      // 1. Get account details
      try {
        const accountResponse = await axios.get(
          `${apiUrl}/api/v1/accounts/${accountId}`,
          {
            headers: {
              "X-API-KEY": apiKey,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
          }
        );
        data.account = accountResponse.data;
      } catch (error: any) {
        data.errors.push({ endpoint: "account", error: error.message });
      }

      // 2. Get messages (if endpoint exists)
      try {
        const messagesResponse = await axios.get(
          `${apiUrl}/api/v1/accounts/${accountId}/messages`,
          {
            headers: {
              "X-API-KEY": apiKey,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
          }
        );
        data.messages = messagesResponse.data;
      } catch (error: any) {
        // Messages endpoint might not exist, that's okay
        data.errors.push({ endpoint: "messages", error: error.message });
      }

      // 3. Get connections (if endpoint exists)
      try {
        const connectionsResponse = await axios.get(
          `${apiUrl}/api/v1/accounts/${accountId}/connections`,
          {
            headers: {
              "X-API-KEY": apiKey,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
          }
        );
        data.connections = connectionsResponse.data;
      } catch (error: any) {
        // Connections endpoint might not exist, that's okay
        data.errors.push({ endpoint: "connections", error: error.message });
      }

      // 4. Get profile (if endpoint exists)
      try {
        const profileResponse = await axios.get(
          `${apiUrl}/api/v1/accounts/${accountId}/profile`,
          {
            headers: {
              "X-API-KEY": apiKey,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
          }
        );
        data.profile = profileResponse.data;
      } catch (error: any) {
        // Profile endpoint might not exist, that's okay
        data.errors.push({ endpoint: "profile", error: error.message });
      }

      return data;
    } catch (error: any) {
      console.error("Error fetching Unipile data:", error);
      throw new Error(
        error.response?.data?.message ||
          error.message ||
          "Failed to fetch Unipile data"
      );
    }
  }

  /**
   * Handle success callback from frontend after LinkedIn auth
   * @param accountId - Unipile account ID from redirect
   * @param userId - Authenticated user ID
   */
  async handleSuccessCallback(accountId: string, userId: string) {
    if (!accountId || !userId) {
      throw new Error("Account ID and User ID are required");
    }

    console.log("[handleSuccessCallback] Starting with:", { accountId, userId });

    // Find user or admin to get tenantId
    // First check if it's an admin
    const admin = await prisma.admin.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });

    let tenantId: string;
    let userEmail: string;
    let isAdmin = false;

    if (admin) {
      console.log("[handleSuccessCallback] Admin user detected:", admin.id);
      isAdmin = true;
      userEmail = admin.email;
      // Get or create admin tenant
      tenantId = await this.getOrCreateAdminTenant(admin.id);
    } else {
      // Regular user
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { 
          id: true,
          email: true,
          tenantId: true,
          tenant: {
            select: {
              id: true,
              name: true,
            }
          }
        },
      });

      if (!user) {
        console.error("[handleSuccessCallback] User not found in database:", userId);
        const allUsers = await prisma.user.findMany({
          take: 5,
          select: { id: true, email: true },
        });
        console.error("[handleSuccessCallback] Available users (sample):", allUsers);
        throw new Error(`User ${userId} not found in database. Please login again.`);
      }

      if (!user.tenantId) {
        console.error("[handleSuccessCallback] User has no tenant:", { userId, email: user.email });
        throw new Error(`User ${user.email} has no tenant associated. Please contact support.`);
      }

      tenantId = user.tenantId;
      userEmail = user.email;
    }

    // tenantId is now determined (either from admin system tenant or user's tenant)

    // Verify tenant exists in database
    const tenantExists = await this.verifyTenantExists(tenantId);
    if (!tenantExists) {
      throw new Error(`Tenant ${tenantId} does not exist in database. Cannot save LinkedIn account.`);
    }

    console.log("[handleSuccessCallback] User/Admin found:", {
      userId,
      email: userEmail,
      tenantId,
      isAdmin,
    });

    // Fetch account details from Unipile
    let accountDetails: any = null;
    let profileName: string | undefined;
    let profileUrl: string | undefined;
    let avatarUrl: string | undefined;
    let accountType: string = "BASIC";

    try {
      accountDetails = await this.fetchAccountDetailsFromUnipile(accountId);
      console.log("[handleSuccessCallback] Account details fetched:", accountDetails);
      
      // Extract profile information from Unipile response
      if (accountDetails) {
        profileName = accountDetails.name || accountDetails.profileName || accountDetails.username;
        profileUrl = accountDetails.profileUrl || accountDetails.url;
        avatarUrl = accountDetails.avatarUrl || accountDetails.avatar || accountDetails.picture;
        
        // Detect account type from premium features (this will handle trial accounts too)
        accountType = this.detectAccountType(accountDetails);
        console.log(`[handleSuccessCallback] Detected account type: ${accountType} for account ${accountId}`);
      }
    } catch (error: any) {
      console.warn("[handleSuccessCallback] Could not fetch account details from Unipile:", error.message);
      // Continue with basic account creation even if details fetch fails
    }

    // Check if account already exists
    const existingAccount = await prisma.linkedInAccount.findUnique({
      where: { unipileId: accountId },
      include: { tenant: true },
    });

    console.log("[handleSuccessCallback] Existing account check:", existingAccount ? "Found" : "Not found");

    if (existingAccount) {
      // Check if account belongs to the same tenant
      if (existingAccount.tenantId !== tenantId) {
        throw new Error("This LinkedIn account is already connected to another organization");
      }

      // Update existing account with fetched details
      try {
        // Clean up profileName to ensure it's not "undefined" string
        const cleanProfileName = (profileName && profileName !== "undefined" && profileName.trim() !== "")
          ? profileName.trim()
          : existingAccount.profileName || `LinkedIn Account ${accountId.slice(0, 8)}`;
        
        console.log("[handleSuccessCallback] Updating account with:", {
          profileName: cleanProfileName,
          profileUrl: profileUrl && profileUrl !== "undefined" ? profileUrl : existingAccount.profileUrl,
          avatarUrl: avatarUrl && avatarUrl !== "undefined" ? avatarUrl : existingAccount.avatarUrl,
        });
        
        const updated = await prisma.linkedInAccount.update({
          where: { unipileId: accountId },
          data: {
            profileName: cleanProfileName,
            profileUrl: profileUrl && profileUrl !== "undefined" ? profileUrl : existingAccount.profileUrl,
            avatarUrl: avatarUrl && avatarUrl !== "undefined" ? avatarUrl : existingAccount.avatarUrl,
            accountType: accountType || existingAccount.accountType || "BASIC",
            isActive: true,
            status: "OK",
            lastSyncAt: new Date(),
          },
        });

        console.log("[handleSuccessCallback] Account updated successfully");

        return {
          success: true,
          account: updated,
          unipileDetails: accountDetails || null, // Include full Unipile data
          message: "LinkedIn account updated successfully",
        };
      } catch (error: any) {
        console.error("[handleSuccessCallback] Error updating account:", error);
        console.error("[handleSuccessCallback] Error details:", {
          code: error.code,
          meta: error.meta,
          message: error.message,
        });
        throw new Error(`Failed to update account: ${error.message}`);
      }
    }

    // Create new account
    try {
      // Clean up profileName to ensure it's not "undefined" string
      const cleanProfileName = (profileName && profileName !== "undefined" && profileName.trim() !== "")
        ? profileName.trim()
        : `LinkedIn Account ${accountId.slice(0, 8)}`;
      
      // Note: Tenant already verified at line 815, no need to verify again

      console.log("[handleSuccessCallback] Creating account with:", {
        unipileId: accountId,
        tenantId: tenantId,
        profileName: cleanProfileName,
        profileUrl: profileUrl || null,
        avatarUrl: avatarUrl || null,
        accountType: accountType || "BASIC",
      });
      
      try {
        const newAccount = await prisma.linkedInAccount.create({
          data: {
            unipileId: accountId,
            tenantId: tenantId, // Use the tenantId we determined (user's tenant or admin system tenant)
            profileName: cleanProfileName,
            profileUrl: profileUrl && profileUrl !== "undefined" ? profileUrl : null,
            avatarUrl: avatarUrl && avatarUrl !== "undefined" ? avatarUrl : null,
            accountType: accountType || "BASIC",
            isActive: true,
            status: "OK",
            lastSyncAt: new Date(),
          },
        });

        console.log("[handleSuccessCallback] ✅ Account created successfully in database:", {
          id: newAccount.id,
          unipileId: newAccount.unipileId,
          tenantId: newAccount.tenantId,
          profileName: newAccount.profileName,
        });

        return {
          success: true,
          account: newAccount,
          unipileDetails: accountDetails || null, // Include full Unipile data
          message: "LinkedIn account connected successfully",
        };
      } catch (createError: any) {
        console.error("[handleSuccessCallback] ❌ Error creating account:", createError);
        console.error("[handleSuccessCallback] Error details:", {
          code: createError.code,
          meta: createError.meta,
          message: createError.message,
        });
        
        // If account already exists (unique constraint violation), try to fetch it
        if (createError.code === 'P2002') {
          console.log("[handleSuccessCallback] Account already exists, fetching existing account...");
          const existingAccount = await prisma.linkedInAccount.findUnique({
            where: { unipileId: accountId },
          });
          
          if (existingAccount) {
            console.log("[handleSuccessCallback] Found existing account:", existingAccount.id);
            return {
              success: true,
              account: existingAccount,
              unipileDetails: accountDetails || null,
              message: "LinkedIn account already exists and is connected",
            };
          }
        }
        
        throw new Error(`Failed to create account: ${createError.message}`);
      }
    } catch (error: any) {
      console.error("[handleSuccessCallback] Error creating account:", error);
      console.error("[handleSuccessCallback] Error details:", {
        code: error.code,
        meta: error.meta,
        message: error.message,
      });
      throw new Error(`Failed to create account: ${error.message}`);
    }
  }

  /**
   * Handle webhook callback from Unipile after account connection
   * This is called automatically by Unipile when user successfully connects LinkedIn
   * 
   * Receives: { status: "CREATION_SUCCESS", account_id: "xxx", name: "userId" }
   * 
   * Saves: userId → LinkedIn account_id mapping in database
   * 
   * @param callbackData - Data from Unipile webhook
   */
  async handleAuthCallback(callbackData: {
    status: string;
    account_id: string;
    name: string; // This is the userId we passed when generating auth link
  }): Promise<{
    success: boolean;
    status: string;
    account: any;
    unipileDetails?: any;
    message: string;
  }> {
    const { status, account_id, name: userId } = callbackData;

    if (!userId || !account_id) {
      throw new Error("Missing required fields in callback: userId or account_id");
    }

    // Find user or admin to get tenantId
    // First check if it's an admin
    const admin = await prisma.admin.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });

    let tenantId: string;

    if (admin) {
      console.log("[handleAuthCallback] Admin user detected in webhook:", admin.id);
      // Get or create admin tenant
      tenantId = await this.getOrCreateAdminTenant(admin.id);
    } else {
      // Regular user
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { tenantId: true, email: true },
      });

      if (!user) {
        throw new Error(`User ${userId} not found in database`);
      }

      if (!user.tenantId) {
        throw new Error(`User ${user.email} has no tenant associated`);
      }

      tenantId = user.tenantId;
    }

    // Verify tenant exists in database
    const tenantExists = await this.verifyTenantExists(tenantId);
    if (!tenantExists) {
      throw new Error(`Tenant ${tenantId} does not exist in database. Cannot save LinkedIn account.`);
    }

    console.log("💾 [handleAuthCallback] Saving user account mapping:", {
      userId,
      account_id,
      status,
      tenantId,
      isAdmin: !!admin,
    });

    console.log("✅ [handleAuthCallback] User/Admin found:", {
      userId,
      tenantId,
      isAdmin: !!admin,
    });

    // Fetch account details from Unipile
    let accountDetails: any = null;
    let profileName: string | undefined;
    let profileUrl: string | undefined;
    let avatarUrl: string | undefined;
    let accountType: string = "BASIC";

    try {
      console.log("[handleAuthCallback] Fetching account details from Unipile for:", account_id);
      accountDetails = await this.fetchAccountDetailsFromUnipile(account_id);
      console.log("[handleAuthCallback] Raw Unipile response:", JSON.stringify(accountDetails, null, 2));
      
      if (accountDetails) {
        // Try multiple possible field names
        profileName = 
          accountDetails.name || 
          accountDetails.profileName || 
          accountDetails.username || 
          accountDetails.displayName ||
          accountDetails.full_name ||
          accountDetails.first_name && accountDetails.last_name 
            ? `${accountDetails.first_name} ${accountDetails.last_name}`.trim()
            : undefined;
        
        profileUrl = 
          accountDetails.profileUrl || 
          accountDetails.profile_url ||
          accountDetails.url || 
          accountDetails.linkedin_url || 
          accountDetails.linkedinUrl ||
          accountDetails.public_identifier 
            ? `https://linkedin.com/in/${accountDetails.public_identifier}`
            : undefined;
        
        avatarUrl = 
          accountDetails.avatarUrl || 
          accountDetails.avatar_url ||
          accountDetails.avatar || 
          accountDetails.picture || 
          accountDetails.profile_picture ||
          accountDetails.profilePicture ||
          accountDetails.imageUrl ||
          accountDetails.image_url;
        
        accountType = this.detectAccountType(accountDetails);
        console.log(`[handleAuthCallback] Detected account type: ${accountType} for account ${account_id}`);
        
        console.log("[handleAuthCallback] Extracted values:", {
          profileName,
          profileUrl,
          avatarUrl,
          accountType,
        });
      }
    } catch (error: any) {
      console.error("[handleAuthCallback] Could not fetch account details from Unipile:", error.message);
      console.error("[handleAuthCallback] Error response:", error.response?.data);
    }
    
    // Ensure we have at least a basic profile name
    if (!profileName || profileName === "undefined") {
      profileName = `LinkedIn Account ${account_id.slice(0, 8)}`;
      console.log("[handleAuthCallback] Using fallback profile name:", profileName);
    }

    // Extract identifiers for duplicate detection
    const publicIdentifier = accountDetails?.connection_params?.im?.publicIdentifier || 
                            accountDetails?.public_identifier ||
                            accountDetails?.publicIdentifier;
    const username = accountDetails?.connection_params?.im?.username ||
                    accountDetails?.username ||
                    accountDetails?.email;
    const email = accountDetails?.connection_params?.im?.email ||
                 accountDetails?.email;

    // Check for duplicate accounts by unipileId first (primary check)
    let existingAccount = await prisma.linkedInAccount.findUnique({
      where: { unipileId: account_id },
      include: { tenant: true },
    });

    // If not found by unipileId, check by publicIdentifier or profileUrl (duplicate detection)
    if (!existingAccount && (publicIdentifier || profileUrl)) {
      const duplicateCheck = await prisma.linkedInAccount.findFirst({
        where: {
          tenantId,
          OR: [
            ...(publicIdentifier ? [{
              profileUrl: { contains: publicIdentifier }
            }] : []),
            ...(profileUrl ? [{
              profileUrl: profileUrl
            }] : []),
          ],
        },
        include: { tenant: true },
      });

      if (duplicateCheck) {
        console.log("🔄 [handleAuthCallback] Found duplicate account by profileUrl/publicIdentifier, updating existing...");
        existingAccount = duplicateCheck;
        
        // Update the existing account's unipileId to the new one (reconnection)
        await prisma.linkedInAccount.update({
          where: { id: existingAccount.id },
          data: { unipileId: account_id },
        });
        existingAccount.unipileId = account_id;
      }
    }

    if (existingAccount) {
      console.log("🔄 [handleAuthCallback] Account already exists, updating...");
      
      // Check if account belongs to the same tenant
      if (existingAccount.tenantId !== tenantId) {
        throw new Error("This LinkedIn account is already connected to another organization");
      }
      
      // Clean up profileName to ensure it's not "undefined" string
      const cleanProfileName = (profileName && profileName !== "undefined" && profileName.trim() !== "")
        ? profileName.trim()
        : existingAccount.profileName || `LinkedIn Account ${account_id.slice(0, 8)}`;
      
      // Update existing account with latest Unipile data
      const updated = await prisma.linkedInAccount.update({
        where: { unipileId: account_id },
        data: {
          profileName: cleanProfileName,
          profileUrl: profileUrl && profileUrl !== "undefined" ? profileUrl : existingAccount.profileUrl,
          avatarUrl: avatarUrl && avatarUrl !== "undefined" ? avatarUrl : existingAccount.avatarUrl,
          accountType: accountType || existingAccount.accountType,
          isActive: status === "CREATION_SUCCESS" || status === "RECONNECTED",
          status: status === "CREATION_SUCCESS" || status === "RECONNECTED" ? "OK" : "CREDENTIALS",
          lastSyncAt: new Date(),
        },
      });

      console.log("✅ [handleAuthCallback] Account updated in database:", {
        accountId: updated.id,
        unipileId: updated.unipileId,
        profileName: updated.profileName,
      });

      return {
        success: true,
        status,
        account: updated,
        message: status === "RECONNECTED" ? "Account reconnected" : "Account updated",
      };
    }

    // Create new account - Save userId → LinkedIn account_id mapping
    console.log("💾 [handleAuthCallback] Creating new account in database...");
    
    // Clean up profileName to ensure it's not "undefined" string
    const cleanProfileName = (profileName && profileName !== "undefined" && profileName.trim() !== "")
      ? profileName.trim()
      : `LinkedIn Account ${account_id.slice(0, 8)}`;
    
    // Note: Tenant already verified at line 1028, no need to verify again

    console.log("📝 [handleAuthCallback] Account data to save:", {
      unipileId: account_id,
      tenantId: tenantId, // Use determined tenantId (user's tenant or admin system tenant)
      profileName: cleanProfileName,
      profileUrl: profileUrl && profileUrl !== "undefined" ? profileUrl : null,
      avatarUrl: avatarUrl && avatarUrl !== "undefined" ? avatarUrl : null,
      accountType: accountType,
      status: status === "CREATION_SUCCESS" ? "OK" : "CREDENTIALS",
    });
    
    const newAccount = await prisma.linkedInAccount.create({
      data: {
        unipileId: account_id, // Unipile account ID
        tenantId: tenantId, // Link to user's organization or admin system tenant
        profileName: cleanProfileName,
        profileUrl: profileUrl && profileUrl !== "undefined" ? profileUrl : null,
        avatarUrl: avatarUrl && avatarUrl !== "undefined" ? avatarUrl : null,
        accountType: accountType,
        isActive: status === "CREATION_SUCCESS",
        status: status === "CREATION_SUCCESS" ? "OK" : "CREDENTIALS",
        lastSyncAt: new Date(),
      },
    });

    console.log("✅ [handleAuthCallback] Account saved to database successfully:", {
      accountId: newAccount.id,
      unipileId: newAccount.unipileId,
      profileName: newAccount.profileName,
      tenantId: newAccount.tenantId,
    });

    return {
      success: true,
      status,
      account: newAccount,
      unipileDetails: accountDetails || null, // Include full Unipile data
      message: "LinkedIn account connected successfully and saved to database",
    };
  }
}

export const linkedinService = new LinkedInService();