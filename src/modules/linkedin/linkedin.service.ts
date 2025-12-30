import { prisma } from '../../db/prisma/client.js';
import { unipile, unipileConfig } from '../../config/unipile.js';
import type { ConnectLinkedInInput } from './linkedin.validation.js';
import axios from 'axios';
import { detectAccountTypeFromFeatures, type AccountType } from '../../config/linkedin-limits.js';

class LinkedInService {
  /**
   * Build LinkedIn Sales Navigator search URL from filters
   * Unipile requires the actual Sales Navigator URL, not individual parameters
   *
   * IMPORTANT: LinkedIn Sales Navigator requires URNs (Uniform Resource Names) for:
   * - Location: Must be in format "urn:li:geo:103644278" (not location names like "New York")
   * - Industry: Must be in format "urn:li:fsd_industry:4" (not industry names like "Technology")
   *
   * If invalid formats are provided, they will be skipped with a warning.
   *
   * We try multiple URL formats to find one that works with Unipile's API.
   */
  private buildSalesNavSearchUrl(filters: {
    keywords?: string;
    location?: string;
    industry?: string;
    company_size?: string;
    limit?: number;
    offset?: number;
  }): string {
    const baseUrl = 'https://www.linkedin.com/sales/search/people';

    const queryParts: string[] = [];

    // Keywords
    if (filters.keywords) {
      queryParts.push(`keywords:${filters.keywords}`);
    }

    // Location (URN only)
    if (filters.location?.startsWith('urn:li:geo:')) {
      queryParts.push(`geoUrn:${filters.location}`);
    }

    // Industry (URN only)
    if (
      filters.industry?.startsWith('urn:li:fsd_industry:') ||
      filters.industry?.startsWith('urn:li:industry:')
    ) {
      queryParts.push(`industry:${filters.industry}`);
    }

    // Company size
    if (filters.company_size) {
      queryParts.push(`companySize:${filters.company_size}`);
    }

    // ❗ REQUIRED
    if (queryParts.length === 0) {
      throw new Error('At least one valid Sales Navigator filter is required');
    }

    // ✅ THIS WAS MISSING
    const queryString = queryParts.join(' AND ');

    const limit = filters.limit ?? 25;
    const offset = filters.offset ?? 0;

    return `${baseUrl}?query=(${encodeURIComponent(queryString)})&count=${limit}&start=${offset}`;
  }

  /**
   * 👥 Get Mutual Connections (Followed ∩ Followers)
   */
  // In linkedin.service.ts - Updated getMutualConnections method

  /**
   * 👥 Get Mutual Connections (Followed ∩ Followers)
   * Note: This endpoint may not be available in all Unipile plans
   */
  async getMutualConnections(data: { tenantId: string }) {
    const account = await prisma.linkedInAccount.findFirst({
      where: {
        tenantId: data.tenantId,
        isActive: true,
        status: 'OK',
      },
      orderBy: { lastSyncAt: 'desc' },
    });

    if (!account?.unipileId) {
      throw new Error('No active LinkedIn account found');
    }

    let apiUrl = unipileConfig.dsn;
    if (!apiUrl.startsWith('http')) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, '');

    const headers = {
      'X-API-KEY': unipileConfig.accessToken,
      Accept: 'application/json',
    };

    try {
      // Try the connections endpoint instead
      console.log('[getMutualConnections] Fetching connections for account:', account.unipileId);

      const response = await axios.get(`${apiUrl}/api/v1/linkedin/connections`, {
        headers,
        params: {
          account_id: account.unipileId,
          limit: 100,
        },
        timeout: 30000,
      });

      const connections = response.data?.items || response.data?.data || response.data || [];

      console.log('[getMutualConnections] ✅ Found', connections.length, 'connections');

      return {
        total: connections.length,
        connections: connections,
      };
    } catch (error: any) {
      console.error('[getMutualConnections] Error:', {
        status: error.response?.status,
        statusText: error.response?.statusText,
        data: error.response?.data,
        message: error.message,
      });

      // If the endpoint doesn't exist, provide a helpful error
      if (error.response?.status === 404) {
        throw new Error(
          'LinkedIn connections endpoint not available. This feature may not be included in your Unipile plan.',
        );
      }

      if (error.response?.status === 422) {
        throw new Error(
          'Unable to fetch LinkedIn connections. This endpoint may not be available for your account type. ' +
            'Note: Fetching followers/followed lists requires LinkedIn Premium or Sales Navigator.',
        );
      }

      throw new Error(
        error.response?.data?.message ||
          error.response?.data?.detail ||
          error.message ||
          'Failed to fetch LinkedIn connections',
      );
    }
  }

  /**
   * Search LinkedIn / Sales Navigator Leads
   * CORRECT FORMAT: POST with account_id as query param and url in body
   */
  async searchLeads(filters: {
    tenantId: string;
    keywords?: string;
    location?: string;
    industry?: string;
    company_size?: string;
    limit?: number;
    offset?: number;
  }) {
    console.log('[searchLeads] ====== START ======');

    const account = await prisma.linkedInAccount.findFirst({
      where: {
        tenantId: filters.tenantId,
        isActive: true,
        accountType: 'SALES_NAVIGATOR',
        status: 'OK',
      },
      orderBy: { lastSyncAt: 'desc' },
    });

    if (!account?.unipileId) {
      throw new Error('No active Sales Navigator account found.');
    }

    console.log('[searchLeads] Using account:', {
      id: account.id,
      unipileId: account.unipileId,
      profileName: account.profileName,
    });

    // Build base URL
    let apiUrl = unipileConfig.dsn;
    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, '');

    // Try multiple Unipile endpoints and request formats
    // Format 1: Try with Sales Navigator URL (original approach)
    const limit = filters.limit ?? 25;
    const offset = filters.offset ?? 0;

    const salesNavUrl = this.buildSalesNavSearchUrl({
      ...filters,
      limit,
      offset,
    });
    console.log('[searchLeads] Sales Nav URL:', salesNavUrl);
    console.log('[searchLeads] Filters used:', filters);

    // Build search parameters as JSON (alternative approach)
    const searchParams: any = {
      keywords: filters.keywords,
    };
    if (filters.location && filters.location.startsWith('urn:li:geo:')) {
      searchParams.location = filters.location;
    }
    if (
      filters.industry &&
      (filters.industry.startsWith('urn:li:fsd_industry:') ||
        filters.industry.startsWith('urn:li:industry:'))
    ) {
      searchParams.industry = filters.industry;
    }
    if (filters.company_size) {
      searchParams.company_size = filters.company_size;
    }
    searchParams.limit = limit;
    searchParams.offset = offset;

    // Try multiple endpoints and request formats
    // Prioritize the working format first
    const endpointsToTry = [
      // Format 1: URL-based search with query format (THIS IS THE WORKING FORMAT)
      {
        url: `${apiUrl}/api/v1/linkedin/search?account_id=${account.unipileId}`,
        body: { url: salesNavUrl },
        description: 'URL-based search (query format) - PRIMARY',
      },
      // Fallback formats (in case the primary fails)
      {
        url: `${apiUrl}/api/v1/linkedin/search`,
        body: { account_id: account.unipileId, url: salesNavUrl },
        description: 'URL-based search (body param)',
      },
      // Format 2: Direct search with JSON parameters
      {
        url: `${apiUrl}/api/v1/accounts/${account.unipileId}/search/people`,
        body: { account_id: account.unipileId, ...searchParams },
        description: 'Direct search with JSON params',
      },
      {
        url: `${apiUrl}/api/v1/accounts/${account.unipileId}/sales-navigator/search`,
        body: { account_id: account.unipileId, ...searchParams },
        description: 'Sales Navigator search endpoint',
      },
      {
        url: `${apiUrl}/api/v1/accounts/${account.unipileId}/people/search`,
        body: { account_id: account.unipileId, ...searchParams },
        description: 'People search endpoint',
      },
    ];

    let lastError: any = null;

    for (const endpoint of endpointsToTry) {
      console.log(`[searchLeads] Trying endpoint: ${endpoint.description}`, {
        url: endpoint.url,
        body: endpoint.body,
        bodyKeys: Object.keys(endpoint.body),
      });

      try {
        const response = await axios.post(endpoint.url, endpoint.body, {
          headers: {
            'X-API-KEY': unipileConfig.accessToken,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          timeout: 60000, // 60 seconds - Sales Nav searches can be slow
        });

        console.log(`[searchLeads] ✅ SUCCESS with ${endpoint.description}!`, {
          status: response.status,
          dataKeys: Object.keys(response.data || {}),
        });

        // Parse response
        let results = response.data;

        if (response.data?.items) {
          results = response.data.items;
        } else if (response.data?.data) {
          results = response.data.data;
        } else if (response.data?.results) {
          results = response.data.results;
        } else if (response.data?.people) {
          results = response.data.people;
        }

        if (!Array.isArray(results)) {
          results = results ? [results] : [];
        }

        // Apply limit if specified
        if (filters.limit && results.length > filters.limit) {
          results = results.slice(0, filters.limit);
        }

        console.log('[searchLeads] ✅ Found', results.length, 'results');
        console.log('[searchLeads] ====== END ======');

        return {
          success: true,
          results,
          total: results.length,
          limit,
          offset,
          nextOffset: offset + results.length,
          hasMore: results.length === limit,
          account: {
            id: account.id,
            profileName: account.profileName,
          },
        };
      } catch (error: any) {
        console.warn(`[searchLeads] ⚠️ ${endpoint.description} failed:`, {
          status: error.response?.status,
          statusText: error.response?.statusText,
          message: error.message,
        });

        lastError = error;
        // Continue to next endpoint
        continue;
      }
    }

    // If we get here, all endpoints failed
    console.error('[searchLeads] ❌ All endpoints failed');

    if (lastError) {
      const error = lastError;
      console.error('[searchLeads] ❌ Last error details:', {
        status: error.response?.status,
        statusText: error.response?.statusText,
        data: error.response?.data,
        message: error.message,
      });

      if (error.response?.status === 400) {
        const errorMsg =
          error.response?.data?.detail || error.response?.data?.message || 'Invalid request';

        // Provide more helpful error message for malformed requests
        if (errorMsg.includes('rejected by the provider') || errorMsg.includes('malformed')) {
          throw new Error(
            `Bad Request: ${errorMsg}\n\n` +
              `LinkedIn Sales Navigator requires URNs (Uniform Resource Names) for location and industry filters.\n` +
              `- Location must be in format: "urn:li:geo:103644278" (not location names like "New York")\n` +
              `- Industry must be in format: "urn:li:fsd_industry:4" (not industry names like "Technology")\n` +
              `To find URNs: Use LinkedIn Sales Navigator web interface and inspect the URL when applying filters.`,
          );
        }

        throw new Error(`Bad Request: ${errorMsg}`);
      }

      if (error.response?.status === 401) {
        throw new Error('Authentication failed. Please reconnect your LinkedIn account.');
      }

      if (error.response?.status === 403) {
        throw new Error(
          'Access denied. Please verify your Sales Navigator subscription is active.',
        );
      }

      if (error.response?.status === 404) {
        throw new Error(
          'Search endpoint not found. Tried multiple endpoints but none are available.\n\n' +
            'Possible reasons:\n' +
            '1. Profile search may not be available in your Unipile plan\n' +
            '2. The endpoint structure may have changed\n' +
            '3. Sales Navigator search may require a different endpoint\n\n' +
            'Please check Unipile API documentation or contact Unipile support for the correct endpoint.',
        );
      }

      if (
        error.response?.status === 400 &&
        error.response?.data?.detail?.includes('rejected by the provider')
      ) {
        throw new Error(
          'LinkedIn rejected the search request.\n\n' +
            'The `/api/v1/linkedin/search` endpoint exists but LinkedIn is rejecting the request format.\n' +
            'This could mean:\n' +
            '1. The Sales Navigator URL format is incorrect\n' +
            '2. The endpoint expects a different request structure\n' +
            '3. Your account may not have proper Sales Navigator permissions\n\n' +
            'Tried multiple URL formats but all were rejected. ' +
            'Please check Unipile API documentation for the correct request format for Sales Navigator searches.',
        );
      }

      throw new Error(
        error.response?.data?.message ||
          error.response?.data?.detail ||
          error.message ||
          'LinkedIn search failed. All endpoints were tried but none succeeded.',
      );
    }

    // Fallback error if no lastError
    throw new Error(
      'LinkedIn search failed. Tried multiple endpoints but all failed. ' +
        'Please verify your Sales Navigator account is active and has proper permissions.',
    );
  }

  async sendInvitation(data: { tenantId: string; linkedinProfileId: string; message?: string }) {
    const account = await prisma.linkedInAccount.findFirst({
      where: { tenantId: data.tenantId, isActive: true },
    });

    if (!account?.unipileId) {
      throw new Error('No active LinkedIn account found');
    }

    let apiUrl = unipileConfig.dsn;

    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }

    apiUrl = apiUrl.replace(/\/$/, '');
    const fullUrl = `${apiUrl}/api/v1/linkedin/invite`;

    const response = await axios.post(
      fullUrl,
      {
        account_id: account.unipileId,
        profile_id: data.linkedinProfileId,
        message: data.message,
      },
      {
        headers: {
          'X-API-KEY': unipileConfig.accessToken,
          'Content-Type': 'application/json',
        },
      },
    );

    return response.data;
  }

  async sendMessage(data: { tenantId: string; conversationId: string; text: string }) {
    const account = await prisma.linkedInAccount.findFirst({
      where: { tenantId: data.tenantId, isActive: true },
    });

    if (!account?.unipileId) {
      throw new Error('No active LinkedIn account found');
    }

    let apiUrl = unipileConfig.dsn;

    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }

    apiUrl = apiUrl.replace(/\/$/, '');
    const fullUrl = `${apiUrl}/api/v1/linkedin/message`;

    const response = await axios.post(
      fullUrl,
      {
        account_id: account.unipileId,
        conversation_id: data.conversationId,
        text: data.text,
      },
      {
        headers: {
          'X-API-KEY': unipileConfig.accessToken,
          'Content-Type': 'application/json',
        },
      },
    );

    return response.data;
  }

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
        ownerId: adminId,
        subscriptionStatus: 'ACTIVE',
        subscriptionTier: 'ENTERPRISE',
      },
    });

    console.log('[getOrCreateAdminTenant] Created admin tenant:', newTenant.id);
    return newTenant.id;
  }

  /**
   * Detect LinkedIn account type from Unipile account details
   */
  private detectAccountType(accountDetails: any): AccountType {
    console.log('[detectAccountType] Analyzing account details...');

    if (!accountDetails) {
      console.log('[detectAccountType] No account details provided, defaulting to BASIC');
      return 'BASIC';
    }

    const premiumFeatures = accountDetails.connection_params?.im?.premiumFeatures;
    if (premiumFeatures && Array.isArray(premiumFeatures)) {
      console.log('[detectAccountType] Found premiumFeatures array:', premiumFeatures);
      const detectedType = detectAccountTypeFromFeatures(premiumFeatures);
      console.log('[detectAccountType] Detected from features:', detectedType);
      if (detectedType === 'SALES_NAVIGATOR') {
        console.log('[detectAccountType] ✅ SALES_NAVIGATOR DETECTED from premiumFeatures!');
      }
      return detectedType;
    }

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
      features.some((f: string) => f.includes('sales_navigator')),
    ];

    if (salesNavIndicators.some((indicator) => indicator === true)) {
      console.log('[detectAccountType] Detected SALES_NAVIGATOR from indicators');
      return 'SALES_NAVIGATOR';
    }

    const premiumIndicators = [
      accountDetails.premium_type === 'PREMIUM',
      accountDetails.account_type === 'PREMIUM',
      accountDetails.is_premium === true,
      accountDetails.subscription?.toLowerCase().includes('premium'),
    ];

    if (premiumIndicators.some((indicator) => indicator === true)) {
      console.log('[detectAccountType] Detected PREMIUM from indicators');
      return 'PREMIUM';
    }

    console.log(
      '[detectAccountType] No clear indicators found, defaulting to SALES_NAVIGATOR for safety',
    );
    return 'SALES_NAVIGATOR';
  }

  async updateAccountType(accountId: string, accountType: AccountType): Promise<any> {
    console.log(`[updateAccountType] Updating account ${accountId} to ${accountType}`);

    let account = await prisma.linkedInAccount.findUnique({
      where: { id: accountId },
    });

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
      throw new Error(
        'Unipile client is not configured. Please check UNIPILE_DSN and UNIPILE_ACCESS_TOKEN environment variables.',
      );
    }

    try {
      const linked = await unipile.account.connectLinkedin({
        username,
        password,
      });

      if (!linked?.account_id) {
        throw new Error('Failed to connect LinkedIn account: No account ID returned');
      }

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
      await prisma.webhookEvent.create({
        data: {
          source: 'UNIPILE',
          type: event.type || 'unknown',
          payload: event as any,
          processed: false,
        },
      });

      if (event.provider === 'linkedin' || event.type?.includes('linkedin')) {
        console.log('LinkedIn Webhook Event:', {
          type: event.type,
          accountId: event.account_id,
          timestamp: new Date().toISOString(),
        });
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
    console.log(`[getTenantLinkedInAccounts] Querying accounts for tenantId: ${tenantId}`);

    const accounts = await prisma.linkedInAccount.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
    });

    console.log(`[getTenantLinkedInAccounts] Found ${accounts.length} accounts`);
    return accounts;
  }

  async getUserLinkedInAccounts(
    userId: string,
    isAdmin: boolean = false,
    tenantId: string | null = null,
  ) {
    console.log(
      `[getUserLinkedInAccounts] Called with userId: ${userId}, isAdmin: ${isAdmin}, tenantId: ${tenantId}`,
    );

    if (tenantId) {
      console.log(`[getUserLinkedInAccounts] Using provided tenantId: ${tenantId}`);
      return this.getTenantLinkedInAccounts(tenantId);
    }

    if (isAdmin) {
      console.log(`[getUserLinkedInAccounts] Admin user, getting/creating admin tenant`);
      const adminTenantId = await this.getOrCreateAdminTenant(userId);
      console.log(`[getUserLinkedInAccounts] Admin tenantId: ${adminTenantId}`);
      return this.getTenantLinkedInAccounts(adminTenantId);
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { tenantId: true, email: true },
    });

    if (!user) {
      console.error(`[getUserLinkedInAccounts] User ${userId} not found in database`);
      return [];
    }

    if (!user.tenantId) {
      console.error(`[getUserLinkedInAccounts] User ${userId} has no tenantId`);
      return [];
    }

    return this.getTenantLinkedInAccounts(user.tenantId);
  }

  async getUserLinkedInAccountsWithDetails(
    userId: string,
    isAdmin: boolean = false,
    tenantId: string | null = null,
  ) {
    const accounts = await this.getUserLinkedInAccounts(userId, isAdmin, tenantId);

    const accountsWithDetails = await Promise.allSettled(
      accounts.map(async (account) => {
        if (!account.unipileId) {
          return {
            ...account,
            unipileDetails: null,
            fetchError: 'Account has no unipileId',
          };
        }

        try {
          const unipileDetails = await this.fetchAccountDetailsFromUnipile(account.unipileId);

          if (unipileDetails) {
            const detectedAccountType = this.detectAccountType(unipileDetails);

            const updated = await prisma.linkedInAccount.update({
              where: { id: account.id },
              data: {
                profileName:
                  unipileDetails.name || unipileDetails.profileName || account.profileName,
                profileUrl: unipileDetails.profileUrl || unipileDetails.url || account.profileUrl,
                avatarUrl: unipileDetails.avatarUrl || unipileDetails.avatar || account.avatarUrl,
                accountType: detectedAccountType,
                lastSyncAt: new Date(),
              },
            });

            return {
              ...updated,
              unipileDetails,
            };
          }

          return {
            ...account,
            unipileDetails: null,
          };
        } catch (error: any) {
          return {
            ...account,
            unipileDetails: null,
            fetchError: error.message,
          };
        }
      }),
    );

    const results = accountsWithDetails
      .map((result, index) => {
        if (result.status === 'fulfilled') {
          return result.value;
        }
        const account = accounts[index];
        return {
          ...account,
          unipileDetails: null,
          fetchError: result.reason?.message || 'Unknown error',
        };
      })
      .filter(Boolean);

    return results;
  }

  async generateHostedAuthLink(
    userId: string,
    tenantId: string,
    type: 'create' | 'reconnect' = 'create',
    accountId?: string,
  ) {
    if (!unipileConfig.enabled) {
      throw new Error('Unipile is not configured.');
    }

    let apiUrl = unipileConfig.dsn;
    const apiKey = unipileConfig.accessToken;
    const baseUrl = process.env.API_BASE_URL || 'http://localhost:8000';

    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, '');

    const expiresOn = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const notifyUrl = `${baseUrl}/api/v1/unipile/auth/callback`;

    const payload: any = {
      type,
      providers: ['LINKEDIN'],
      api_url: apiUrl,
      expiresOn,
      notify_url: notifyUrl,
      name: userId,
    };

    if (type === 'reconnect' && accountId) {
      payload.reconnect_account = accountId;
    }

    try {
      const requestUrl = `${apiUrl}/api/v1/hosted/accounts/link`;

      const response = await axios.post(requestUrl, payload, {
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
      });

      if (!response.data?.url) {
        throw new Error('Invalid response from Unipile API: Missing URL');
      }

      return {
        url: response.data.url,
        expiresAt: expiresOn,
        type,
      };
    } catch (error: any) {
      console.error('[LinkedIn Auth] Error:', error);
      throw new Error(
        error.response?.data?.message || error.message || 'Failed to generate hosted auth link',
      );
    }
  }

  async fetchAccountDetailsFromUnipile(accountId: string) {
    if (!unipileConfig.enabled) {
      throw new Error('Unipile is not configured');
    }

    let apiUrl = unipileConfig.dsn;
    const apiKey = unipileConfig.accessToken;

    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, '');

    try {
      const response = await axios.get(`${apiUrl}/api/v1/accounts/${accountId}`, {
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
      });

      return response.data;
    } catch (error: any) {
      console.error('Error fetching account details from Unipile:', error);
      if (error.response?.status === 404) {
        throw new Error(`Account ${accountId} not found in Unipile`);
      }
      throw new Error(
        error.response?.data?.message || error.message || 'Failed to fetch account details',
      );
    }
  }

  async fetchAllUnipileAccounts() {
    if (!unipileConfig.enabled) {
      throw new Error('Unipile is not configured');
    }

    let apiUrl = unipileConfig.dsn;
    const apiKey = unipileConfig.accessToken;

    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, '');

    try {
      const fullUrl = `${apiUrl}/api/v1/accounts`;
      const response = await axios.get(fullUrl, {
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        timeout: 10000,
      });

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

      return accounts;
    } catch (error: any) {
      console.error('[fetchAllUnipileAccounts] Error:', error.message);
      throw new Error(error.response?.data?.message || error.message || 'Failed to fetch accounts');
    }
  }

  async verifyTenantExists(tenantId: string): Promise<boolean> {
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, name: true, slug: true },
    });

    if (!tenant) {
      console.error(`[verifyTenantExists] Tenant ${tenantId} does not exist`);
      return false;
    }

    return true;
  }

  async syncAllUnipileAccounts(
    userId: string,
    isAdmin: boolean = false,
    tenantId: string | null = null,
  ) {
    let finalTenantId: string;
    if (tenantId) {
      finalTenantId = tenantId;
    } else if (isAdmin) {
      finalTenantId = await this.getOrCreateAdminTenant(userId);
    } else {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { tenantId: true, email: true },
      });
      if (!user?.tenantId) {
        throw new Error('User has no tenant associated');
      }
      finalTenantId = user.tenantId;
    }

    const tenantExists = await this.verifyTenantExists(finalTenantId);
    if (!tenantExists) {
      throw new Error(`Tenant ${finalTenantId} does not exist in database`);
    }

    const unipileAccounts = await this.fetchAllUnipileAccounts();

    const results = {
      created: 0,
      updated: 0,
      errors: [] as string[],
      accounts: [] as any[],
    };

    for (const unipileAccount of unipileAccounts) {
      try {
        const accountId = unipileAccount.id || unipileAccount.account_id;
        if (!accountId) continue;

        const existing = await prisma.linkedInAccount.findUnique({
          where: { unipileId: accountId },
        });

        const profileName =
          unipileAccount.name ||
          unipileAccount.profileName ||
          `LinkedIn Account ${accountId.slice(0, 8)}`;
        const profileUrl = unipileAccount.profileUrl || unipileAccount.url;
        const avatarUrl = unipileAccount.avatarUrl || unipileAccount.avatar;
        const accountType = this.detectAccountType(unipileAccount);
        const hasOkSource = unipileAccount.sources?.some((s: any) => s.status === 'OK');
        const status = hasOkSource ? 'OK' : 'CREDENTIALS';

        if (existing) {
          if (existing.tenantId !== finalTenantId) continue;

          const updated = await prisma.linkedInAccount.update({
            where: { unipileId: accountId },
            data: {
              profileName: profileName || existing.profileName,
              profileUrl: profileUrl || existing.profileUrl,
              avatarUrl: avatarUrl || existing.avatarUrl,
              accountType: accountType || existing.accountType,
              status: status || existing.status,
              isActive: status === 'OK',
              lastSyncAt: new Date(),
            },
          });
          results.updated++;
          results.accounts.push(updated);
        } else {
          const created = await prisma.linkedInAccount.create({
            data: {
              unipileId: accountId,
              tenantId: finalTenantId,
              profileName: profileName,
              profileUrl: profileUrl || null,
              avatarUrl: avatarUrl || null,
              accountType: accountType,
              isActive: status === 'OK',
              status: status,
              lastSyncAt: new Date(),
            },
          });
          results.created++;
          results.accounts.push(created);
        }
      } catch (error: any) {
        results.errors.push(`Failed to sync account: ${error.message}`);
      }
    }

    return results;
  }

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

    return data;
  }

  async handleSuccessCallback(accountId: string, userId: string) {
    if (!accountId || !userId) {
      throw new Error('Account ID and User ID are required');
    }

    const admin = await prisma.admin.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });

    let tenantId: string;
    let isAdmin = false;

    if (admin) {
      isAdmin = true;
      tenantId = await this.getOrCreateAdminTenant(admin.id);
    } else {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, tenantId: true },
      });

      if (!user?.tenantId) {
        throw new Error('User has no tenant associated');
      }

      tenantId = user.tenantId;
    }

    const tenantExists = await this.verifyTenantExists(tenantId);
    if (!tenantExists) {
      throw new Error(`Tenant ${tenantId} does not exist in database`);
    }

    let accountDetails: any = null;
    let profileName: string | undefined;
    let profileUrl: string | undefined;
    let avatarUrl: string | undefined;
    let accountType: string = 'BASIC';

    try {
      accountDetails = await this.fetchAccountDetailsFromUnipile(accountId);

      if (accountDetails) {
        profileName = accountDetails.name || accountDetails.profileName || accountDetails.username;
        profileUrl = accountDetails.profileUrl || accountDetails.url;
        avatarUrl = accountDetails.avatarUrl || accountDetails.avatar || accountDetails.picture;
        accountType = this.detectAccountType(accountDetails);
      }
    } catch (error: any) {
      console.warn('[handleSuccessCallback] Could not fetch account details:', error.message);
    }

    const existingAccount = await prisma.linkedInAccount.findUnique({
      where: { unipileId: accountId },
      include: { tenant: true },
    });

    if (existingAccount) {
      if (existingAccount.tenantId !== tenantId) {
        throw new Error('This LinkedIn account is already connected to another organization');
      }

      const cleanProfileName =
        profileName && profileName !== 'undefined' && profileName.trim() !== ''
          ? profileName.trim()
          : existingAccount.profileName || `LinkedIn Account ${accountId.slice(0, 8)}`;

      const updated = await prisma.linkedInAccount.update({
        where: { unipileId: accountId },
        data: {
          profileName: cleanProfileName,
          profileUrl:
            profileUrl && profileUrl !== 'undefined' ? profileUrl : existingAccount.profileUrl,
          avatarUrl: avatarUrl && avatarUrl !== 'undefined' ? avatarUrl : existingAccount.avatarUrl,
          accountType: accountType || existingAccount.accountType || 'BASIC',
          isActive: true,
          status: 'OK',
          lastSyncAt: new Date(),
        },
      });

      return {
        success: true,
        account: updated,
        unipileDetails: accountDetails || null,
        message: 'LinkedIn account updated successfully',
      };
    }

    const cleanProfileName =
      profileName && profileName !== 'undefined' && profileName.trim() !== ''
        ? profileName.trim()
        : `LinkedIn Account ${accountId.slice(0, 8)}`;

    const newAccount = await prisma.linkedInAccount.create({
      data: {
        unipileId: accountId,
        tenantId: tenantId,
        profileName: cleanProfileName,
        profileUrl: profileUrl && profileUrl !== 'undefined' ? profileUrl : null,
        avatarUrl: avatarUrl && avatarUrl !== 'undefined' ? avatarUrl : null,
        accountType: accountType || 'BASIC',
        isActive: true,
        status: 'OK',
        lastSyncAt: new Date(),
      },
    });

    return {
      success: true,
      account: newAccount,
      unipileDetails: accountDetails || null,
      message: 'LinkedIn account connected successfully',
    };
  }

  async handleAuthCallback(callbackData: {
    status: string;
    account_id: string;
    name: string;
  }): Promise<any> {
    const { status, account_id, name: userId } = callbackData;

    if (!userId || !account_id) {
      throw new Error('Missing required fields in callback');
    }

    const admin = await prisma.admin.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });

    let tenantId: string;

    if (admin) {
      tenantId = await this.getOrCreateAdminTenant(admin.id);
    } else {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { tenantId: true, email: true },
      });

      if (!user?.tenantId) {
        throw new Error('User has no tenant associated');
      }

      tenantId = user.tenantId;
    }

    const tenantExists = await this.verifyTenantExists(tenantId);
    if (!tenantExists) {
      throw new Error(`Tenant ${tenantId} does not exist in database`);
    }

    let accountDetails: any = null;
    let profileName: string | undefined;
    let profileUrl: string | undefined;
    let avatarUrl: string | undefined;
    let accountType: string = 'BASIC';

    try {
      accountDetails = await this.fetchAccountDetailsFromUnipile(account_id);

      if (accountDetails) {
        profileName = accountDetails.name || accountDetails.profileName || accountDetails.username;
        profileUrl = accountDetails.profileUrl || accountDetails.url;
        avatarUrl = accountDetails.avatarUrl || accountDetails.avatar || accountDetails.picture;
        accountType = this.detectAccountType(accountDetails);
      }
    } catch (error: any) {
      console.error('[handleAuthCallback] Could not fetch account details:', error.message);
    }

    if (!profileName || profileName === 'undefined') {
      profileName = `LinkedIn Account ${account_id.slice(0, 8)}`;
    }

    let existingAccount = await prisma.linkedInAccount.findUnique({
      where: { unipileId: account_id },
      include: { tenant: true },
    });

    if (existingAccount) {
      if (existingAccount.tenantId !== tenantId) {
        throw new Error('This LinkedIn account is already connected to another organization');
      }

      const cleanProfileName =
        profileName && profileName !== 'undefined' && profileName.trim() !== ''
          ? profileName.trim()
          : existingAccount.profileName || `LinkedIn Account ${account_id.slice(0, 8)}`;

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

      return {
        success: true,
        status,
        account: updated,
        message: status === 'RECONNECTED' ? 'Account reconnected' : 'Account updated',
      };
    }

    const cleanProfileName =
      profileName && profileName !== 'undefined' && profileName.trim() !== ''
        ? profileName.trim()
        : `LinkedIn Account ${account_id.slice(0, 8)}`;

    const newAccount = await prisma.linkedInAccount.create({
      data: {
        unipileId: account_id,
        tenantId: tenantId,
        profileName: cleanProfileName,
        profileUrl: profileUrl && profileUrl !== 'undefined' ? profileUrl : null,
        avatarUrl: avatarUrl && avatarUrl !== 'undefined' ? avatarUrl : null,
        accountType: accountType,
        isActive: status === 'CREATION_SUCCESS',
        status: status === 'CREATION_SUCCESS' ? 'OK' : 'CREDENTIALS',
        lastSyncAt: new Date(),
      },
    });

    return {
      success: true,
      status,
      account: newAccount,
      unipileDetails: accountDetails || null,
      message: 'LinkedIn account connected successfully',
    };
  }
}

export const linkedinService = new LinkedInService();
