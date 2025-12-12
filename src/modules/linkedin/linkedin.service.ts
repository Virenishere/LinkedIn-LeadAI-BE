import { prisma } from '../../db/prisma/client.js';
import { unipile, unipileConfig } from '../../config/unipile.js';
import type { ConnectLinkedInInput } from './linkedin.validation.js';
import axios from 'axios';
const liveUrl = process.env.PUBLIC_URL || '';
class LinkedInService {
  /**
   * Get or create a system tenant for admin users
   * Admins don't have tenants, so we create a special "ADMIN" tenant for them
   */
  async getOrCreateAdminTenant(adminId: string): Promise<string> {
    // Try to find existing admin tenant
    const adminTenant = await prisma.tenant.findFirst({
      where: {
        slug: 'admin-system',
      },
    });

    if (adminTenant) {
      console.log('[getOrCreateAdminTenant] Found existing admin tenant:', adminTenant.id);
      return adminTenant.id;
    }

    // Create new admin tenant
    console.log('[getOrCreateAdminTenant] Creating new admin system tenant');
    const newTenant = await prisma.tenant.create({
      data: {
        name: 'Admin System',
        slug: 'admin-system',
        ownerId: adminId, // Use admin ID as owner
        subscriptionStatus: 'ACTIVE',
        subscriptionTier: 'ENTERPRISE',
      },
    });

    console.log('[getOrCreateAdminTenant] Created admin tenant:', newTenant.id);
    return newTenant.id;
  }

  async connectLinkedIn(data: ConnectLinkedInInput, userId?: string) {
    const { username, password } = data;

    if (!unipile) {
      throw new Error(
        'Unipile client is not configured. Please check UNIPILE_DSN and UNIPILE_ACCESS_TOKEN environment variables.',
      );
    }

    try {
      // Connect LinkedIn account via Unipile
      const linked = await unipile.account.connectLinkedin({
        username,
        password,
      });

      if (!linked?.account_id) {
        throw new Error('Failed to connect LinkedIn account: No account ID returned');
      }

      // Get tenantId from userId (need to find user first)
      let tenantId: string | undefined;
      if (userId) {
        const user = await prisma.user.findUnique({
          where: { id: userId },
          select: { tenantId: true },
        });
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
      console.error('Error connecting LinkedIn account:', error);
      throw new Error(error.message || 'Failed to connect LinkedIn account');
    }
  }

  async handleWebhook(event: any) {
    try {
      // Store webhook event in database
      await prisma.webhookEvent.create({
        data: {
          source: 'UNIPILE',
          type: event.type || 'unknown',
          payload: event as any,
          processed: false,
        },
      });

      // Handle LinkedIn-specific events
      if (event.provider === 'linkedin' || event.type?.includes('linkedin')) {
        console.log('LinkedIn Webhook Event:', {
          type: event.type,
          accountId: event.account_id,
          timestamp: new Date().toISOString(),
        });

        // TODO: Add specific event handling logic here
        // e.g., update account status, process messages, etc.
      }

      return { success: true };
    } catch (error: any) {
      console.error('Error handling webhook:', error);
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
      orderBy: { createdAt: 'desc' },
    });
  }

  async getUserLinkedInAccounts(
    userId: string,
    isAdmin: boolean = false,
    tenantId: string | null = null,
  ) {
    // If tenantId is provided (from token), use it directly
    if (tenantId) {
      return this.getTenantLinkedInAccounts(tenantId);
    }

    // For admins, get or create admin tenant
    if (isAdmin) {
      const adminTenantId = await this.getOrCreateAdminTenant(userId);
      return this.getTenantLinkedInAccounts(adminTenantId);
    }

    // For regular users, find their tenant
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
   * Get LinkedIn accounts with full details for dashboard
   * Fetches latest information from Unipile for each account
   */
  async getUserLinkedInAccountsWithDetails(
    userId: string,
    isAdmin: boolean = false,
    tenantId: string | null = null,
  ) {
    const accounts = await this.getUserLinkedInAccounts(userId, isAdmin, tenantId);

    // Fetch latest details from Unipile for each account
    const accountsWithDetails = await Promise.allSettled(
      accounts.map(async (account) => {
        try {
          const unipileDetails = await this.fetchAccountDetailsFromUnipile(account.unipileId);

          // Update account in database with latest info if available
          if (unipileDetails) {
            const updated = await prisma.linkedInAccount.update({
              where: { id: account.id },
              data: {
                profileName:
                  unipileDetails.name || unipileDetails.profileName || account.profileName,
                profileUrl: unipileDetails.profileUrl || unipileDetails.url || account.profileUrl,
                avatarUrl:
                  unipileDetails.avatarUrl ||
                  unipileDetails.avatar ||
                  unipileDetails.picture ||
                  account.avatarUrl,
                accountType:
                  unipileDetails.accountType || unipileDetails.type || account.accountType,
                lastSyncAt: new Date(),
              },
            });

            return {
              ...updated,
              unipileDetails, // Include raw Unipile data for reference
            };
          }

          return {
            ...account,
            unipileDetails: null,
          };
        } catch (error: any) {
          console.warn(`Failed to fetch details for account ${account.unipileId}:`, error.message);
          // Return account without Unipile details if fetch fails
          return {
            ...account,
            unipileDetails: null,
            fetchError: error.message,
          };
        }
      }),
    );

    return accountsWithDetails
      .map((result) => {
        if (result.status === 'fulfilled') {
          return result.value;
        }
        // If promise was rejected, return the original account
        return accounts.find((acc) => acc.id === result.reason?.accountId) || null;
      })
      .filter(Boolean);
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
    type: 'create' | 'reconnect' = 'create',
    accountId?: string,
  ) {
    if (!unipileConfig.enabled) {
      throw new Error(
        'Unipile is not configured. Please check UNIPILE_DSN and UNIPILE_ACCESS_TOKEN.',
      );
    }

    let apiUrl = unipileConfig.dsn;
    const apiKey = unipileConfig.accessToken;
    const baseUrl = process.env.API_BASE_URL || 'http://localhost:8000';

    // Ensure apiUrl has protocol (https://)
    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }

    // Remove trailing slash if present
    apiUrl = apiUrl.replace(/\/$/, '');

    // Generate expiration (5 minutes from now)
    const expiresOn = new Date(Date.now() + 55 * 60 * 1000).toISOString();
    // Webhook callback URL - Unipile will call this after user connects
    // const notify_url: `${liveUrl}`;

    // Payload exactly as per Unipile documentation
    const payload: any = {
      type,
      providers: ['LINKEDIN'], // Only LinkedIn
      api_url: apiUrl,
      expiresOn,
      notify_url: `${liveUrl}/api/v1/unipile/auth/callback`,
      name: userId, // Internal user ID - will be returned in webhook as "name"
    };

    // For reconnect, add account_id
    if (type === 'reconnect' && accountId) {
      payload.reconnect_account = accountId;
    }

    try {
      // Construct full URL for axios request
      const requestUrl = `${apiUrl}/api/v1/hosted/accounts/link`;

      console.log('[LinkedIn Auth] Generating Hosted Auth link for user:', userId);
      console.log('[LinkedIn Auth] Request URL:', requestUrl);
      console.log('[LinkedIn Auth] Payload:', JSON.stringify(payload, null, 2));

      const response = await axios.post(requestUrl, payload, {
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
      });

      if (!response.data?.url) {
        console.error('[LinkedIn Auth] Invalid response:', response.data);
        throw new Error('Invalid response from Unipile API: Missing URL');
      }

      console.log('[LinkedIn Auth] ✅ Auth URL generated successfully');

      return {
        url: response.data.url,
        expiresAt: expiresOn,
        type,
      };
    } catch (error: any) {
      console.error('[LinkedIn Auth] ❌ Error generating hosted auth link:', {
        message: error.message,
        code: error.code,
        response: error.response?.data,
        url: error.config?.url,
      });

      // Provide more helpful error messages
      if (error.code === 'ERR_BAD_REQUEST' || error.message.includes('Unsupported protocol')) {
        throw new Error(
          `Invalid Unipile API URL. Please check UNIPILE_DSN in .env file. Expected format: https://apiXXX.unipile.com:XXXX. Current value: ${unipileConfig.dsn}`,
        );
      }

      if (error.response?.status === 401) {
        throw new Error('Invalid Unipile API key. Please check UNIPILE_ACCESS_TOKEN in .env file.');
      }

      throw new Error(
        error.response?.data?.message || error.message || 'Failed to generate hosted auth link',
      );
    }
  }

  /**
   * Fetch account details from Unipile API
   * @param accountId - Unipile account ID
   */
  async fetchAccountDetailsFromUnipile(accountId: string) {
    if (!unipileConfig.enabled) {
      throw new Error('Unipile is not configured');
    }

    let apiUrl = unipileConfig.dsn;
    const apiKey = unipileConfig.accessToken;

    // Ensure apiUrl has protocol
    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, '');

    try {
      console.log(
        `[fetchAccountDetailsFromUnipile] Fetching account ${accountId} from: ${apiUrl}/api/v1/accounts/${accountId}`,
      );

      const response = await axios.get(`${apiUrl}/api/v1/accounts/${accountId}`, {
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
      });

      console.log(`[fetchAccountDetailsFromUnipile] Response status: ${response.status}`);
      console.log(
        `[fetchAccountDetailsFromUnipile] Response data keys:`,
        Object.keys(response.data || {}),
      );
      console.log(
        `[fetchAccountDetailsFromUnipile] Full response:`,
        JSON.stringify(response.data, null, 2),
      );

      return response.data;
    } catch (error: any) {
      console.error('Error fetching account details from Unipile:', error);
      if (error.response?.status === 404) {
        throw new Error(`Account ${accountId} not found in Unipile`);
      }
      throw new Error(
        error.response?.data?.message ||
          error.message ||
          'Failed to fetch account details from Unipile',
      );
    }
  }

  /**
   * Fetch all Unipile data for an account (for admin testing)
   * Gets account details, messages, connections, etc.
   */
  async fetchAllUnipileData(accountId: string) {
    if (!unipileConfig.enabled) {
      throw new Error('Unipile is not configured');
    }

    let apiUrl = unipileConfig.dsn;
    const apiKey = unipileConfig.accessToken;

    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, '');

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
        const accountResponse = await axios.get(`${apiUrl}/api/v1/accounts/${accountId}`, {
          headers: {
            'X-API-KEY': apiKey,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
        });
        data.account = accountResponse.data;
      } catch (error: any) {
        data.errors.push({ endpoint: 'account', error: error.message });
      }

      // 2. Get messages (if endpoint exists)
      try {
        const messagesResponse = await axios.get(
          `${apiUrl}/api/v1/accounts/${accountId}/messages`,
          {
            headers: {
              'X-API-KEY': apiKey,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
          },
        );
        data.messages = messagesResponse.data;
      } catch (error: any) {
        // Messages endpoint might not exist, that's okay
        data.errors.push({ endpoint: 'messages', error: error.message });
      }

      // 3. Get connections (if endpoint exists)
      try {
        const connectionsResponse = await axios.get(
          `${apiUrl}/api/v1/accounts/${accountId}/connections`,
          {
            headers: {
              'X-API-KEY': apiKey,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
          },
        );
        data.connections = connectionsResponse.data;
      } catch (error: any) {
        // Connections endpoint might not exist, that's okay
        data.errors.push({ endpoint: 'connections', error: error.message });
      }

      // 4. Get profile (if endpoint exists)
      try {
        const profileResponse = await axios.get(`${apiUrl}/api/v1/accounts/${accountId}/profile`, {
          headers: {
            'X-API-KEY': apiKey,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
        });
        data.profile = profileResponse.data;
      } catch (error: any) {
        // Profile endpoint might not exist, that's okay
        data.errors.push({ endpoint: 'profile', error: error.message });
      }

      return data;
    } catch (error: any) {
      console.error('Error fetching Unipile data:', error);
      throw new Error(
        error.response?.data?.message || error.message || 'Failed to fetch Unipile data',
      );
    }
  }

  /**
   * Handle success callback from frontend after LinkedIn auth
   * @param accountId - Unipile account ID from redirect
   * @param userId - Authenticated user ID
   */
  async handleSuccessCallback(
    accountId: string,
    userId: string,
  ): Promise<{
    success: boolean;
    account: any;
    unipileDetails?: any; // <-- ADD THIS
    message: string;
  }> {
    if (!accountId || !userId) {
      throw new Error('Account ID and User ID are required');
    }

    console.log('[handleSuccessCallback] Starting with:', { accountId, userId });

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
      console.log('[handleSuccessCallback] Admin user detected:', admin.id);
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
            },
          },
        },
      });

      if (!user) {
        console.error('[handleSuccessCallback] User not found in database:', userId);
        const allUsers = await prisma.user.findMany({
          take: 5,
          select: { id: true, email: true },
        });
        console.error('[handleSuccessCallback] Available users (sample):', allUsers);
        throw new Error(`User ${userId} not found in database. Please login again.`);
      }

      if (!user.tenantId) {
        console.error('[handleSuccessCallback] User has no tenant:', { userId, email: user.email });
        throw new Error(`User ${user.email} has no tenant associated. Please contact support.`);
      }

      tenantId = user.tenantId;
      userEmail = user.email;
    }

    // tenantId is now determined (either from admin system tenant or user's tenant)

    console.log('[handleSuccessCallback] User/Admin found:', {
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
    let accountType: string = 'SALES_NAVIGATOR';

    try {
      accountDetails = await this.fetchAccountDetailsFromUnipile(accountId);
      console.log('[handleSuccessCallback] Account details fetched:', accountDetails);

      // Extract profile information from Unipile response
      if (accountDetails) {
        profileName = accountDetails.name || accountDetails.profileName || accountDetails.username;
        profileUrl = accountDetails.profileUrl || accountDetails.url;
        avatarUrl = accountDetails.avatarUrl || accountDetails.avatar || accountDetails.picture;

        // Determine account type if available
        if (accountDetails.accountType) {
          accountType = accountDetails.accountType;
        } else if (accountDetails.type) {
          accountType = accountDetails.type;
        }
      }
    } catch (error: any) {
      console.warn(
        '[handleSuccessCallback] Could not fetch account details from Unipile:',
        error.message,
      );
      // Continue with basic account creation even if details fetch fails
    }

    // Check if account already exists
    const existingAccount = await prisma.linkedInAccount.findUnique({
      where: { unipileId: accountId },
      include: { tenant: true },
    });

    console.log(
      '[handleSuccessCallback] Existing account check:',
      existingAccount ? 'Found' : 'Not found',
    );

    if (existingAccount) {
      // Check if account belongs to the same tenant
      if (existingAccount.tenantId !== tenantId) {
        throw new Error('This LinkedIn account is already connected to another organization');
      }

      // Update existing account with fetched details
      try {
        // Clean up profileName to ensure it's not "undefined" string
        const cleanProfileName =
          profileName && profileName !== 'undefined' && profileName.trim() !== ''
            ? profileName.trim()
            : existingAccount.profileName || `LinkedIn Account ${accountId.slice(0, 8)}`;

        console.log('[handleSuccessCallback] Updating account with:', {
          profileName: cleanProfileName,
          profileUrl:
            profileUrl && profileUrl !== 'undefined' ? profileUrl : existingAccount.profileUrl,
          avatarUrl: avatarUrl && avatarUrl !== 'undefined' ? avatarUrl : existingAccount.avatarUrl,
        });

        const updated = await prisma.linkedInAccount.update({
          where: { unipileId: accountId },
          data: {
            profileName: cleanProfileName,
            profileUrl:
              profileUrl && profileUrl !== 'undefined' ? profileUrl : existingAccount.profileUrl,
            avatarUrl:
              avatarUrl && avatarUrl !== 'undefined' ? avatarUrl : existingAccount.avatarUrl,
            accountType: accountType || existingAccount.accountType || 'SALES_NAVIGATOR',
            isActive: true,
            status: 'OK',
            lastSyncAt: new Date(),
          },
        });

        console.log('[handleSuccessCallback] Account updated successfully');

        return {
          success: true,
          account: updated,
          unipileDetails: accountDetails || null, // Include full Unipile data
          message: 'LinkedIn account updated successfully',
        };
      } catch (error: any) {
        console.error('[handleSuccessCallback] Error updating account:', error);
        console.error('[handleSuccessCallback] Error details:', {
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
      const cleanProfileName =
        profileName && profileName !== 'undefined' && profileName.trim() !== ''
          ? profileName.trim()
          : `LinkedIn Account ${accountId.slice(0, 8)}`;

      console.log('[handleSuccessCallback] Creating account with:', {
        unipileId: accountId,
        tenantId: tenantId,
        profileName: cleanProfileName,
        profileUrl: profileUrl || null,
        avatarUrl: avatarUrl || null,
        accountType: accountType || 'SALES_NAVIGATOR',
      });

      const newAccount = await prisma.linkedInAccount.create({
        data: {
          unipileId: accountId,
          tenantId: tenantId, // Use the tenantId we determined (user's tenant or admin system tenant)
          profileName: cleanProfileName,
          profileUrl: profileUrl && profileUrl !== 'undefined' ? profileUrl : null,
          avatarUrl: avatarUrl && avatarUrl !== 'undefined' ? avatarUrl : null,
          accountType: accountType || 'SALES_NAVIGATOR',
          isActive: true,
          status: 'OK',
          lastSyncAt: new Date(),
        },
      });

      console.log('[handleSuccessCallback] Account created successfully');

      return {
        success: true,
        account: newAccount,
        unipileDetails: accountDetails || null, // Include full Unipile data
        message: 'LinkedIn account connected successfully',
      };
    } catch (error: any) {
      console.error('[handleSuccessCallback] Error creating account:', error);
      console.error('[handleSuccessCallback] Error details:', {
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
    name: string;
  }): Promise<{
    success: boolean;
    status: string;
    account: any;
    message: string;
    unipileDetails?: any; // <-- ADD THIS LINE
  }> {
    const { status, account_id, name: userId } = callbackData;

    if (!userId || !account_id) {
      throw new Error('Missing required fields in callback: userId or account_id');
    }

    // Find user or admin to get tenantId
    // First check if it's an admin
    const admin = await prisma.admin.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });

    let tenantId: string;

    if (admin) {
      console.log('[handleAuthCallback] Admin user detected in webhook:', admin.id);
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

    console.log('💾 [handleAuthCallback] Saving user account mapping:', {
      userId,
      account_id,
      status,
      tenantId,
      isAdmin: !!admin,
    });

    console.log('✅ [handleAuthCallback] User/Admin found:', {
      userId,
      tenantId,
      isAdmin: !!admin,
    });

    // Fetch account details from Unipile
    let accountDetails: any = null;
    let profileName: string | undefined;
    let profileUrl: string | undefined;
    let avatarUrl: string | undefined;
    let accountType: string = 'SALES_NAVIGATOR';

    try {
      console.log('[handleAuthCallback] Fetching account details from Unipile for:', account_id);
      accountDetails = await this.fetchAccountDetailsFromUnipile(account_id);
      console.log(
        '[handleAuthCallback] Raw Unipile response:',
        JSON.stringify(accountDetails, null, 2),
      );

      if (accountDetails) {
        // Try multiple possible field names
        profileName =
          accountDetails.name ||
          accountDetails.profileName ||
          accountDetails.username ||
          accountDetails.displayName ||
          accountDetails.full_name ||
          (accountDetails.first_name && accountDetails.last_name)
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

        accountType =
          accountDetails.accountType ||
          accountDetails.account_type ||
          accountDetails.type ||
          'SALES_NAVIGATOR';

        console.log('[handleAuthCallback] Extracted values:', {
          profileName,
          profileUrl,
          avatarUrl,
          accountType,
        });
      }
    } catch (error: any) {
      console.error(
        '[handleAuthCallback] Could not fetch account details from Unipile:',
        error.message,
      );
      console.error('[handleAuthCallback] Error response:', error.response?.data);
    }

    // Ensure we have at least a basic profile name
    if (!profileName || profileName === 'undefined') {
      profileName = `LinkedIn Account ${account_id.slice(0, 8)}`;
      console.log('[handleAuthCallback] Using fallback profile name:', profileName);
    }

    // Check if account already exists in database
    const existingAccount = await prisma.linkedInAccount.findUnique({
      where: { unipileId: account_id },
      include: { tenant: true },
    });

    if (existingAccount) {
      console.log('🔄 [handleAuthCallback] Account already exists, updating...');

      // Check if account belongs to the same tenant
      if (existingAccount.tenantId !== tenantId) {
        throw new Error('This LinkedIn account is already connected to another organization');
      }

      // Clean up profileName to ensure it's not "undefined" string
      const cleanProfileName =
        profileName && profileName !== 'undefined' && profileName.trim() !== ''
          ? profileName.trim()
          : existingAccount.profileName || `LinkedIn Account ${account_id.slice(0, 8)}`;

      // Update existing account with latest Unipile data
      const updated = await prisma.linkedInAccount.update({
        where: { unipileId: account_id },
        data: {
          profileName: cleanProfileName,
          profileUrl:
            profileUrl && profileUrl !== 'undefined' ? profileUrl : existingAccount.profileUrl,
          avatarUrl: avatarUrl && avatarUrl !== 'undefined' ? avatarUrl : existingAccount.avatarUrl,
          accountType: accountType || existingAccount.accountType,
          isActive: status === 'CREATION_SUCCESS' || status === 'RECONNECTED',
          status: status === 'CREATION_SUCCESS' || status === 'RECONNECTED' ? 'OK' : 'CREDENTIALS',
          lastSyncAt: new Date(),
        },
      });

      console.log('✅ [handleAuthCallback] Account updated in database:', {
        accountId: updated.id,
        unipileId: updated.unipileId,
        profileName: updated.profileName,
      });

      return {
        success: true,
        status,
        account: updated,
        message: status === 'RECONNECTED' ? 'Account reconnected' : 'Account updated',
      };
    }

    // Create new account - Save userId → LinkedIn account_id mapping
    console.log('💾 [handleAuthCallback] Creating new account in database...');

    // Clean up profileName to ensure it's not "undefined" string
    const cleanProfileName =
      profileName && profileName !== 'undefined' && profileName.trim() !== ''
        ? profileName.trim()
        : `LinkedIn Account ${account_id.slice(0, 8)}`;

    console.log('📝 [handleAuthCallback] Account data to save:', {
      unipileId: account_id,
      tenantId: tenantId, // Use determined tenantId (user's tenant or admin system tenant)
      profileName: cleanProfileName,
      profileUrl: profileUrl && profileUrl !== 'undefined' ? profileUrl : null,
      avatarUrl: avatarUrl && avatarUrl !== 'undefined' ? avatarUrl : null,
      accountType: accountType,
      status: status === 'CREATION_SUCCESS' ? 'OK' : 'CREDENTIALS',
    });

    const newAccount = await prisma.linkedInAccount.create({
      data: {
        unipileId: account_id, // Unipile account ID
        tenantId: tenantId, // Link to user's organization or admin system tenant
        profileName: cleanProfileName,
        profileUrl: profileUrl && profileUrl !== 'undefined' ? profileUrl : null,
        avatarUrl: avatarUrl && avatarUrl !== 'undefined' ? avatarUrl : null,
        accountType: accountType,
        isActive: status === 'CREATION_SUCCESS',
        status: status === 'CREATION_SUCCESS' ? 'OK' : 'CREDENTIALS',
        lastSyncAt: new Date(),
      },
    });

    console.log('✅ [handleAuthCallback] Account saved to database successfully:', {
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
      message: 'LinkedIn account connected successfully and saved to database',
    };
  }
}

export const linkedinService = new LinkedInService();
