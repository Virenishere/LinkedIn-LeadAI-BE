import { prisma, withRetry } from '../../db/prisma/client.js';
import { unipile, unipileConfig } from '../../config/unipile.js';
import type { ConnectLinkedInInput } from './linkedin.validation.js';
import axios from 'axios';
import { detectAccountTypeFromFeatures, type AccountType } from '../../config/linkedin-limits.js';
import type { ProspectStatus } from '../../types/prisma.js';

class LinkedInService {
  /**
   * Build LinkedIn Sales Navigator search URL from filters
   * 
   * WORKING FORMAT (from n8n workflow):
   * POST /api/v1/linkedin/search?account_id={accountId}
   * Body: { "url": "https://www.linkedin.com/sales/search/people?savedSearchId=..." }
   *
   * The Unipile API supports passing a Sales Navigator URL directly.
   * Keywords are appended as a simple query string.
   */
  private buildSalesNavSearchUrl(filters: {
    keywords?: string;
    location?: string;
    industry?: string;
    company_size?: string;
    limit?: number;
    offset?: number;
    searchUrl?: string; // Direct Sales Navigator URL (e.g., saved search)
  }): string {
    // If a direct searchUrl is provided, use it (for saved searches)
    if (filters.searchUrl && filters.searchUrl.includes('linkedin.com/sales')) {
      console.log('[buildSalesNavSearchUrl] Using direct searchUrl:', filters.searchUrl);
      return filters.searchUrl;
    }

    const baseUrl = 'https://www.linkedin.com/sales/search/people';

    // Build keywords from all filter inputs for a simpler URL format
    const keywordParts: string[] = [];
    
    if (filters.keywords) {
      // Split comma-separated keywords and trim each one
      const keywords = filters.keywords
        .split(',')
        .map(k => k.trim())
        .filter(k => k.length > 0);
      keywordParts.push(...keywords);
    }
    
    // For location/industry, if they're not URNs, treat them as keywords
    if (filters.location) {
      if (!filters.location.startsWith('urn:li:')) {
        keywordParts.push(filters.location);
      }
    }
    
    if (filters.industry) {
      if (!filters.industry.startsWith('urn:li:')) {
        keywordParts.push(filters.industry);
      }
    }

    if (keywordParts.length === 0) {
      throw new Error('At least one search keyword is required');
    }

    // Format keywords for LinkedIn Sales Navigator
    // LinkedIn Sales Navigator has limitations on keyword search:
    // - Too many keywords can cause 400 errors
    // - Comma-separated keywords in URL cause issues
    // - Best practice: Use first 1-3 keywords for reliability
    // 
    // Strategy: Use the first keyword (most important) to avoid 400 errors
    // If user has multiple keywords, we'll use the first one
    // This is more reliable than trying to format multiple keywords
    const primaryKeyword = keywordParts[0];
    
    if (!primaryKeyword || primaryKeyword.trim().length === 0) {
      throw new Error('At least one valid keyword is required');
    }
    
    // Use only the first keyword to avoid 400 errors
    // LinkedIn Sales Navigator is more reliable with single keyword searches
    const encodedKeyword = encodeURIComponent(primaryKeyword.trim());
    
    // Log if we're dropping other keywords for debugging
    if (keywordParts.length > 1) {
      console.log(`[buildSalesNavSearchUrl] Using first keyword "${primaryKeyword}" (dropping ${keywordParts.length - 1} other keywords to avoid 400 errors)`);
    }
    
    // Simple format that works reliably with Unipile/LinkedIn
    return `${baseUrl}?query=(keywords%3A${encodedKeyword})`;
  }

  /**
   * Get comprehensive invitation history
   * Combines sent invitations from API and received invitations from webhooks
   */
  async getInvitationHistory(data: {
    tenantId: string;
    accountId?: string;
    limit?: number;
    includeAccepted?: boolean;
  }) {
    // Defensive: retry on transient Prisma P2010 (SocketTimeout) errors
    let account: any = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        account = await prisma.linkedInAccount.findFirst({
          where: {
            tenantId: data.tenantId,
            isActive: true,
            ...(data.accountId && { id: data.accountId }),
          },
          orderBy: { lastSyncAt: 'desc' },
        });
        break;
      } catch (err: any) {
        console.warn(
          `[linkedin.service] linkedInAccount.findFirst attempt ${attempt} failed:`,
          err?.code || err?.message,
        );
        if (attempt === 2) throw err;
        await new Promise((r) => setTimeout(r, 400));
      }
    }

    if (!account?.unipileId) {
      throw new Error('No active LinkedIn account found');
    }

    // 1. Get all sent invitations from Unipile API
    const sentResult = await this.getSentInvitations({
      tenantId: data.tenantId,
      accountId: data.accountId,
      limit: data.limit || 100,
    });

    const sentInvitations = sentResult.items || [];

    // 2. Get received invitations from database webhooks
    const receivedInvitations = await prisma.webhookEvent.findMany({
      where: {
        source: 'UNIPILE',
        payload: {
          path: ['event'],
          equals: 'connection_request_received',
        },
        OR: [
          {
            payload: {
              path: ['account_id'],
              equals: account.unipileId,
            },
          },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: data.limit || 50,
    });

    // 3. Get followers to check which invitations were accepted (if requested)
    let acceptedUserIds = new Set<string>();

    if (data.includeAccepted !== false) {
      try {
        const followersResult = await this.getFollowers({
          tenantId: data.tenantId,
          limit: 100,
        });

        if (followersResult.available !== false && followersResult.items) {
          followersResult.items.forEach((follower: any) => {
            if (follower.id) {
              acceptedUserIds.add(follower.id);
            }
          });
        }
      } catch (error: any) {
        console.warn(
          '[getInvitationHistory] Could not fetch followers (non-fatal):',
          error.message,
        );
      }
    }
    //ljskdfjh
    // 4. Categorize sent invitations into pending and accepted
    const pending: any[] = [];
    const accepted: any[] = [];

    sentInvitations.forEach((inv: any) => {
      const invitationData = {
        ...inv,
        isAccepted: acceptedUserIds.has(inv.invited_user_id),
        status: acceptedUserIds.has(inv.invited_user_id) ? 'accepted' : 'pending',
      };

      if (acceptedUserIds.has(inv.invited_user_id)) {
        accepted.push(invitationData);
      } else {
        pending.push(invitationData);
      }
    });

    // 5. Format received invitations
    const received = receivedInvitations.map((event) => {
      const payload: any = event.payload;
      return {
        id: event.id,
        from: {
          name: payload.from?.name,
          headline: payload.from?.headline,
          profileUrl: payload.from?.profile_url,
        },
        receivedAt: event.createdAt,
        processed: event.processed,
      };
    });

    // 6. Calculate metrics
    const totalSent = sentInvitations.length;
    const totalPending = pending.length;
    const totalAccepted = accepted.length;
    const totalReceived = received.length;
    const acceptanceRate = totalSent > 0 ? (totalAccepted / totalSent) * 100 : 0;

    return {
      sent: sentInvitations,
      pending,
      accepted,
      received,
      totalSent,
      totalPending,
      totalAccepted,
      totalReceived,
      acceptanceRate,
    };
  }

  /**
   * 👥 Get Mutual Connections (Followed ∩ Followers)
   */
  // In linkedin.service.ts - Updated getMutualConnections method

  /**
   * 👥 Get Mutual Connections (Followed ∩ Followers)
   * Note: This endpoint may not be available in all Unipile plans
   * Returns empty result gracefully if endpoint is not available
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
      // Try the connections endpoint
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

      // If the endpoint doesn't exist (404), return empty result gracefully
      // This prevents repeated error logs and allows the frontend to handle it gracefully
      if (error.response?.status === 404) {
        console.warn(
          '[getMutualConnections] ⚠️ Connections endpoint not available (404). Returning empty result.',
        );
        return {
          total: 0,
          connections: [],
          message:
            'LinkedIn connections endpoint not available. This feature may not be included in your Unipile plan.',
          available: false,
        };
      }

      // For 422 (Unprocessable Entity), also return empty result with a message
      if (error.response?.status === 422) {
        console.warn(
          '[getMutualConnections] ⚠️ Connections endpoint returned 422. Returning empty result.',
        );
        return {
          total: 0,
          connections: [],
          message:
            'Unable to fetch LinkedIn connections. This endpoint may not be available for your account type. ' +
            'Note: Fetching followers/followed lists requires LinkedIn Premium or Sales Navigator.',
          available: false,
        };
      }

      // For other errors, still throw to maintain error visibility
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
   * 
   * CORRECT FORMAT (from working n8n workflow):
   * POST https://{dsn}/api/v1/linkedin/search?account_id={accountId}
   * Headers: X-API-KEY, accept: application/json, content-type: application/json
   * Body: { "url": "https://www.linkedin.com/sales/search/people?...", "cursor": "..." }
   */
  async searchLeads(filters: {
    tenantId: string;
    keywords?: string;
    location?: string;
    industry?: string;
    company_size?: string;
    limit?: number;
    offset?: number;
    searchUrl?: string; // Direct Sales Navigator URL (e.g., saved search URL)
    cursor?: string;    // Pagination cursor from previous response
  }) {
    // Resolve LinkedIn account for this tenant (first active)
    let account: any = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        account = await prisma.linkedInAccount.findFirst({
          where: {
            tenantId: filters.tenantId,
            isActive: true,
            accountType: 'SALES_NAVIGATOR',
            status: 'OK',
          },
          orderBy: { lastSyncAt: 'desc' },
        });
        break;
      } catch (err: any) {
        console.warn(
          `[searchLeads] linkedInAccount.findFirst attempt ${attempt} failed:`,
          err?.code || err?.message,
        );
        if (attempt === 2) throw err;
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    if (!account) throw new Error('No active Sales Navigator LinkedIn account found');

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

    // Build the Sales Navigator search URL
    const salesNavUrl = this.buildSalesNavSearchUrl({
      ...filters,
      limit,
      offset,
      searchUrl: filters.searchUrl,
    });
    console.log('[searchLeads] Sales Nav URL:', salesNavUrl);
    console.log('[searchLeads] Filters used:', filters);
    console.log('[searchLeads] Cursor:', filters.cursor || 'none');

    // Build request body - matches n8n workflow format exactly
    // n8n workflow body: { "url": "https://...", "cursor": "..." }
    const searchBody: any = {
      url: salesNavUrl,
    };
    
    // Add cursor if provided (for pagination)
    if (filters.cursor) {
      searchBody.cursor = filters.cursor;
    }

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
    // PRIMARY: URL-based search with account_id as query param (from working n8n workflow)
    const endpointsToTry = [
      // Format 1: EXACT format from working n8n workflow
      // POST /api/v1/linkedin/search?account_id={accountId}
      // Body: { "url": "...", "cursor": "..." }
      {
        url: `${apiUrl}/api/v1/linkedin/search?account_id=${account.unipileId}`,
        body: searchBody,
        description: 'URL-based search (n8n format) - PRIMARY',
      },
      // Fallback: account_id in body
      {
        url: `${apiUrl}/api/v1/linkedin/search`,
        body: { account_id: account.unipileId, ...searchBody },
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

        // Parse response - n8n workflow response format:
        // { items: [...], cursor: "..." }
        let results = response.data;
        let nextCursor = response.data?.cursor || null;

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
        if (nextCursor) {
          console.log('[searchLeads] ✅ Next cursor available for pagination');
        }

        // Automatically store results in database for easier lookup when sending invitations
        // This ensures member_urn is stored and profiles can be found by public identifier
        console.log('[searchLeads] Storing search results in database...');
        try {
          await this.storeSearchResults(filters.tenantId, account.id, results);
          console.log('[searchLeads] ✅ Search results stored successfully');
        } catch (storeError: any) {
          console.warn(
            '[searchLeads] ⚠️ Failed to store search results (non-fatal):',
            storeError.message,
          );
          // Continue - storing is optional, search results are still returned
        }

        console.log('[searchLeads] ====== END ======');

        return {
          success: true,
          results,
          total: results.length,
          limit,
          offset,
          cursor: nextCursor, // For pagination (like n8n workflow)
          nextOffset: offset + results.length,
          hasMore: results.length === limit || !!nextCursor,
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

  /**
   * 👤 Get LinkedIn Followers
   * Uses Unipile endpoint: GET /api/v1/users/followers
   */
  async getFollowers(data: {
    tenantId: string;
    accountId?: string;
    cursor?: string;
    limit?: number;
  }) {
    // Resolve account: if accountId provided, match by DB id or unipileId; otherwise pick first active account
    let account: any = null;
    if (data.accountId) {
      const looksLikeUuid = /^[0-9a-fA-F-]{36}$/.test(data.accountId);
      account = await prisma.linkedInAccount.findFirst({
        where: {
          tenantId: data.tenantId,
          isActive: true,
          ...(looksLikeUuid ? { id: data.accountId } : { unipileId: data.accountId }),
        },
        orderBy: { lastSyncAt: 'desc' },
      });
    }

    if (!account) {
      account = await prisma.linkedInAccount.findFirst({
        where: {
          tenantId: data.tenantId,
          isActive: true,
          status: 'OK',
        },
        orderBy: { lastSyncAt: 'desc' },
      });
    }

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

    const params: any = {
      account_id: account.unipileId,
      limit: Math.min(Math.max(data.limit || 20, 1), 100),
    };

    if (data.cursor) {
      params.cursor = data.cursor;
    }

    try {
      console.log('[getFollowers] Fetching followers:', {
        accountId: account.unipileId,
        params,
      });

      const response = await axios.get(`${apiUrl}/api/v1/users/followers`, {
        headers,
        params,
        timeout: 30000,
      });

      const items = response.data?.items || response.data?.data || response.data || [];

      console.log('[getFollowers] ✅ Success:', {
        count: Array.isArray(items) ? items.length : 0,
      });

      return {
        total: Array.isArray(items) ? items.length : 0,
        items,
        cursor: response.data?.cursor || null,
        available: true,
      };
    } catch (error: any) {
      console.error('[getFollowers] Error:', {
        status: error.response?.status,
        data: error.response?.data,
        message: error.message,
      });

      // Graceful handling like connections
      if (error.response?.status === 404 || error.response?.status === 422) {
        return {
          total: 0,
          items: [],
          cursor: null,
          available: false,
          message:
            'Followers endpoint not available. This feature may require LinkedIn Premium or Sales Navigator.',
        };
      }

      throw new Error(
        error.response?.data?.message ||
          error.response?.data?.detail ||
          error.message ||
          'Failed to fetch LinkedIn followers',
      );
    }
  }

  /**
   * 💬 Get LinkedIn Chats (Step 5: Syncing New Connections)
   * Uses Unipile endpoint: GET /api/v1/users/chats
   * Returns ALL LinkedIn connections with chat information
   * 
   * This is used to:
   * 1. Find newly accepted connections
   * 2. Get attendee_id and attendee_provider_id for messaging
   * 3. Get Chat ID for future message sending
   */
  async getChats(data: {
    tenantId: string;
    accountId?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{
    success: boolean;
    items: Array<{
      id: string;                      // Chat ID
      type: string;                    // "USER", "GROUP", etc.
      attendee_id?: string;            // Attendee ID for messaging
      attendee_provider_id?: string;   // Alternative provider ID
      attendee_name?: string;          // Name of the connection
      attendee_profile_url?: string;   // LinkedIn profile URL
      attendee_headline?: string;      // Job title/headline
      attendee_avatar_url?: string;    // Profile picture
      last_message_at?: string;        // Last message timestamp
      [key: string]: any;
    }>;
    cursor?: string | null;
    total: number;
    available: boolean;
    message?: string;
  }> {
    // Resolve account
    let account: any = null;
    if (data.accountId) {
      const looksLikeUuid = /^[0-9a-fA-F-]{36}$/.test(data.accountId);
      account = await prisma.linkedInAccount.findFirst({
        where: {
          tenantId: data.tenantId,
          isActive: true,
          ...(looksLikeUuid ? { id: data.accountId } : { unipileId: data.accountId }),
        },
        orderBy: { lastSyncAt: 'desc' },
      });
    }

    if (!account) {
      account = await prisma.linkedInAccount.findFirst({
        where: {
          tenantId: data.tenantId,
          isActive: true,
          status: 'OK',
        },
        orderBy: { lastSyncAt: 'desc' },
      });
    }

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

    const params: any = {
      account_id: account.unipileId,
      limit: Math.min(Math.max(data.limit || 100, 1), 100),
    };

    if (data.cursor) {
      params.cursor = data.cursor;
    }

    try {
      console.log('[getChats] 💬 Fetching chats from Unipile:', {
        accountId: account.unipileId,
        params,
      });

      const response = await axios.get(`${apiUrl}/api/v1/users/chats`, {
        headers,
        params,
        timeout: 30000,
      });

      const items = response.data?.items || response.data?.data || response.data || [];

      console.log('[getChats] ✅ Success:', {
        count: Array.isArray(items) ? items.length : 0,
        cursor: response.data?.cursor || null,
      });

      // Transform items to standardized format
      const transformedItems = (Array.isArray(items) ? items : []).map((chat: any) => ({
        id: chat.id || chat.chat_id,
        type: chat.type || 'USER',
        attendee_id: chat.attendee_id || chat.attendees?.[0]?.attendee_id,
        attendee_provider_id: chat.attendee_provider_id || chat.attendees?.[0]?.attendee_provider_id,
        attendee_name: chat.attendee_name || chat.attendees?.[0]?.attendee_name || chat.name,
        attendee_profile_url: chat.attendee_profile_url || chat.attendees?.[0]?.attendee_profile_url || chat.profile_url,
        attendee_headline: chat.attendee_headline || chat.attendees?.[0]?.attendee_specifics?.occupation,
        attendee_avatar_url: chat.attendee_avatar_url || chat.attendees?.[0]?.attendee_specifics?.avatar_url,
        last_message_at: chat.last_message_at || chat.updated_at,
        // Keep original data
        ...chat,
      }));

      return {
        success: true,
        items: transformedItems,
        cursor: response.data?.cursor || null,
        total: transformedItems.length,
        available: true,
      };
    } catch (error: any) {
      console.error('[getChats] Error:', {
        status: error.response?.status,
        data: error.response?.data,
        message: error.message,
      });

      // Graceful handling
      if (error.response?.status === 404 || error.response?.status === 422) {
        return {
          success: false,
          items: [],
          cursor: null,
          total: 0,
          available: false,
          message: 'Chats endpoint not available. This feature may require LinkedIn Premium or Sales Navigator.',
        };
      }

      throw new Error(
        error.response?.data?.message ||
          error.response?.data?.detail ||
          error.message ||
          'Failed to fetch LinkedIn chats',
      );
    }
  }

  /**
   * 🔗 Get LinkedIn Relations/Connections (NEW: Better than chats for detecting accepted connections)
   * Uses Unipile endpoint: GET /api/v1/users/relations
   * Returns ALL actual connections with their connection timestamp
   * 
   * This is much better than getChats for detecting accepted connections because:
   * - Returns connections even if no messages have been exchanged
   * - Includes created_at timestamp showing when connection was accepted
   * - Returns member_id which can be matched against our prospect database
   */
  async getRelations(data: {
    tenantId: string;
    accountId?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{
    success: boolean;
    items: Array<{
      connection_urn: string;
      created_at: number;        // Timestamp when connection was accepted
      first_name: string;
      last_name: string;
      member_id: string;         // LinkedIn URN (ACoAAA...)
      member_urn: string;        // Full URN (urn:li:fsd_profile:ACoAAA...)
      occupation?: string;
      profile_picture_url?: string;
      public_identifier?: string; // LinkedIn username
      [key: string]: any;
    }>;
    cursor?: string | null;
    total: number;
    available: boolean;
    message?: string;
  }> {
    // Resolve account
    let account: any = null;
    if (data.accountId) {
      const looksLikeUuid = /^[0-9a-fA-F-]{36}$/.test(data.accountId);
      account = await prisma.linkedInAccount.findFirst({
        where: {
          tenantId: data.tenantId,
          isActive: true,
          ...(looksLikeUuid ? { id: data.accountId } : { unipileId: data.accountId }),
        },
        orderBy: { lastSyncAt: 'desc' },
      });
    }

    if (!account) {
      account = await prisma.linkedInAccount.findFirst({
        where: {
          tenantId: data.tenantId,
          isActive: true,
          status: 'OK',
        },
        orderBy: { lastSyncAt: 'desc' },
      });
    }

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

    const params: any = {
      account_id: account.unipileId,
      limit: Math.min(Math.max(data.limit || 100, 1), 100),
    };

    if (data.cursor) {
      params.cursor = data.cursor;
    }

    try {
      console.log('[getRelations] 🔗 Fetching connections from Unipile:', {
        accountId: account.unipileId,
        params,
      });

      const response = await axios.get(`${apiUrl}/api/v1/users/relations`, {
        headers,
        params,
        timeout: 30000,
      });

      const items = response.data?.items || response.data?.data || response.data || [];

      console.log('[getRelations] ✅ Success:', {
        count: Array.isArray(items) ? items.length : 0,
        cursor: response.data?.cursor || null,
      });

      return {
        success: true,
        items: Array.isArray(items) ? items : [],
        cursor: response.data?.cursor || null,
        total: Array.isArray(items) ? items.length : 0,
        available: true,
      };
    } catch (error: any) {
      console.error('[getRelations] Error:', {
        status: error.response?.status,
        data: error.response?.data,
        message: error.message,
      });

      // Graceful handling
      if (error.response?.status === 404 || error.response?.status === 422) {
        return {
          success: false,
          items: [],
          cursor: null,
          total: 0,
          available: false,
          message: 'Relations endpoint not available.',
        };
      }

      throw new Error(
        error.response?.data?.message ||
          error.response?.data?.detail ||
          error.message ||
          'Failed to fetch LinkedIn relations',
      );
    }
  }

  /**
   * 👤 Get LinkedIn User Profile by Provider ID (Step 3)
   * Uses Unipile endpoint: GET /api/v1/users/{provider_id}
   * Returns the attendee_id needed for sending messages
   */
  async getUserProfile(data: {
    providerId: string;  // LinkedIn profile identifier (public_identifier, member_urn, or linkedInId)
    accountId: string;   // Unipile account ID
  }): Promise<{
    success: boolean;
    profile?: {
      id: string;
      attendee_id?: string;
      provider_id?: string;
      first_name?: string;
      last_name?: string;
      full_name?: string;
      headline?: string;
      profile_url?: string;
      avatar_url?: string;
      [key: string]: any;
    };
    error?: string;
  }> {
    if (!unipileConfig.enabled) {
      return { success: false, error: 'Unipile is not configured' };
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
      console.log('[getUserProfile] Fetching user profile:', {
        providerId: data.providerId,
        accountId: data.accountId,
      });

      // Call Unipile API: GET /api/v1/users/{provider_id}?account_id={account_id}
      const response = await axios.get(`${apiUrl}/api/v1/users/${encodeURIComponent(data.providerId)}`, {
        headers,
        params: {
          account_id: data.accountId,
        },
        timeout: 30000,
      });

      const profile = response.data;

      // DEBUG: Log full raw response to see what Unipile returns
      console.log('[getUserProfile] 📦 RAW RESPONSE:', JSON.stringify(profile, null, 2));

      console.log('[getUserProfile] ✅ Success:', {
        id: profile?.id,
        attendee_id: profile?.attendee_id,
        provider_id: profile?.provider_id,
        name: profile?.full_name || profile?.name,
      });

      return {
        success: true,
        profile: {
          id: profile?.id,
          attendee_id: profile?.attendee_id || profile?.attendeeId,
          provider_id: profile?.provider_id || profile?.providerId,
          first_name: profile?.first_name || profile?.firstName,
          last_name: profile?.last_name || profile?.lastName,
          full_name: profile?.full_name || profile?.fullName || profile?.name,
          headline: profile?.headline || profile?.title,
          profile_url: profile?.profile_url || profile?.profileUrl,
          avatar_url: profile?.avatar_url || profile?.avatarUrl || profile?.profile_picture_url,
          ...profile,
        },
      };
    } catch (error: any) {
      console.error('[getUserProfile] Error:', {
        status: error.response?.status,
        data: error.response?.data,
        message: error.message,
      });

      // Handle specific errors
      if (error.response?.status === 404) {
        return {
          success: false,
          error: `User profile not found for provider ID: ${data.providerId}`,
        };
      }

      if (error.response?.status === 422) {
        return {
          success: false,
          error: 'Invalid account or provider ID format',
        };
      }

      return {
        success: false,
        error: error.response?.data?.message ||
          error.response?.data?.detail ||
          error.message ||
          'Failed to fetch user profile',
      };
    }
  }

  /**
   * Store search results in database for easier lookup when sending invitations
   * This ensures member_urn is stored and profiles can be found by public identifier
   */
  private async storeSearchResults(
    tenantId: string,
    linkedInAccountId: string,
    results: any[],
  ): Promise<void> {
    if (!Array.isArray(results) || results.length === 0) {
      console.log('[storeSearchResults] No results to store');
      return;
    }

    console.log(`[storeSearchResults] Storing ${results.length} search results in database...`);
    let stored = 0;
    let duplicates = 0;
    let errors = 0;

    for (const profile of results) {
      try {
        // LOG: Full profile object to see all available fields
        console.log(`[storeSearchResults] ===== FULL PROFILE DATA =====`);
        console.log(JSON.stringify(profile, null, 2));
        console.log(`[storeSearchResults] ===== END PROFILE DATA =====`);

        // Extract profile data - search API returns public_profile_url
        const publicIdentifier = profile.public_identifier || profile.publicIdentifier;
        // Prefer public_profile_url (from search API) over profile_url (Sales Navigator URL)
        const linkedInUrl =
          profile.public_profile_url ||
          (publicIdentifier ? `https://www.linkedin.com/in/${publicIdentifier}` : null) ||
          profile.profile_url;

        if (!linkedInUrl) {
          console.warn(
            `[storeSearchResults] Skipping profile - no URL found:`,
            profile.name || publicIdentifier,
          );
          continue;
        }

        const firstName = profile.first_name || profile.firstName || '';
        const lastName = profile.last_name || profile.lastName || '';
        if (!firstName.trim() && !lastName.trim()) continue;

        // Extract LinkedIn IDs - prioritize fsd_profile format (most reliable for invitations)
        // Check profile.id first as it's usually the fsd_profile format (ACoAAC...)
        // Then fall back to member_urn format (urn:li:member:...)
        let linkedInId = null;

        // Priority 1: fsd_profile format (starts with ACo, ACw, etc.)
        const possibleFsdId = profile.id || profile.fsd_profile_id || profile.profile_id;
        if (possibleFsdId && /^AC[ow][A-Z0-9_-]+$/i.test(possibleFsdId)) {
          linkedInId = possibleFsdId;
        }
        // Priority 2: member_urn format (urn:li:member:...)
        else if (profile.member_urn || profile.urn_id) {
          linkedInId = profile.member_urn || profile.urn_id;
        }
        // Priority 3: Extract from URN if available
        else if (profile.urn && profile.urn.includes('fsd_profile:')) {
          linkedInId = profile.urn.split('fsd_profile:')[1];
        } else if (profile.urn && profile.urn.includes('member:')) {
          linkedInId = profile.urn;
        }
        // Priority 4: Use id field as fallback (might be numeric or urn)
        else if (profile.id || profile.linkedin_id) {
          linkedInId = profile.id || profile.linkedin_id;
        }

        const memberUrn = linkedInId;

        // Normalize URL
        let normalizedUrl = linkedInUrl.trim();
        if (!normalizedUrl.startsWith('http')) {
          normalizedUrl = `https://${normalizedUrl}`;
        }

        // Check if already exists
        const existing = await prisma.prospect.findFirst({
          where: {
            tenantId,
            OR: [{ linkedInUrl: normalizedUrl }, ...(memberUrn ? [{ linkedInId: memberUrn }] : [])],
          },
        });

        if (existing) {
          // Update existing prospect with better ID format if available
          let shouldUpdate = false;
          const updateData: any = {};

          // Priority 1: If we have fsd_profile ID and existing doesn't, update it
          const isFsdProfileId = memberUrn && /^AC[ow][A-Z0-9_-]+$/i.test(memberUrn);
          const existingIsFsdProfile =
            existing.linkedInId && /^AC[ow][A-Z0-9_-]+$/i.test(existing.linkedInId);

          if (isFsdProfileId && !existingIsFsdProfile) {
            // We have fsd_profile ID, existing has member_urn or nothing - upgrade it
            updateData.linkedInId = memberUrn;
            shouldUpdate = true;
            console.log(
              `[storeSearchResults] Upgrading prospect ${existing.id} from ${existing.linkedInId || 'none'} to fsd_profile ID: ${memberUrn}`,
            );
          } else if (memberUrn && !existing.linkedInId) {
            // Existing has no ID, we have one - add it
            updateData.linkedInId = memberUrn;
            shouldUpdate = true;
            console.log(
              `[storeSearchResults] Adding linkedInId to prospect ${existing.id}: ${memberUrn}`,
            );
          }

          if (shouldUpdate) {
            await prisma.prospect.update({
              where: { id: existing.id },
              data: updateData,
            });
          }

          duplicates++;
          continue;
        }

        // Create new prospect
        await prisma.prospect.create({
          data: {
            linkedInUrl: normalizedUrl,
            linkedInId: memberUrn || null,
            firstName: firstName.trim() || 'Unknown',
            lastName: lastName.trim() || 'Unknown',
            fullName: profile.name || `${firstName} ${lastName}`.trim() || 'Unknown',
            headline: profile.headline || null,
            location: profile.location || null,
            company: profile.current_positions?.[0]?.company || null,
            position: profile.current_positions?.[0]?.role || null,
            avatarUrl: profile.profile_picture_url || profile.profile_picture_url_large || null,
            tenantId,
            linkedInAccountId,
            status: 'SCRAPED' as ProspectStatus,
            source: 'SALES_NAVIGATOR',
            tags: [],
            painPoints: [],
            interests: [],
          },
        });

        stored++;
        const displayName = profile.name || profile.first_name || 'Unknown';
        const identifier = publicIdentifier || normalizedUrl;
        console.log(
          `[storeSearchResults] ✅ Stored: ${displayName} (${identifier}) with URN: ${memberUrn || 'none'}`,
        );
      } catch (error: any) {
        errors++;
        const displayName = profile.name || profile.first_name || 'Unknown';
        console.warn(
          `[storeSearchResults] ❌ Failed to store profile ${displayName}:`,
          error.message,
        );
        // Continue with next profile
      }
    }

    console.log(
      `[storeSearchResults] Summary: ${stored} new, ${duplicates} duplicates, ${errors} errors`,
    );
  }

  /**
   * Look up a LinkedIn profile URN by public identifier using Unipile search API
   * Note: This may not always work as Sales Navigator search requires specific filters
   * Returns null if lookup fails - caller should handle gracefully
   */
  private async lookupProfileUrn(
    accountId: string,
    publicIdentifier: string,
  ): Promise<string | null> {
    let apiUrl = unipileConfig.dsn;
    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, '');

    // Extract username from URL if it's a full URL
    let username = publicIdentifier;
    if (publicIdentifier.includes('linkedin.com/in/')) {
      const match = publicIdentifier.match(/linkedin\.com\/in\/([^\/\?]+)/);
      if (match) {
        username = match[1];
      }
    }

    // Try searching using the username as a keyword
    // Note: Sales Navigator search may require additional filters, so this might fail
    const searchUrl = `https://www.linkedin.com/sales/search/people?query=(${encodeURIComponent(username)})&count=10&start=0`;

    try {
      console.log(`[lookupProfileUrn] Attempting to search for profile: ${username}`);
      const response = await axios.post(
        `${apiUrl}/api/v1/linkedin/search?account_id=${accountId}`,
        { url: searchUrl },
        {
          headers: {
            'X-API-KEY': unipileConfig.accessToken,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          timeout: 30000,
        },
      );

      // Parse results
      let results = response.data;
      if (response.data?.items) {
        results = response.data.items;
      } else if (response.data?.data) {
        results = response.data.data;
      } else if (response.data?.results) {
        results = response.data.results;
      } else if (Array.isArray(response.data)) {
        results = response.data;
      }

      if (!Array.isArray(results)) {
        results = results ? [results] : [];
      }

      // Find matching profile by public identifier
      for (const profile of results) {
        const profilePublicId =
          profile.public_identifier ||
          profile.publicIdentifier ||
          profile.profile_url?.split('/in/')[1]?.split('/')[0];

        // Check if this profile matches
        if (
          profilePublicId === username ||
          profilePublicId?.includes(username) ||
          username.includes(profilePublicId)
        ) {
          // Extract LinkedIn ID - prioritize fsd_profile format
          let linkedInId = null;

          // Priority 1: fsd_profile format (starts with ACo, ACw, etc.)
          const possibleFsdId = profile.id || profile.fsd_profile_id || profile.profile_id;
          if (possibleFsdId && /^AC[ow][A-Z0-9_-]+$/i.test(possibleFsdId)) {
            linkedInId = possibleFsdId;
          }
          // Priority 2: member_urn format
          else if (profile.member_urn || profile.urn_id) {
            linkedInId = profile.member_urn || profile.urn_id;
          }
          // Priority 3: Extract from URN if available
          else if (profile.urn && profile.urn.includes('fsd_profile:')) {
            linkedInId = profile.urn.split('fsd_profile:')[1];
          } else if (profile.urn && profile.urn.includes('member:')) {
            linkedInId = profile.urn;
          }
          // Priority 4: Use id or linkedin_id as fallback
          else if (profile.id || profile.linkedin_id) {
            linkedInId = profile.id || profile.linkedin_id;
          }

          // Accept fsd_profile IDs, URNs, or numeric IDs
          if (
            linkedInId &&
            typeof linkedInId === 'string' &&
            (linkedInId.startsWith('urn:li:') ||
              /^\d+$/.test(linkedInId) ||
              /^AC[ow][A-Z0-9_-]+$/i.test(linkedInId))
          ) {
            console.log(`[lookupProfileUrn] Found matching profile with ID: ${linkedInId}`);
            return linkedInId;
          }
        }
      }

      console.log(`[lookupProfileUrn] No matching profile found in search results`);
      return null;
    } catch (error: any) {
      // Sales Navigator search may not support username-only searches
      // Return null gracefully instead of throwing
      console.warn(
        `[lookupProfileUrn] Search failed (this is expected if profile is not in Sales Navigator):`,
        error.response?.status || error.message,
      );
      return null;
    }
  }

  async sendInvitation(data: { tenantId: string; linkedinProfileId: string; message?: string }) {
    // Track resolution attempts for better error messages (accessible in catch block)
    const resolutionAttempts = {
      dbLookup: false,
      dbFound: false,
      searchApi: false,
      searchFound: false,
      invitationsCheck: false,
      invitationsFound: false,
    };
    const account = await prisma.linkedInAccount.findFirst({
      where: { tenantId: data.tenantId, isActive: true },
    });

    if (!account?.unipileId) {
      throw new Error('No active LinkedIn account found');
    }

    // Try to find the prospect in database first to get the proper LinkedIn ID format
    // The linkedinProfileId might be a public identifier (username), but we need URN or numeric ID
    const originalId = data.linkedinProfileId.trim();
    let providerId = originalId;

    // Check if it's already a URN format (accept both urn:li:member: and urn:li:fsd_profile: formats)
    const isUrn = providerId.startsWith('urn:li:');

    // Check if it's a numeric ID
    const isNumericId = /^\d+$/.test(providerId);

    // Check if it's already a LinkedIn URL - extract username if so
    const isLinkedInUrl =
      providerId.includes('linkedin.com/in/') || providerId.includes('linkedin.com/pub/');
    if (isLinkedInUrl) {
      // Extract username from URL
      const urlMatch = providerId.match(/linkedin\.com\/(?:in|pub)\/([^\/\?]+)/);
      if (urlMatch) {
        providerId = urlMatch[1];
        console.log(`[sendInvitation] Extracted username from URL: ${providerId}`);
      }
    }

    // Store original format for error messages
    const wasPublicIdentifier = !isUrn && !isNumericId;

    // Declare prospect at function scope so it's accessible in error handling
    let prospect: any = null;

    // If it's not a URN or numeric ID, try to find it in prospects table or search
    if (!isUrn && !isNumericId) {
      console.log(
        `[sendInvitation] Looking up profile "${providerId}" in database (tenantId: ${data.tenantId})...`,
      );

      // Try to find prospect by LinkedIn URL or public identifier (case-insensitive search)
      // Search for the identifier in both linkedInId and linkedInUrl fields
      // Also try exact URL matches
      const linkedInUrlVariations = [
        `https://www.linkedin.com/in/${providerId}`,
        `https://linkedin.com/in/${providerId}`,
        `http://www.linkedin.com/in/${providerId}`,
        `http://linkedin.com/in/${providerId}`,
        `www.linkedin.com/in/${providerId}`,
        `linkedin.com/in/${providerId}`,
      ];

      // Try multiple search strategies
      prospect = await prisma.prospect.findFirst({
        where: {
          tenantId: data.tenantId,
          OR: [
            // Exact match on linkedInId
            { linkedInId: providerId },
            // Case-insensitive contains match on linkedInUrl
            { linkedInUrl: { contains: providerId, mode: 'insensitive' } },
            // Exact URL matches
            ...linkedInUrlVariations.map((url) => ({ linkedInUrl: url })),
            // Case-insensitive URL pattern matches
            { linkedInUrl: { contains: `linkedin.com/in/${providerId}`, mode: 'insensitive' } },
            { linkedInUrl: { contains: `www.linkedin.com/in/${providerId}`, mode: 'insensitive' } },
          ],
        },
      });

      resolutionAttempts.dbLookup = true;
      if (prospect) {
        resolutionAttempts.dbFound = true;
        console.log(`[sendInvitation] ✅ Found prospect in database:`, {
          id: prospect.id,
          linkedInUrl: prospect.linkedInUrl,
          linkedInId: prospect.linkedInId,
        });
      } else {
        console.log(`[sendInvitation] ❌ Not found in first database query`);
      }

      // If not found, try searching by public identifier in URL (extract from URL)
      if (!prospect) {
        console.log(`[sendInvitation] Not found with first query, trying alternative search...`);
        // Try to find by extracting username from any stored URL
        // Use a more efficient query with raw SQL-like pattern matching
        const allProspects = await prisma.prospect.findMany({
          where: {
            tenantId: data.tenantId,
            linkedInUrl: {
              contains: providerId,
              mode: 'insensitive',
            },
          },
          select: { id: true, linkedInUrl: true, linkedInId: true },
          take: 50, // Limit to avoid performance issues
        });

        console.log(
          `[sendInvitation] Found ${allProspects.length} prospects with URL containing "${providerId}"`,
        );

        for (const p of allProspects) {
          if (p.linkedInUrl) {
            const urlMatch = p.linkedInUrl.match(/linkedin\.com\/in\/([^\/\?]+)/i);
            if (urlMatch && urlMatch[1].toLowerCase() === providerId.toLowerCase()) {
              prospect = await prisma.prospect.findUnique({ where: { id: p.id } });
              console.log(
                `[sendInvitation] ✅ Found prospect by URL extraction: ${p.linkedInUrl}, URN: ${p.linkedInId || 'none'}`,
              );
              break;
            }
          }
        }

        // If still not found, log for debugging
        if (!prospect) {
          console.log(
            `[sendInvitation] Profile "${providerId}" not found in database. Total prospects for tenant: ${await prisma.prospect.count({ where: { tenantId: data.tenantId } })}`,
          );
        } else if (prospect && !prospect.linkedInId) {
          // Update dbFound flag if prospect was found in alternative search
          resolutionAttempts.dbFound = true;
        }
      }

      // If found and has a proper LinkedIn ID (URN or numeric), use it
      // Accept both urn:li:member: and urn:li:fsd_profile: formats
      let urnResolved = false;

      // Force URN resolution if prospect was found but missing URN
      if (resolutionAttempts.dbFound && prospect && !prospect.linkedInId) {
        console.log(`[sendInvitation] 🔧 FORCING URN resolution - prospect found but missing URN`);
      }

      // Check if prospect has a valid URN or fsd_profile ID
      // Valid formats: urn:li:member:..., numeric ID, or fsd_profile ID (ACoAAC... or ACwAA...)
      const hasValidUrn =
        prospect?.linkedInId &&
        typeof prospect.linkedInId === 'string' &&
        prospect.linkedInId.trim().length > 0 &&
        (prospect.linkedInId.startsWith('urn:li:') ||
          /^\d+$/.test(prospect.linkedInId) ||
          /^AC[ow][A-Z0-9_-]+$/i.test(prospect.linkedInId));

      // Check if it's a member_urn (which may not work with Unipile API)
      const isMemberUrn = prospect?.linkedInId?.startsWith('urn:li:member:');
      // Check if it's an fsd_profile ID (most reliable format)
      const isFsdProfileId =
        prospect?.linkedInId && /^AC[ow][A-Z0-9_-]+$/i.test(prospect.linkedInId);

      console.log(`[sendInvitation] URN check:`, {
        hasProspect: !!prospect,
        hasLinkedInId: !!prospect?.linkedInId,
        linkedInId: prospect?.linkedInId,
        linkedInIdType: typeof prospect?.linkedInId,
        linkedInIdValue: JSON.stringify(prospect?.linkedInId),
        hasValidUrn: hasValidUrn,
        isMemberUrn: isMemberUrn,
        isFsdProfileId: isFsdProfileId,
      });

      if (hasValidUrn) {
        providerId = prospect.linkedInId;

        // If we have a member_urn, try to get fsd_profile ID via search (more reliable)
        // The Unipile API may reject member_urn format, so we should try to get fsd_profile ID
        if (isMemberUrn && !isFsdProfileId) {
          console.log(
            `[sendInvitation] ⚠️ Found member_urn in database, but trying to get fsd_profile ID (more reliable)...`,
          );

          // Method 1: Try checking sent invitations first (fastest, might have the correct format)
          try {
            resolutionAttempts.invitationsCheck = true;
            console.log(`[sendInvitation] Checking sent invitations for correct format...`);
            const sentInvitations = await this.getSentInvitations({
              tenantId: data.tenantId,
              accountId: account.id,
              limit: 100,
            });

            if (sentInvitations && sentInvitations.items) {
              const items = Array.isArray(sentInvitations.items) ? sentInvitations.items : [];
              console.log(
                `[sendInvitation] Checking ${items.length} sent invitations for matching profile...`,
              );

              // Extract username from prospect's LinkedIn URL or use originalId
              let searchIdentifier = originalId;
              if (prospect.linkedInUrl) {
                const urlMatch = prospect.linkedInUrl.match(/linkedin\.com\/in\/([^\/\?]+)/i);
                if (urlMatch) {
                  searchIdentifier = urlMatch[1];
                }
              }

              for (const invitation of items) {
                const publicId = invitation.invited_user_public_id || invitation.invited_user;
                if (
                  publicId &&
                  (publicId === searchIdentifier ||
                    publicId.includes(searchIdentifier) ||
                    searchIdentifier.includes(publicId))
                ) {
                  const invitationUrn = invitation.invited_user_id;
                  if (invitationUrn) {
                    // Found a matching invitation - use the format that worked before
                    if (/^AC[ow][A-Z0-9_-]+$/i.test(invitationUrn)) {
                      // Found fsd_profile ID from previous invitation
                      providerId = invitationUrn;
                      resolutionAttempts.invitationsFound = true;
                      console.log(
                        `[sendInvitation] ✅ Found fsd_profile ID from sent invitations: ${providerId}`,
                      );

                      // Update prospect with the more reliable fsd_profile ID
                      try {
                        await prisma.prospect.update({
                          where: { id: prospect.id },
                          data: { linkedInId: invitationUrn },
                        });
                        console.log(
                          `[sendInvitation] ✅ Updated prospect with fsd_profile ID from invitations: ${invitationUrn}`,
                        );
                      } catch (updateError: any) {
                        console.warn(
                          `[sendInvitation] Failed to update prospect:`,
                          updateError.message,
                        );
                      }
                      break; // Found it, no need to continue
                    } else if (invitationUrn.startsWith('urn:li:') || /^\d+$/.test(invitationUrn)) {
                      // Found a different format that worked before - might be worth trying
                      console.log(
                        `[sendInvitation] Found different format in sent invitations: ${invitationUrn}`,
                      );
                    }
                  }
                }
              }
            }
          } catch (invitationError: any) {
            console.warn(
              `[sendInvitation] Failed to check sent invitations (non-fatal):`,
              invitationError.message,
            );
          }

          // Method 2: Check if this profile was recently stored with fsd_profile ID in search results
          // Sometimes search results are stored with fsd_profile ID but the prospect lookup found an older record
          // Also check if there are other prospects with the same linkedInId (member_urn) that might have fsd_profile ID
          try {
            console.log(
              `[sendInvitation] Checking for recently stored profile with fsd_profile ID...`,
            );

            // First, check if the same prospect was updated recently with fsd_profile ID
            const recentProspect = await prisma.prospect.findFirst({
              where: {
                tenantId: data.tenantId,
                linkedInUrl: prospect.linkedInUrl,
                linkedInId: { not: null },
              },
              orderBy: { updatedAt: 'desc' },
            });

            if (
              recentProspect &&
              recentProspect.linkedInId &&
              /^AC[ow][A-Z0-9_-]+$/i.test(recentProspect.linkedInId)
            ) {
              // Found a more recent version with fsd_profile ID
              providerId = recentProspect.linkedInId;
              resolutionAttempts.searchFound = true;
              console.log(
                `[sendInvitation] ✅ Found fsd_profile ID from recent prospect record: ${providerId}`,
              );

              // Update the current prospect with the fsd_profile ID
              try {
                await prisma.prospect.update({
                  where: { id: prospect.id },
                  data: { linkedInId: recentProspect.linkedInId },
                });
                console.log(
                  `[sendInvitation] ✅ Updated prospect with fsd_profile ID from recent record: ${recentProspect.linkedInId}`,
                );
              } catch (updateError: any) {
                console.warn(`[sendInvitation] Failed to update prospect:`, updateError.message);
              }
            } else {
              // Check if there are other prospects with the same member_urn that might have fsd_profile ID
              // This can happen if the same person was stored multiple times with different IDs
              const prospectsWithSameUrn = await prisma.prospect.findMany({
                where: {
                  tenantId: data.tenantId,
                  linkedInId: prospect.linkedInId, // Same member_urn
                  linkedInUrl: { not: prospect.linkedInUrl }, // Different URL (might be a variation)
                },
                take: 5,
              });

              for (const otherProspect of prospectsWithSameUrn) {
                if (
                  otherProspect.linkedInId &&
                  /^AC[ow][A-Z0-9_-]+$/i.test(otherProspect.linkedInId)
                ) {
                  // Found another prospect with the same member_urn but with fsd_profile ID
                  providerId = otherProspect.linkedInId;
                  resolutionAttempts.searchFound = true;
                  console.log(
                    `[sendInvitation] ✅ Found fsd_profile ID from another prospect with same URN: ${providerId}`,
                  );

                  // Update the current prospect with the fsd_profile ID
                  try {
                    await prisma.prospect.update({
                      where: { id: prospect.id },
                      data: { linkedInId: otherProspect.linkedInId },
                    });
                    console.log(
                      `[sendInvitation] ✅ Updated prospect with fsd_profile ID from other prospect: ${otherProspect.linkedInId}`,
                    );
                    break;
                  } catch (updateError: any) {
                    console.warn(
                      `[sendInvitation] Failed to update prospect:`,
                      updateError.message,
                    );
                  }
                }
              }
            }
          } catch (dbError: any) {
            console.warn(
              `[sendInvitation] Failed to check recent prospect records (non-fatal):`,
              dbError.message,
            );
          }

          // Method 3: Try Unipile search API if we didn't find fsd_profile ID from invitations or recent records
          if (
            (!resolutionAttempts.invitationsFound && !resolutionAttempts.searchFound) ||
            !/^AC[ow][A-Z0-9_-]+$/i.test(providerId)
          ) {
            try {
              resolutionAttempts.searchApi = true;
              // Use the original public identifier (username) for search, not the member_urn
              // Extract username from prospect's LinkedIn URL or use originalId
              let searchIdentifier = originalId;
              if (prospect.linkedInUrl) {
                const urlMatch = prospect.linkedInUrl.match(/linkedin\.com\/in\/([^\/\?]+)/i);
                if (urlMatch) {
                  searchIdentifier = urlMatch[1];
                }
              }
              console.log(
                `[sendInvitation] Searching for fsd_profile ID using public identifier: ${searchIdentifier}`,
              );
              const searchUrn = await this.lookupProfileUrn(account.unipileId, searchIdentifier);
              if (searchUrn && /^AC[ow][A-Z0-9_-]+$/i.test(searchUrn)) {
                // Found fsd_profile ID - use it instead
                providerId = searchUrn;
                resolutionAttempts.searchFound = true;
                console.log(`[sendInvitation] ✅ Found fsd_profile ID via search: ${providerId}`);

                // Update prospect with the more reliable fsd_profile ID
                try {
                  await prisma.prospect.update({
                    where: { id: prospect.id },
                    data: { linkedInId: searchUrn },
                  });
                  console.log(
                    `[sendInvitation] ✅ Updated prospect with fsd_profile ID: ${searchUrn}`,
                  );
                } catch (updateError: any) {
                  console.warn(
                    `[sendInvitation] Failed to update prospect with fsd_profile ID:`,
                    updateError.message,
                  );
                }
              } else if (searchUrn) {
                // Got a different format from search, but still update if it's different
                console.log(
                  `[sendInvitation] Search returned different format: ${searchUrn}, keeping original: ${prospect.linkedInId}`,
                );
              } else {
                console.log(
                  `[sendInvitation] Search did not find fsd_profile ID, will try member_urn formats`,
                );
              }
            } catch (searchError: any) {
              console.warn(
                `[sendInvitation] Failed to search for fsd_profile ID (non-fatal):`,
                searchError.message,
              );
              // Continue with member_urn - we'll try it in the formatsToTry array
            }
          }
        }

        urnResolved = true;
        console.log(
          `[sendInvitation] ✅ Found prospect in database, using LinkedIn ID: ${providerId}`,
        );
      } else {
        // Prospect not found OR found but missing URN - try to resolve URN
        console.log(`[sendInvitation] ========== ENTERING URN RESOLUTION BLOCK ==========`);
        console.log(
          `[sendInvitation] hasValidUrn: ${hasValidUrn}, prospect: ${!!prospect}, prospect.linkedInId: ${prospect?.linkedInId}`,
        );
        if (prospect && !prospect.linkedInId) {
          console.log(
            `[sendInvitation] ⚠️ Found prospect but missing linkedInId (URN). Prospect ID: ${prospect.id}, URL: ${prospect.linkedInUrl}`,
          );
          console.log(`[sendInvitation] Attempting to resolve URN via search API...`);
        } else {
          console.log(
            `[sendInvitation] Profile not found in database, attempting to resolve URN...`,
          );
        }

        // Try multiple methods to resolve URN
        // Method 1: Try Unipile search API
        try {
          console.log(`[sendInvitation] Setting resolutionAttempts.searchApi = true`);
          resolutionAttempts.searchApi = true;
          console.log(
            `[sendInvitation] About to call lookupProfileUrn with accountId: ${account.unipileId}, providerId: ${providerId}`,
          );
          const searchUrn = await this.lookupProfileUrn(account.unipileId, providerId);
          console.log(`[sendInvitation] lookupProfileUrn returned: ${searchUrn || 'null'}`);
          if (searchUrn) {
            resolutionAttempts.searchFound = true;
            providerId = searchUrn;
            urnResolved = true;
            console.log(`[sendInvitation] ✅ Found profile URN via Unipile search: ${providerId}`);

            // If we found the prospect in DB but it was missing URN, update it now
            if (prospect && !prospect.linkedInId) {
              try {
                await prisma.prospect.update({
                  where: { id: prospect.id },
                  data: { linkedInId: searchUrn },
                });
                console.log(`[sendInvitation] ✅ Updated prospect with URN: ${searchUrn}`);
              } catch (updateError: any) {
                console.warn(
                  `[sendInvitation] Failed to update prospect with URN:`,
                  updateError.message,
                );
              }
            }
          } else {
            console.log(`[sendInvitation] Search API did not find URN, trying sent invitations...`);
            // Method 2: Check sent invitations to see if we've invited this person before
            resolutionAttempts.invitationsCheck = true;
            console.log(`[sendInvitation] Search failed, checking sent invitations...`);
            try {
              const sentInvitations = await this.getSentInvitations({
                tenantId: data.tenantId,
                accountId: account.id,
                limit: 100, // Check up to 100 recent invitations
              });

              if (sentInvitations && sentInvitations.items) {
                const items = Array.isArray(sentInvitations.items) ? sentInvitations.items : [];
                console.log(
                  `[sendInvitation] Checking ${items.length} sent invitations for matching profile...`,
                );

                for (const invitation of items) {
                  const publicId = invitation.invited_user_public_id || invitation.invited_user;
                  if (
                    publicId &&
                    (publicId === providerId ||
                      publicId.includes(providerId) ||
                      providerId.includes(publicId))
                  ) {
                    const invitationUrn = invitation.invited_user_id;
                    if (
                      invitationUrn &&
                      (invitationUrn.startsWith('urn:li:') || /^\d+$/.test(invitationUrn))
                    ) {
                      resolutionAttempts.invitationsFound = true;
                      providerId = invitationUrn;
                      urnResolved = true;
                      console.log(
                        `[sendInvitation] ✅ Found profile URN from sent invitations: ${providerId}`,
                      );
                      break;
                    }
                  }
                }

                if (!urnResolved) {
                  console.log(
                    `[sendInvitation] Profile not found in ${items.length} sent invitations`,
                  );
                }
              } else {
                console.log(`[sendInvitation] No sent invitations found or empty response`);
              }
            } catch (invitationError: any) {
              // Log the full error for debugging, but don't fail the entire request
              console.warn(`[sendInvitation] Failed to check sent invitations (non-fatal):`, {
                message: invitationError.message,
                status: invitationError.response?.status,
                statusText: invitationError.response?.statusText,
                data: invitationError.response?.data,
              });
              // Continue to error handling - this is not a fatal error
            }
          }
        } catch (searchError: any) {
          console.error(`[sendInvitation] Error during URN resolution:`, {
            message: searchError.message,
            stack: searchError.stack,
          });
          // Continue to error handling - don't fail here, let it fall through to the final check
        }

        if (!urnResolved) {
          console.log(
            `[sendInvitation] URN resolution failed. urnResolved: ${urnResolved}, resolutionAttempts:`,
            JSON.stringify(resolutionAttempts),
          );
          // Search failed or profile not found - provide helpful error
          const linkedInUrl = `https://www.linkedin.com/in/${providerId}`;
          const isCompanyPage =
            providerId.includes('company') ||
            providerId.includes('organization') ||
            !providerId.match(/^[a-z0-9-]+$/i); // Simple heuristic

          let errorMessage = `Could not resolve LinkedIn profile ID for "${originalId}".\n\n`;
          errorMessage += `The Unipile API requires one of the following ID formats:\n`;
          errorMessage += `1. fsd_profile ID: "ACoAACcLjr0B..." (most reliable, from profile.id field)\n`;
          errorMessage += `2. member_urn: "urn:li:member:123456789" (from search results)\n`;
          errorMessage += `3. Numeric LinkedIn ID: "123456789"\n\n`;

          if (isCompanyPage) {
            errorMessage += `⚠️ Note: "${providerId}" appears to be a company/organization page. `;
            errorMessage += `Connection invitations can only be sent to individual profiles, not company pages.\n\n`;
          }

          errorMessage += `Recommended Solutions:\n`;
          errorMessage += `1. **Use the profile ID from search results** (BEST - Use this now):\n`;
          errorMessage += `   - When you search, check the "id" field first (e.g., "ACoAACcLjr0B...")\n`;
          errorMessage += `   - If not available, use the "member_urn" field (e.g., "urn:li:member:215108210")\n`;
          errorMessage += `   - Example: For "${providerId}", check your search results for the "id" or "member_urn" field\n\n`;
          errorMessage += `2. **Search again to auto-store profiles** (For future use):\n`;
          errorMessage += `   - Search results are now automatically stored in the database with the correct ID format\n`;
          errorMessage += `   - Run POST /api/v1/unipile/linkedin/search again to store the profiles\n`;
          errorMessage += `   - After storing, you can use the public identifier (username) and it will be found automatically\n\n`;
          errorMessage += `3. **Use existing prospect from database**:\n`;
          errorMessage += `   - If this profile was already stored, use the prospect's linkedInId field\n`;
          errorMessage += `   - Query your prospects table to find profiles by linkedInUrl: "${linkedInUrl}"\n\n`;
          errorMessage += `Note: Automatic URN lookup from username is not supported because Sales Navigator `;
          errorMessage += `search requires specific filters (location, industry, etc.) and cannot search by username alone.`;

          throw new Error(errorMessage);
        }
      }
    }

    let apiUrl = unipileConfig.dsn;

    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }

    apiUrl = apiUrl.replace(/\/$/, '');
    // Use the correct endpoint: /api/v1/users/invite (not /api/v1/linkedin/invite)
    const fullUrl = `${apiUrl}/api/v1/users/invite`;

    // Prepare request body according to Unipile API format
    // The API expects: { provider_id, account_id, message? }
    // Try different ID formats - Unipile API may accept different formats
    // Strategy: Try fsd_profile FIRST (most reliable), then fall back to other formats
    const formatsToTry: Array<{ format: string; value: string }> = [];

    // Priority 0 (HIGHEST): fsd_profile ID - most reliable format for Unipile API
    // Always try this FIRST when we have one to avoid wasting API calls
    if (/^AC[ow][A-Z0-9_-]+$/i.test(providerId)) {
      // Already an fsd_profile ID (starts with ACo or ACw)
      formatsToTry.push({ format: 'fsd_profile', value: providerId });
    }

    // Priority 1: If fsd_profile wasn't available, try the prospect's LinkedIn URL formats
    if (prospect && prospect.linkedInUrl) {
      // Extract public identifier from the prospect's URL
      const urlMatch = prospect.linkedInUrl.match(/linkedin\.com\/in\/([^\/\?]+)/i);
      if (urlMatch) {
        const publicId = urlMatch[1];
        // Try public identifier
        formatsToTry.push({ format: 'public_identifier', value: publicId });
        // Try full URL
        formatsToTry.push({ format: 'profile_url', value: prospect.linkedInUrl });
      }
    }

    // Priority 2: Handle other fsd_profile formats (URN-wrapped)
    if (/^AC[ow][A-Z0-9_-]+$/i.test(providerId)) {
      // Already added above, skip
    } else if (providerId.startsWith('urn:li:fsd_profile:')) {
      // Extract the fsd_profile ID (e.g., "urn:li:fsd_profile:ACoAAC..." → "ACoAAC...")
      const fsdId = providerId.replace('urn:li:fsd_profile:', '');
      formatsToTry.push({ format: 'fsd_profile', value: fsdId });
      // Also try with full URN as fallback
      formatsToTry.push({ format: 'fsd_profile_urn', value: providerId });
    } else if (providerId.startsWith('urn:li:member:')) {
      // For member_urn, try numeric first, then member_urn
      // Note: Unipile API often rejects member_urn, so numeric is tried first
      const numericId = providerId.replace('urn:li:member:', '');
      if (/^\d+$/.test(numericId)) {
        // Try 1: Numeric ID (extracted from member_urn)
        formatsToTry.push({ format: 'numeric', value: numericId });
        // Try 2: Full member URN (often rejected by API, but try as fallback)
        formatsToTry.push({ format: 'member_urn', value: providerId });
      } else {
        // Invalid member_urn format
        formatsToTry.push({ format: 'member_urn', value: providerId });
      }
    } else if (/^\d+$/.test(providerId)) {
      // Numeric ID only
      formatsToTry.push({ format: 'numeric', value: providerId });
    } else {
      // Not a recognized format - might be a public identifier
      // Try as-is first, then try extracting from URL if it's a URL
      if (providerId.includes('linkedin.com/in/')) {
        const urlMatch = providerId.match(/linkedin\.com\/in\/([^\/\?]+)/i);
        if (urlMatch) {
          formatsToTry.push({ format: 'public_identifier', value: urlMatch[1] });
        }
      }
      formatsToTry.push({ format: 'as_is', value: providerId });
    }

    const requestBody: any = {
      account_id: account.unipileId,
    };

    // Add optional message (max 300 chars)
    if (data.message && data.message.trim()) {
      const trimmedMessage = data.message.trim();
      if (trimmedMessage.length > 300) {
        throw new Error('Invitation message cannot exceed 300 characters');
      }
      requestBody.message = trimmedMessage;
      console.log(
        `[sendInvitation] ✅ Including invitation message (${trimmedMessage.length} chars): "${trimmedMessage.substring(0, 100)}${trimmedMessage.length > 100 ? '...' : ''}"`,
      );
    } else {
      console.log(
        `[sendInvitation] No invitation message provided, sending invitation without message`,
      );
    }

    // Try each format until one works
    let lastError: any = null;
    for (const format of formatsToTry) {
      requestBody.provider_id = format.value;
      console.log(
        `[sendInvitation] Trying format "${format.format}" with provider_id: ${format.value}`,
      );
      console.log(`[sendInvitation] Full request body:`, JSON.stringify(requestBody, null, 2));
      console.log(
        `[sendInvitation] Request includes message: ${!!requestBody.message}, message length: ${requestBody.message?.length || 0}`,
      );
      console.log(`[sendInvitation] Request URL: ${fullUrl}`);

      try {
        const response = await axios.post(fullUrl, requestBody, {
          headers: {
            'X-API-KEY': unipileConfig.accessToken,
            'Content-Type': 'application/json',
          },
          timeout: 30000,
        });

        console.log(
          `[sendInvitation] ✅ Invitation sent successfully with format "${format.format}"`,
        );
        console.log(`[sendInvitation] Response:`, JSON.stringify(response.data, null, 2));
        return response.data;
      } catch (error: any) {
        lastError = error;
        const errorDetails = {
          status: error.response?.status,
          statusText: error.response?.statusText,
          data: error.response?.data,
          message: error.message,
        };
        console.warn(
          `[sendInvitation] Format "${format.format}" failed:`,
          JSON.stringify(errorDetails, null, 2),
        );
        // Continue to next format
      }
    }

    // All formats failed
    console.error(
      `[sendInvitation] All ${formatsToTry.length} format(s) failed. Last error:`,
      lastError?.response?.data,
    );

    // Use the last error for error handling
    if (!lastError) {
      throw new Error(
        `Failed to send invitation: No valid ID format found for "${originalId}". ` +
          `Please search for this profile first using POST /api/v1/unipile/linkedin/search to get the fsd_profile ID.`,
      );
    }

    const error = lastError;

    // Check if this might be a company page
    // Company/showcase pages often have names that don't match typical person name patterns
    // Safely get LinkedIn URL - prospect might be null if not found in database
    const linkedInUrl =
      prospect && prospect.linkedInUrl
        ? prospect.linkedInUrl
        : `https://www.linkedin.com/in/${originalId}`;
    const identifier = originalId.toLowerCase();

    // Strong indicators of company/showcase pages
    const hasCompanyKeywords =
      identifier.includes('company') ||
      identifier.includes('organization') ||
      identifier.includes('showcase');
    const hasCompanyUrlPattern =
      linkedInUrl.includes('/company/') ||
      linkedInUrl.includes('/organization/') ||
      linkedInUrl.includes('/showcase/');

    // If API rejects all formats AND search fails, it's likely a company page
    // This is especially true if the identifier contains business-related keywords
    const apiRejectedAllFormats =
      error.response?.status === 400 &&
      formatsToTry.length > 1 &&
      !resolutionAttempts.searchFound &&
      !resolutionAttempts.invitationsFound;

    // Business-related identifiers that are often company pages
    const businessKeywords = [
      'consulting',
      'solutions',
      'services',
      'group',
      'partners',
      'associates',
      'enterprises',
    ];
    const hasBusinessKeyword = businessKeywords.some((keyword) => identifier.includes(keyword));

    // If API rejected all formats and identifier has business keywords, likely a company page
    const isCompanyPage =
      hasCompanyKeywords || hasCompanyUrlPattern || (apiRejectedAllFormats && hasBusinessKeyword);

    // Log the actual error from API for debugging
    console.error(`[sendInvitation] API Error:`, {
      status: error.response?.status,
      statusText: error.response?.statusText,
      detail: error.response?.data?.detail,
      message: error.response?.data?.message,
      providerIdSent:
        formatsToTry.length > 0 ? formatsToTry[formatsToTry.length - 1].value : providerId,
      originalProviderId: providerId,
      originalInput: originalId,
      formatsTried: formatsToTry.map((f) => f.format),
      isCompanyPage: isCompanyPage,
      linkedInUrl: linkedInUrl,
    });

    // If we get a format error, provide helpful guidance
    if (
      error.response?.status === 400 &&
      (error.response?.data?.detail?.includes("does not match provider's expected format") ||
        error.response?.data?.detail?.includes('Invalid parameters') ||
        error.response?.data?.detail?.includes('User ID does not match'))
    ) {
      const suggestions: string[] = [];

      if (wasPublicIdentifier) {
        // Determine accurate database status
        let dbStatus = 'Not attempted';
        if (resolutionAttempts.dbLookup) {
          if (resolutionAttempts.dbFound) {
            // Check if we actually have a URN (might be member_urn that API rejects)
            const hasUrn =
              providerId &&
              (providerId.startsWith('urn:li:') ||
                /^\d+$/.test(providerId) ||
                /^AC[ow][A-Z0-9_-]+$/i.test(providerId));
            if (hasUrn) {
              const isMemberUrn = providerId.startsWith('urn:li:member:');
              const isFsdProfile = /^AC[ow][A-Z0-9_-]+$/i.test(providerId);
              if (isMemberUrn && !isFsdProfile) {
                dbStatus = 'Found prospect with member_urn (API may reject this format)';
              } else {
                dbStatus = 'Found prospect with URN';
              }
            } else {
              dbStatus = 'Found prospect but missing URN';
            }
          } else {
            dbStatus = 'Not found in database';
          }
        }

        const searchStatus = resolutionAttempts.searchApi
          ? resolutionAttempts.searchFound
            ? 'Found URN'
            : 'Failed or not found'
          : 'Not attempted';
        const invitationsStatus = resolutionAttempts.invitationsCheck
          ? resolutionAttempts.invitationsFound
            ? 'Found URN'
            : 'Not found'
          : 'Not attempted';

        // Check if this is a company page first (most important message)
        if (isCompanyPage) {
          suggestions.push(
            `⚠️ IMPORTANT: "${originalId}" appears to be a company/organization page.`,
            `Connection invitations can ONLY be sent to individual LinkedIn profiles, not company pages.`,
            ``,
            `Company pages cannot receive connection requests. Please use an individual's profile instead.`,
            ``,
            `If you need to connect with someone at this company:`,
            `1. Search for individual employees using: POST /api/v1/unipile/linkedin/search`,
            `2. Use their individual profile URLs (e.g., linkedin.com/in/john-doe)`,
            `3. Individual profiles will have fsd_profile IDs that work with the API`,
            ``,
            `Example search for individuals at this company:`,
            `POST /api/v1/unipile/linkedin/search`,
            `{`,
            `  "keywords": "tableau",`,
            `  "company": "Tableau",`,
            `  "limit": 25`,
            `}`,
          );
        } else {
          suggestions.push(
            `The provided ID "${originalId}" is a LinkedIn public identifier (username), but the Unipile API requires a specific LinkedIn ID format.`,
            ``,
            `Resolution attempts:`,
            `- Database lookup: ${dbStatus}`,
            `- Unipile search API: ${searchStatus}`,
            `- Sent invitations check: ${invitationsStatus}`,
            ``,
            `⚠️ IMPORTANT: The Unipile API requires an fsd_profile ID format (e.g., "ACoAACcLjr0B...")`,
            `The API is rejecting both member_urn and numeric ID formats for this profile.`,
            ``,
            `Required format:`,
            `- fsd_profile ID: "ACoAACcLjr0B..." (from profile.id field in search results)`,
            ``,
            `Solution - You MUST search for this profile first:`,
            `1. Run a LinkedIn search using: POST /api/v1/unipile/linkedin/search`,
            `2. Use search filters that would include "${originalId}" in the results`,
            `3. The search results will automatically store the fsd_profile ID in the database`,
            `4. Then try sending the invitation again - it will work automatically`,
            ``,
            `Why this is needed:`,
            `- The fsd_profile ID is only available in LinkedIn search results`,
            `- It cannot be obtained from just the profile URL or member_urn`,
            `- The Unipile API requires this specific format for sending invitations`,
            ``,
            `Example search request:`,
            `POST /api/v1/unipile/linkedin/search`,
            `{`,
            `  "keywords": "${originalId.includes('-') ? originalId.replace(/-/g, ' ') : originalId}",`,
            `  "limit": 25`,
            `}`,
          );
        }
      } else {
        // We tried to use a URN but API rejected it
        const lastFormatTried =
          formatsToTry.length > 0 ? formatsToTry[formatsToTry.length - 1].value : providerId;

        // isCompanyPage is already computed above in the error handling section

        suggestions.push(
          `⚠️ The Unipile API rejected all tried ID formats for this profile.`,
          `Tried formats: ${formatsToTry.map((f) => f.format).join(', ')}`,
          `Last format tried: "${lastFormatTried}"`,
          `Original input: "${originalId}"`,
          `LinkedIn URL: ${linkedInUrl}`,
          ``,
        );

        if (isCompanyPage) {
          suggestions.push(
            `⚠️ IMPORTANT: "${originalId}" appears to be a company/organization page.`,
            `Connection invitations can ONLY be sent to individual LinkedIn profiles, not company pages.`,
            ``,
            `Company pages cannot receive connection requests. Please use an individual's profile instead.`,
            ``,
            `If you need to connect with someone at this company:`,
            `1. Search for individual employees using the search endpoint`,
            `2. Use their individual profile URLs (e.g., linkedin.com/in/john-doe)`,
            `3. Individual profiles will have fsd_profile IDs that work with the API`,
            ``,
          );
        } else {
          suggestions.push(
            `The Unipile API requires an fsd_profile ID format (e.g., "ACoAACcLjr0B...") for this profile.`,
            `Both member_urn and numeric ID formats were rejected, which means we need the fsd_profile ID.`,
            ``,
            `Formats tried: ${formatsToTry.map((f) => `${f.format}="${f.value}"`).join(', ')}`,
            ``,
            `✅ SOLUTION - You MUST search for this profile first:`,
            `1. Run a LinkedIn search: POST /api/v1/unipile/linkedin/search`,
            `2. Use search filters that would include "${originalId}" in the results`,
            `   Example: { "keywords": "${originalId.includes('-') ? originalId.replace(/-/g, ' ') : originalId}", "limit": 25 }`,
            `3. The search results will automatically store the fsd_profile ID in the database`,
            `4. Then try sending the invitation again - it will work automatically`,
            ``,
            `Why this is needed:`,
            `- The fsd_profile ID is only available in LinkedIn search results`,
            `- It cannot be obtained from member_urn or numeric ID alone`,
            `- The Unipile API requires this specific format for sending invitations`,
            ``,
            `Alternative: Check if you've sent an invitation to this profile before`,
            `- The sent invitations endpoint may have the correct format that worked previously`,
            ``,
          );
        }
      }

      throw new Error(suggestions.join('\n'));
    }

    // Re-throw with original error message for other errors
    if (error.response?.data?.detail) {
      throw new Error(error.response.data.detail);
    }
    if (error.response?.data?.message) {
      throw new Error(error.response.data.message);
    }
    if (error.message) {
      throw new Error(error.message);
    }
    // Fallback if error has no message
    throw new Error(
      `Failed to send invitation to "${originalId}". ` +
        `Unipile API returned status ${error.response?.status || 'unknown'}. ` +
        `Please search for this profile first using POST /api/v1/unipile/linkedin/search to get the fsd_profile ID.`,
    );
  }

  /**
   * Get all sent invitations for a LinkedIn account
   * This can help resolve URNs from previously sent invitations
   */
  async getSentInvitations(data: {
    tenantId: string;
    accountId?: string;
    cursor?: string;
    limit?: number;
  }) {
    const account = await prisma.linkedInAccount.findFirst({
      where: {
        tenantId: data.tenantId,
        isActive: true,
        ...(data.accountId && { id: data.accountId }),
      },
    });

    if (!account?.unipileId) {
      throw new Error('No active LinkedIn account found');
    }

    let apiUrl = unipileConfig.dsn;
    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, '');

    // Build query parameters
    const params = new URLSearchParams({
      account_id: account.unipileId,
    });

    if (data.cursor) {
      params.append('cursor', data.cursor);
    }

    const limit = Math.min(Math.max(data.limit || 10, 1), 100); // Clamp between 1 and 100
    params.append('limit', limit.toString());

    const fullUrl = `${apiUrl}/api/v1/users/invite/sent?${params.toString()}`;

    try {
      console.log(
        `[getSentInvitations] Fetching sent invitations for account: ${account.unipileId}`,
      );
      const response = await axios.get(fullUrl, {
        headers: {
          'X-API-KEY': unipileConfig.accessToken,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        timeout: 30000,
      });

      console.log(
        `[getSentInvitations] Successfully fetched invitations, count: ${response.data?.items?.length || 0}`,
      );
      return response.data;
    } catch (error: any) {
      const errorDetails = {
        status: error.response?.status,
        statusText: error.response?.statusText,
        data: error.response?.data,
        message: error.message,
      };
      console.error('[getSentInvitations] API Error:', errorDetails);

      // Provide more specific error messages
      if (error.response?.status === 401) {
        throw new Error('Authentication failed. Please reconnect your LinkedIn account.');
      }
      if (error.response?.status === 403) {
        throw new Error('Access denied. This feature may require Sales Navigator subscription.');
      }
      if (error.response?.status === 404) {
        throw new Error(
          'Sent invitations endpoint not found. This feature may not be available in your Unipile plan.',
        );
      }
      if (error.response?.status === 500) {
        throw new Error('Unipile API server error. Please try again later.');
      }

      if (error.response?.data?.detail) {
        throw new Error(error.response.data.detail);
      }
      if (error.response?.data?.message) {
        throw new Error(error.response.data.message);
      }
      throw new Error(`Failed to fetch sent invitations: ${error.message}`);
    }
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
          userId: userId || null, // Update userId if provided
        },
        create: {
          unipileId: linked.account_id,
          profileName: username,
          tenantId,
          userId: userId || null, // Set userId if provided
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

  async getTenantLinkedInAccounts(tenantId: string, userId?: string) {
    console.log(`[getTenantLinkedInAccounts] Querying accounts for tenantId: ${tenantId}, userId: ${userId || 'all users'}`);

    // Build where clause to show:
    // 1. Accounts owned by this user (userId matches)
    // 2. Accounts with null userId in this tenant (backward compatibility for existing accounts)
    //    - Only show null userId accounts if userId is provided (for logged-in users)
    //    - This allows legacy accounts to show up until they're backfilled
    const whereClause: any = {
      tenantId,
    };

    if (userId) {
      // For logged-in users, show their accounts OR legacy accounts (null userId)
      // This ensures backward compatibility while new accounts are properly tracked
      whereClause.OR = [
        { userId: userId }, // User's own accounts
        { userId: null }, // Legacy accounts with no userId (will be backfilled)
      ];
    }
    // If no userId provided, just filter by tenantId (for admin/system queries)

    const accounts = await withRetry(() =>
      prisma.linkedInAccount.findMany({
        where: whereClause,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          unipileId: true,
          profileName: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          accountType: true,
          avatarUrl: true,
          lastSyncAt: true,
          profileUrl: true,
          status: true,
          tenantId: true,
          userId: true,
          unipileToken: true,
          connectionSyncCursor: true,
          connectionSyncPage: true,
          connectionSyncTotalPages: true,
          lastConnectionSyncAt: true,
          // InMail fields - exclude if migration not applied yet
          hasSalesNavigator: true,
          dailyInmailLimit: true,
          inmailsSentToday: true,
          lastInmailResetAt: true,
        },
      })
    );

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
      // Always filter by userId to ensure users only see their own accounts
      return this.getTenantLinkedInAccounts(tenantId, userId);
    }

    if (isAdmin) {
      console.log(`[getUserLinkedInAccounts] Admin user, getting/creating admin tenant`);
      const adminTenantId = await this.getOrCreateAdminTenant(userId);
      console.log(`[getUserLinkedInAccounts] Admin tenantId: ${adminTenantId}`);
      // For admins, still filter by userId to see only their accounts
      return this.getTenantLinkedInAccounts(adminTenantId, userId);
    }

    const user = await withRetry(() =>
      prisma.user.findUnique({
        where: { id: userId },
        select: { tenantId: true, email: true },
      })
    );

    if (!user) {
      console.error(`[getUserLinkedInAccounts] User ${userId} not found in database`);
      return [];
    }

    if (!user.tenantId) {
      console.error(`[getUserLinkedInAccounts] User ${userId} has no tenantId`);
      return [];
    }

    // Always filter by userId to ensure users only see their own accounts
    return this.getTenantLinkedInAccounts(user.tenantId, userId);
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

    // Get frontend URL for redirect after authentication
    const frontendUrl = process.env.FRONTEND_URL || process.env.NEXT_PUBLIC_API_URL?.replace('/api', '') || 'http://localhost:3000';
    const successRedirectUrl = `${frontendUrl}/linkedin/auth/success`;

    console.log('[generateHostedAuthLink] Configuration:', {
      baseUrl,
      notifyUrl,
      frontendUrl,
      successRedirectUrl,
      userId,
      tenantId,
    });

    // Warn if using localhost (webhook won't work)
    if (baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1')) {
      console.warn(
        '⚠️ [generateHostedAuthLink] WARNING: API_BASE_URL is localhost. Unipile webhook callback will not work!',
      );
      console.warn(
        '⚠️ [generateHostedAuthLink] Set API_BASE_URL to your public URL (e.g., https://yourdomain.com)',
      );
    }

    const payload: any = {
      type,
      providers: ['LINKEDIN'],
      api_url: apiUrl,
      expiresOn,
      notify_url: notifyUrl,
      name: userId,
      // Add redirect URL if supported by Unipile
      redirect_url: successRedirectUrl,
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

      let accounts: any[] = [];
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
    
    console.log(`[syncAllUnipileAccounts] Fetched ${unipileAccounts.length} accounts from Unipile`);

    const results = {
      created: 0,
      updated: 0,
      errors: [] as string[],
      accounts: [] as any[],
    };

    // Get existing accounts for this tenant to know which ones to sync
    const existingTenantAccounts = await prisma.linkedInAccount.findMany({
      where: { tenantId: finalTenantId },
      select: { unipileId: true },
    });
    const existingUnipileIds = new Set(existingTenantAccounts.map((a) => a.unipileId));
    
    console.log(`[syncAllUnipileAccounts] Tenant ${finalTenantId} has ${existingUnipileIds.size} existing accounts`);

    for (const unipileAccount of unipileAccounts) {
      try {
        const accountId = unipileAccount.id || unipileAccount.account_id;
        if (!accountId) {
          console.log(`[syncAllUnipileAccounts] Skipping account - no account ID`);
          continue;
        }

        const accountName = unipileAccount.name || unipileAccount.profileName;
        console.log(`[syncAllUnipileAccounts] Processing account ${accountId} (name: ${accountName})`);

        // Check if account exists anywhere in database
        const existing = await prisma.linkedInAccount.findUnique({
          where: { unipileId: accountId },
        });

        // If account exists but belongs to different tenant, skip it
        if (existing && existing.tenantId !== finalTenantId) {
          console.log(
            `[syncAllUnipileAccounts] Skipping account ${accountId} - belongs to different tenant (${existing.tenantId} vs ${finalTenantId})`,
          );
          continue;
        }

        // If account doesn't exist anywhere, create it for this tenant
        // This handles cases where user connected via Unipile dashboard directly
        if (!existing) {
          console.log(
            `[syncAllUnipileAccounts] Account ${accountId} not found in database - will create for tenant ${finalTenantId}`,
          );
        }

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
          // Update existing account
          // Only update userId if it's not set (for backward compatibility with existing accounts)
          const accountUserId = existing.userId || (isAdmin ? null : userId);
          
          const updated = await prisma.linkedInAccount.update({
            where: { unipileId: accountId },
            data: {
              profileName: profileName || existing.profileName,
              profileUrl: profileUrl || existing.profileUrl,
              avatarUrl: avatarUrl || existing.avatarUrl,
              accountType: accountType || existing.accountType,
              status: status || existing.status,
              isActive: status === 'OK',
              userId: accountUserId, // Update userId if not already set
              lastSyncAt: new Date(),
            },
          });
          results.updated++;
          results.accounts.push(updated);
          console.log(`[syncAllUnipileAccounts] ✅ Updated account ${accountId}`);
        } else {
          // Create new account if it doesn't exist anywhere
          // This handles accounts created directly in Unipile dashboard
          const created = await prisma.linkedInAccount.create({
            data: {
              unipileId: accountId,
              tenantId: finalTenantId,
              userId: isAdmin ? null : userId, // Set userId for regular users, null for admins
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
          console.log(`[syncAllUnipileAccounts] ✅ Created new account ${accountId} for tenant ${finalTenantId}`);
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

      // Determine userId - use the userId parameter if it's a user, null if admin
      const accountUserId = isAdmin ? null : userId;
      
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
          userId: accountUserId, // Update userId to track account ownership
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

    // Determine userId - use the userId parameter if it's a user, null if admin
    const accountUserId = isAdmin ? null : userId;
    
    const newAccount = await prisma.linkedInAccount.create({
      data: {
        unipileId: accountId,
        tenantId: tenantId,
        userId: accountUserId, // Set userId to track account ownership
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

      // Determine userId - use the userId from callback if it's a user, null if admin
      const accountUserId = admin ? null : userId;
      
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
          userId: accountUserId, // Update userId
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

    // Determine userId - use the userId from callback if it's a user, null if admin
    const accountUserId = admin ? null : userId;
    
    const newAccount = await prisma.linkedInAccount.create({
      data: {
        unipileId: account_id,
        tenantId: tenantId,
        userId: accountUserId, // Set userId to track account ownership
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

  /**
   * Send a message to a connected user (prospect) via LinkedIn
   * This method first tries to create a chat, then sends the message
   * 
   * Uses the Unipile API flow:
   * 1. POST /api/v1/chats - Create or get existing chat
   * 2. POST /api/v1/messages - Send message to that chat
   */
  async sendMessageToConnectedUser(data: {
    tenantId: string;
    linkedinProfileId: string;
    message: string;
  }): Promise<{ success: boolean; conversationId?: string; messageId?: string }> {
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

    const headers = {
      'X-API-KEY': unipileConfig.accessToken,
      'Content-Type': 'application/json',
    };

    console.log(`[sendMessageToConnectedUser] 📤 Attempting to message ${data.linkedinProfileId}...`);

    // Try multiple endpoint strategies using correct Unipile API endpoints
    const strategies = [
      // Strategy 1: Use /api/v1/linkedin/message (proven working endpoint)
      async () => {
        console.log(`[sendMessageToConnectedUser] Trying: POST /api/v1/linkedin/message with attendee_provider_id...`);
        
        const response = await axios.post(
          `${apiUrl}/api/v1/linkedin/message`,
          {
            account_id: account.unipileId,
            attendee_provider_id: data.linkedinProfileId,
            text: data.message,
          },
          { headers, timeout: 30000 }
        );
        
        return {
          conversationId: response.data?.conversation_id || response.data?.chat_id,
          messageId: response.data?.message_id || response.data?.id,
        };
      },
      
      // Strategy 2: Create chat first, then send message
      async () => {
        console.log(`[sendMessageToConnectedUser] Trying: Create chat then send via /linkedin/message...`);
        
        // Step 1: Create or get existing chat
        const chatResponse = await axios.post(
          `${apiUrl}/api/v1/chats`,
          {
            account_id: account.unipileId,
            attendees_ids: [data.linkedinProfileId],
          },
          { headers, timeout: 30000 }
        );
        
        const chatId = chatResponse.data?.chat_id || chatResponse.data?.id;
        if (!chatId) {
          throw new Error('No chat_id returned from /chats endpoint');
        }
        
        console.log(`[sendMessageToConnectedUser] Chat created/found: ${chatId}`);
        
        // Step 2: Send message using linkedin/message endpoint
        const messageResponse = await axios.post(
          `${apiUrl}/api/v1/linkedin/message`,
          {
            account_id: account.unipileId,
            conversation_id: chatId,
            text: data.message,
          },
          { headers, timeout: 30000 }
        );
        
        return {
          conversationId: chatId,
          messageId: messageResponse.data?.message_id || messageResponse.data?.id,
        };
      },
      
      // Strategy 3: Use /api/v1/chats with text parameter (some APIs support this)
      async () => {
        console.log(`[sendMessageToConnectedUser] Trying: Create chat with initial message...`);
        
        const response = await axios.post(
          `${apiUrl}/api/v1/chats`,
          {
            account_id: account.unipileId,
            attendees_ids: [data.linkedinProfileId],
            text: data.message, // Include message in chat creation
          },
          { headers, timeout: 30000 }
        );
        
        return {
          conversationId: response.data?.chat_id || response.data?.id,
          messageId: response.data?.message_id || response.data?.message?.id,
        };
      },
    ];

    let lastError: any = null;
    
    for (let i = 0; i < strategies.length; i++) {
      try {
        const result = await strategies[i]();
        console.log(`[sendMessageToConnectedUser] ✅ Message sent successfully (strategy ${i + 1})`);
        return {
          success: true,
          ...result,
        };
      } catch (error: any) {
        lastError = error;
        console.warn(`[sendMessageToConnectedUser] Strategy ${i + 1} failed:`, error.response?.data?.message || error.message);
      }
    }

    // All strategies failed
    console.error(`[sendMessageToConnectedUser] ❌ All strategies failed. Last error:`, lastError?.response?.data || lastError?.message);
    throw new Error(lastError?.response?.data?.message || `Failed to send message: ${lastError?.message}`);
  }
}

export const linkedinService = new LinkedInService();
