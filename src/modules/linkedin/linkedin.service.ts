import { prisma } from '../../db/prisma/client.js';
import { unipile, unipileConfig } from '../../config/unipile.js';
import { aiChatService } from '../ai-chat/ai-chat.service.js';
import type { ConnectLinkedInInput } from './linkedin.validation.js';
import axios from 'axios';
import { detectAccountTypeFromFeatures, type AccountType } from '../../config/linkedin-limits.js';
import type { ProspectStatus } from '../../types/prisma.js';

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
   * We try multiple URL formats to find one that works with Unipile's API to test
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

    // Combine all filters into keywords for plain text searches
    // LinkedIn Sales Navigator works best with keyword searches for plain text
    const keywordParts: string[] = [];
    
    if (filters.keywords && filters.keywords.trim()) {
      keywordParts.push(filters.keywords.trim());
    }
    
    // Location - if plain text, add to keywords; if URN, use as filter
    if (filters.location && filters.location.trim()) {
      if (filters.location.startsWith('urn:li:geo:') || filters.location.startsWith('urn:li:fsd_geo:')) {
        // URN format - use as proper location filter
        queryParts.push(`geoUrn:${filters.location}`);
      } else {
        // Plain text - add to keywords
        keywordParts.push(filters.location.trim());
      }
    }

    // Industry - if plain text, add to keywords; if URN, use as filter
    if (filters.industry && filters.industry.trim()) {
      if (
        filters.industry.startsWith('urn:li:fsd_industry:') ||
        filters.industry.startsWith('urn:li:industry:')
      ) {
        // URN format - use as proper industry filter
        queryParts.push(`industry:${filters.industry}`);
      } else {
        // Plain text - add to keywords
        keywordParts.push(filters.industry.trim());
      }
    }
    
    // Add combined keywords if we have any
    if (keywordParts.length > 0) {
      queryParts.push(`keywords:${keywordParts.join(' ')}`);
    }

    // Company size
    if (filters.company_size) {
      queryParts.push(`companySize:${filters.company_size}`);
    }

    // ❗ REQUIRED - at least one filter must be provided
    if (queryParts.length === 0) {
      const providedFilters = {
        keywords: filters.keywords || '(not provided)',
        location: filters.location || '(not provided)',
        industry: filters.industry || '(not provided)',
        company_size: filters.company_size || '(not provided)',
      };
      throw new Error(
        `At least one search filter is required. ` +
        `Provided filters: ${JSON.stringify(providedFilters)}. ` +
        `Please provide at least one of: keywords, location, or industry.`
      );
    }

    // ✅ Build query string
    const queryString = queryParts.join(' AND ');

    const limit = filters.limit ?? 25;
    const offset = filters.offset ?? 0;

    return `${baseUrl}?query=(${encodeURIComponent(queryString)})&count=${limit}&start=${offset}`;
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
    const account = await prisma.linkedInAccount.findFirst({
      where: {
        tenantId: data.tenantId,
        isActive: true,
        ...(data.accountId && { id: data.accountId }),
      },
      orderBy: { lastSyncAt: 'desc' },
    });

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

    // Verify Unipile configuration
    if (!unipileConfig.dsn || !unipileConfig.accessToken) {
      throw new Error(
        'Unipile API configuration is missing. ' +
        'Please set UNIPILE_DSN and UNIPILE_ACCESS_TOKEN environment variables.'
      );
    }

    // Build base URL
    let apiUrl = unipileConfig.dsn;
    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, '');
    
    console.log('[searchLeads] Unipile API configuration:', {
      apiUrl,
      hasAccessToken: !!unipileConfig.accessToken,
      accountUnipileId: account.unipileId,
    });

    // Try multiple Unipile endpoints and request formats
    // Format 1: Try with Sales Navigator URL (original approach)
    const requestedLimit = filters.limit ?? 25;
    const initialOffset = filters.offset ?? 0;
    
    // We'll fetch multiple pages to get enough NEW users
    // If all results from first page are filtered out, fetch more pages
    const pageSize = 100; // Fetch 100 results per page
    const maxPages = 10; // Try up to 10 pages (1000 total results)
    const maxTotalResults = requestedLimit * 20; // Maximum total results to fetch across all pages

    console.log('[searchLeads] Search parameters:', {
      requestedLimit,
      pageSize,
      maxPages,
      maxTotalResults,
    });

    // Build search parameters as JSON (alternative approach)
    // Accept both URN format and plain text
    const searchParams: any = {
      keywords: filters.keywords,
    };
    
    // Location - accept both URN and plain text
    if (filters.location && filters.location.trim()) {
      if (filters.location.startsWith('urn:li:geo:') || filters.location.startsWith('urn:li:fsd_geo:')) {
        searchParams.location = filters.location;
      } else {
        // Plain text location - add to keywords
        searchParams.keywords = [filters.keywords, filters.location].filter(Boolean).join(' ');
      }
    }
    
    // Industry - accept both URN and plain text
    if (filters.industry && filters.industry.trim()) {
      if (
        filters.industry.startsWith('urn:li:fsd_industry:') ||
        filters.industry.startsWith('urn:li:industry:')
      ) {
        searchParams.industry = filters.industry;
      } else {
        // Plain text industry - add to keywords
        searchParams.keywords = [searchParams.keywords, filters.industry].filter(Boolean).join(' ');
      }
    }
    
    if (filters.company_size) {
      searchParams.company_size = filters.company_size;
    }

    // First, fetch invitation history to build exclusion list
    console.log('[searchLeads] Fetching invitation history to build exclusion list...');
    let contactedUserIds = new Set<string>();
    let contactedUrls = new Set<string>();
    
    try {
      const invitationHistory = await this.getInvitationHistory({
        tenantId: filters.tenantId,
        limit: 1000,
        includeAccepted: true,
      });

      // Add all sent/accepted/pending invitations to exclusion sets
      [...(invitationHistory.sent || []), ...(invitationHistory.accepted || []), ...(invitationHistory.pending || [])].forEach((inv: any) => {
        const userId = inv.invited_user_id || inv.invited_user_public_id || inv.public_id || inv.id;
        const url = inv.invited_user_profile_url || inv.profile_url || inv.public_profile_url;
        
        if (userId) {
          contactedUserIds.add(String(userId).toLowerCase().trim());
        }
        if (url) {
          const normalizedUrl = String(url).toLowerCase().trim();
          contactedUrls.add(normalizedUrl);
          contactedUrls.add(normalizedUrl.replace(/^https?:\/\//, '').replace(/^www\./, ''));
          const profileMatch = normalizedUrl.match(/linkedin\.com\/in\/([^\/\?]+)/);
          if (profileMatch) {
            contactedUserIds.add(profileMatch[1]);
          }
        }
      });

      // Also check database for prospects
      const dbProspects = await prisma.prospect.findMany({
        where: {
          tenantId: filters.tenantId,
          OR: [
            { status: 'CONNECTION_PENDING' },
            { status: 'CONNECTED' },
            { connectionSentAt: { not: null } },
            { connectionAcceptedAt: { not: null } },
          ],
        },
        select: {
          linkedInUrl: true,
          linkedInId: true,
        },
      });

      dbProspects.forEach((p) => {
        if (p.linkedInId) {
          contactedUserIds.add(String(p.linkedInId).toLowerCase().trim());
        }
        if (p.linkedInUrl) {
          const normalizedUrl = String(p.linkedInUrl).toLowerCase().trim();
          contactedUrls.add(normalizedUrl);
          contactedUrls.add(normalizedUrl.replace(/^https?:\/\//, '').replace(/^www\./, ''));
          const profileMatch = normalizedUrl.match(/linkedin\.com\/in\/([^\/\?]+)/);
          if (profileMatch) {
            contactedUserIds.add(profileMatch[1]);
          }
        }
      });

      console.log('[searchLeads] Exclusion list built:', {
        contactedUserIds: contactedUserIds.size,
        contactedUrls: contactedUrls.size,
      });
    } catch (historyError: any) {
      console.warn('[searchLeads] ⚠️ Failed to fetch invitation history (non-fatal):', historyError.message);
    }

    // Helper function to filter results
    const filterContactedUsers = (results: any[]): any[] => {
      return results.filter((prospect: any) => {
        const prospectUrl = prospect.public_profile_url || prospect.profile_url || prospect.linkedInUrl;
        const prospectId = String(
          prospect.public_identifier || 
          prospect.member_urn || 
          prospect.id || 
          prospect.linkedInId || 
          ''
        ).toLowerCase().trim();
        
        const normalizedUrl = prospectUrl ? String(prospectUrl).toLowerCase().trim() : '';
        const urlWithoutProtocol = normalizedUrl.replace(/^https?:\/\//, '').replace(/^www\./, '');
        const urlProfileId = normalizedUrl.match(/linkedin\.com\/in\/([^\/\?]+)/)?.[1];
        
        const isContacted = 
          contactedUserIds.has(prospectId) ||
          (urlProfileId && contactedUserIds.has(urlProfileId)) ||
          contactedUrls.has(normalizedUrl) ||
          contactedUrls.has(urlWithoutProtocol);

        return !isContacted; // Keep only new users
      });
    };

    // Build search parameters in the format that works (similar to scrapper service)
    const buildSearchParams = (offset: number, limit: number) => {
      const params: any = {
        account_id: account.unipileId,
        limit: Math.min(limit, 100),
        offset,
      };
      
      // Add keywords (combined from all plain text filters)
      if (searchParams.keywords) {
        params.keywords = searchParams.keywords;
      }
      
      // Add URN filters if present
      if (filters.location && (filters.location.startsWith('urn:li:geo:') || filters.location.startsWith('urn:li:fsd_geo:'))) {
        params.location = filters.location;
      }
      if (filters.industry && (filters.industry.startsWith('urn:li:fsd_industry:') || filters.industry.startsWith('urn:li:industry:'))) {
        params.industry = filters.industry;
      }
      if (filters.company_size) {
        params.company_size = filters.company_size;
      }
      
      return params;
    };

    // Try multiple endpoints and request formats
    // URL-based format is the PRIMARY since it's the only one that exists (returns 400 not 404)
    const endpointsToTry = [
      // Format 1: URL-based search with query format (PRIMARY - this was working before)
      {
        url: `${apiUrl}/api/v1/linkedin/search?account_id=${account.unipileId}`,
        getBody: (offset: number, limit: number) => {
          const salesNavUrl = this.buildSalesNavSearchUrl({
            ...filters,
            limit,
            offset,
          });
          // Include account_id in body as well (API might require it in both places)
          return { 
            url: salesNavUrl,
            account_id: account.unipileId 
          };
        },
        description: 'URL-based search (query format) - PRIMARY',
      },
      // Format 2: Account-specific search endpoint with direct params (fallback - may not exist)
      {
        url: `${apiUrl}/api/v1/accounts/${account.unipileId}/search/people`,
        getBody: buildSearchParams,
        description: 'Account search/people endpoint (direct params)',
      },
      // Format 3: v2 API version (try newer API)
      {
        url: `${apiUrl}/api/v2/accounts/${account.unipileId}/search/people`,
        getBody: buildSearchParams,
        description: 'Account search/people endpoint (v2 API)',
      },
      // Format 4: People search endpoint with direct params
      {
        url: `${apiUrl}/api/v1/accounts/${account.unipileId}/people/search`,
        getBody: buildSearchParams,
        description: 'People search endpoint',
      },
      // Format 5: Sales Navigator specific endpoint with direct params
      {
        url: `${apiUrl}/api/v1/accounts/${account.unipileId}/sales-navigator/search`,
        getBody: buildSearchParams,
        description: 'Sales Navigator search endpoint',
      },
      // Format 6: Sales Navigator search/people endpoint
      {
        url: `${apiUrl}/api/v1/accounts/${account.unipileId}/sales-navigator/search/people`,
        getBody: buildSearchParams,
        description: 'Sales Navigator search/people endpoint',
      },
      // Format 7: LinkedIn search/people endpoint
      {
        url: `${apiUrl}/api/v1/linkedin/search/people`,
        getBody: buildSearchParams,
        description: 'LinkedIn search/people endpoint',
      },
    ];

    let lastError: any = null;
    let workingEndpoint: any = null;

    // Try using Unipile SDK client first if available (more reliable)
    let useSDK = false;
    if (unipile) {
      try {
        const accountClient = (unipile as any).account?.client;
        if (accountClient && typeof accountClient.post === 'function') {
          console.log('[searchLeads] Unipile SDK client available, will try SDK methods first');
          useSDK = true;
        }
      } catch (sdkError) {
        console.log('[searchLeads] SDK client not available, using direct HTTP calls');
      }
    }

    // Try endpoints - use first one that works, with fallback logic
    // Start with primary endpoint, but have fallbacks ready
    workingEndpoint = endpointsToTry[0]; // Use primary endpoint by default
    
    console.log(`[searchLeads] Will try primary endpoint first: ${workingEndpoint.description}`, {
      url: workingEndpoint.url,
      useSDK,
      fallbacksAvailable: endpointsToTry.length - 1,
    });

    // Now fetch multiple pages to get enough NEW users
    console.log('[searchLeads] Fetching multiple pages to accumulate new users...');
    let allNewUsers: any[] = [];
    let totalFetched = 0;
    let totalFilteredOut = 0;
    let currentOffset = initialOffset;
    let endpointIndex = 0; // Track which endpoint we're using

    for (let page = 0; page < maxPages && allNewUsers.length < requestedLimit; page++) {
      let pageSuccess = false;
      let attempts = 0;
      let rateLimitRetries = 0; // Track consecutive 429 errors
      const maxAttempts = endpointsToTry.length; // Try all endpoints if needed
      const maxRateLimitRetries = 3; // Max retries for 429 before giving up
      
      while (!pageSuccess && attempts < maxAttempts) {
        const currentEndpoint = endpointsToTry[endpointIndex % endpointsToTry.length];
        
        try {
          const pageLimit = pageSize;
          const pageBody = currentEndpoint.getBody(currentOffset, pageLimit);
          
          console.log(`[searchLeads] Fetching page ${page + 1}/${maxPages} using ${currentEndpoint.description} (offset: ${currentOffset}, limit: ${pageLimit})...`);
          if (currentEndpoint.description.includes('URL-based')) {
            console.log(`[searchLeads] Request body:`, JSON.stringify(pageBody, null, 2));
          }

          let response: any;
          
          // Try SDK client first if available (Unipile SDK may handle rate limits better)
          if (useSDK && page === 0 && attempts === 0) {
            try {
              // Try different SDK methods for search
              const accountClient = (unipile as any).account?.client;
              const httpClient = (unipile as any).request || (unipile as any).http || (unipile as any).client;
              
              // Method 1: Try account.client.post
              if (accountClient && typeof accountClient.post === 'function') {
                console.log('[searchLeads] Trying Unipile SDK account.client.post...');
                const endpointPath = currentEndpoint.url.replace(apiUrl, '');
                response = await accountClient.post(endpointPath, pageBody);
                console.log('[searchLeads] ✅ SDK client request successful');
              }
              // Method 2: Try top-level HTTP client
              else if (httpClient && typeof httpClient.post === 'function') {
                console.log('[searchLeads] Trying Unipile SDK HTTP client...');
                response = await httpClient.post(currentEndpoint.url, pageBody, {
                  headers: {
                    'X-API-KEY': unipileConfig.accessToken,
                    'Content-Type': 'application/json',
                  },
                });
                console.log('[searchLeads] ✅ SDK HTTP client request successful');
              }
            } catch (sdkError: any) {
              console.log(`[searchLeads] SDK client failed: ${sdkError.message}, falling back to HTTP`);
              useSDK = false; // Disable SDK for subsequent attempts
            }
          }
          
          // Fallback to direct HTTP if SDK not used or failed
          if (!response) {
            response = await axios.post(currentEndpoint.url, pageBody, {
              headers: {
                'X-API-KEY': unipileConfig.accessToken,
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              timeout: 60000,
            });
          }

          // Parse response
          let pageResults = response.data;
          if (response.data?.items) pageResults = response.data.items;
          else if (response.data?.data) pageResults = response.data.data;
          else if (response.data?.results) pageResults = response.data.results;
          else if (response.data?.people) pageResults = response.data.people;

          if (!Array.isArray(pageResults)) {
            pageResults = pageResults ? [pageResults] : [];
          }

          if (pageResults.length === 0) {
            console.log(`[searchLeads] No more results available at page ${page + 1}`);
            pageSuccess = true; // Mark as success (no results is valid)
            break; // No more results
          }

          totalFetched += pageResults.length;
          console.log(`[searchLeads] Page ${page + 1}: Fetched ${pageResults.length} results (total fetched: ${totalFetched})`);

          // Filter out already contacted users
          const newUsersFromPage = filterContactedUsers(pageResults);
          const filteredOutFromPage = pageResults.length - newUsersFromPage.length;
          totalFilteredOut += filteredOutFromPage;

          console.log(`[searchLeads] Page ${page + 1}: ${newUsersFromPage.length} new users, ${filteredOutFromPage} filtered out`);

          // Add new users to accumulated list
          allNewUsers.push(...newUsersFromPage);

          // If we have enough new users, stop fetching
          if (allNewUsers.length >= requestedLimit) {
            console.log(`[searchLeads] ✅ Got enough new users (${allNewUsers.length} >= ${requestedLimit}), stopping pagination`);
            pageSuccess = true;
            break;
          }

          // If this page had no new users, continue to next page
          if (newUsersFromPage.length === 0) {
            console.log(`[searchLeads] Page ${page + 1} had no new users, fetching next page...`);
            currentOffset += pageLimit;
            pageSuccess = true; // Mark as success, continue to next page
            continue;
          }

          // Update offset for next page
          currentOffset += pageLimit;
          pageSuccess = true; // Mark as successful
          workingEndpoint = currentEndpoint; // Remember working endpoint

          // If we've fetched too many total results, stop
          if (totalFetched >= maxTotalResults) {
            console.log(`[searchLeads] Reached max total results (${maxTotalResults}), stopping pagination`);
            break;
          }
        } catch (pageError: any) {
          console.warn(`[searchLeads] ⚠️ Endpoint ${currentEndpoint.description} failed:`, {
            status: pageError.response?.status,
            message: pageError.message,
          });
          
          // If 429 (rate limit), wait and retry the same endpoint (with exponential backoff)
          if (pageError.response?.status === 429) {
            rateLimitRetries++;
            
            // If we've hit rate limit too many times, give up on this page
            if (rateLimitRetries > maxRateLimitRetries) {
              console.error(`[searchLeads] ❌ Rate limited (429) ${rateLimitRetries} times, giving up on this page`);
              // Return empty results with rate limit warning - but mark as success so frontend can show a helpful message
              return {
                success: true,
                results: [],
                total: 0,
                originalTotal: 0,
                filteredOut: 0,
                limit: requestedLimit,
                offset: initialOffset,
                nextOffset: initialOffset,
                hasMore: false,
                pagesFetched: page,
                warning: `The Unipile API is currently rate-limiting requests. Please wait a few minutes and try again. This is a temporary limitation and your search will work once the rate limit clears.`,
                account: {
                  id: account.id,
                  profileName: account.profileName,
                },
              };
            }
            
            // Exponential backoff: 10s, 20s, 40s, etc. (longer waits to respect rate limits)
            const baseWaitTime = 10;
            const waitTime = Math.min(baseWaitTime * Math.pow(2, rateLimitRetries - 1), 120); // Cap at 120s (2 minutes)
            const retryAfter = parseInt(pageError.response?.headers?.['retry-after'] || String(waitTime), 10);
            const actualWaitTime = Math.max(retryAfter, waitTime);
            
            console.log(`[searchLeads] ⚠️ Rate limited (429) on ${currentEndpoint.description} (retry ${rateLimitRetries}/${maxRateLimitRetries}), waiting ${actualWaitTime}s before retry...`);
            await new Promise(resolve => setTimeout(resolve, actualWaitTime * 1000));
            // Don't increment attempts for rate limits - retry same endpoint
            continue;
          }
          
          // Reset rate limit retry counter for non-429 errors
          rateLimitRetries = 0;
          
          // Increment attempts for all other errors
          attempts++;
          
          // If 404, try next endpoint
          if (pageError.response?.status === 404) {
            console.log(`[searchLeads] Endpoint ${currentEndpoint.description} returned 404, trying next endpoint...`);
            endpointIndex++; // Try next endpoint
            if (attempts >= maxAttempts) {
              // All endpoints failed with 404 - return empty results with warning
              console.error(`[searchLeads] ❌ All ${maxAttempts} endpoints returned 404`);
              console.error(`[searchLeads] Tried endpoints:`, endpointsToTry.map(e => `${e.description}: ${e.url}`));
              console.error(`[searchLeads] API configuration:`, {
                apiUrl,
                accountUnipileId: account.unipileId,
                hasAccessToken: !!unipileConfig.accessToken,
              });
              
              // Return empty results instead of throwing - allows frontend to show helpful message
              return {
                success: true,
                results: [],
                total: 0,
                originalTotal: 0,
                filteredOut: 0,
                limit: requestedLimit,
                offset: initialOffset,
                nextOffset: initialOffset,
                hasMore: false,
                pagesFetched: 0,
                warning: 'All Unipile search endpoints returned 404. The API endpoints may have changed or Sales Navigator search is not available in your plan. Please verify your Unipile API configuration.',
                account: {
                  id: account.id,
                  profileName: account.profileName,
                },
              };
            }
            continue; // Try next endpoint
          }
          
          // If 400/422, log detailed error and try next endpoint
          if (pageError.response?.status === 400 || pageError.response?.status === 422) {
            const errorData = pageError.response?.data;
            const errorMsg = errorData?.message || errorData?.detail || pageError.message;
            console.log(`[searchLeads] Endpoint ${currentEndpoint.description} returned ${pageError.response.status}:`, {
              message: errorMsg,
              errorData: errorData ? JSON.stringify(errorData).substring(0, 500) : 'No error data',
              requestUrl: currentEndpoint.url,
            });
            endpointIndex++;
            attempts++;
            if (attempts >= maxAttempts) {
              console.error(`[searchLeads] ❌ All endpoints returned ${pageError.response?.status || 'error'}`);
              
              // Return empty results with error details
              return {
                success: false,
                results: [],
                total: 0,
                originalTotal: 0,
                filteredOut: 0,
                limit: requestedLimit,
                offset: initialOffset,
                nextOffset: initialOffset,
                hasMore: false,
                pagesFetched: 0,
                error: `All endpoints returned errors. Last error: ${errorMsg}. Please check your search filters (keywords, location, industry) and try again.`,
                account: {
                  id: account.id,
                  profileName: account.profileName,
                },
              };
            }
            continue; // Try next endpoint
          }
          
          // For other errors (network, timeout, etc.), try next endpoint
          const errorStatus = pageError.response?.status;
          const errorMsg = pageError.message || 'Unknown error';
          console.log(`[searchLeads] Error with ${currentEndpoint.description} (status: ${errorStatus || 'N/A'}): ${errorMsg}, trying next endpoint...`);
          endpointIndex++;
          if (attempts >= maxAttempts) {
            console.error(`[searchLeads] ❌ All endpoints failed`);
            
            // Return empty results with error
            return {
              success: false,
              results: [],
              total: 0,
              originalTotal: 0,
              filteredOut: 0,
              limit: requestedLimit,
              offset: initialOffset,
              nextOffset: initialOffset,
              hasMore: false,
              pagesFetched: 0,
              error: `All endpoints failed. Last error: ${errorMsg} (status: ${errorStatus || 'N/A'}). Please check your network connection and Unipile API configuration.`,
              account: {
                id: account.id,
                profileName: account.profileName,
              },
            };
          }
          continue; // Try next endpoint
        }
      }
      
      // If we couldn't get results from any endpoint, break
      if (!pageSuccess) {
        break;
      }
    }

    // Limit to requested amount
    const finalResults = allNewUsers.slice(0, requestedLimit);

    // If we got no results after trying multiple pages, provide helpful error
    if (finalResults.length === 0 && totalFetched === 0) {
      // Check if it's an endpoint issue or a search issue
      const errorMessage = 
        `No results found. ` +
        `Possible reasons:\n` +
        `1. Search criteria too specific - try broader keywords\n` +
        `2. All results filtered out (already contacted)\n` +
        `3. Unipile API endpoints may have changed\n\n` +
        `Try:\n` +
        `- Using only Keywords (most reliable)\n` +
        `- Broader search terms\n` +
        `- Checking Unipile API documentation`;
      
      throw new Error(errorMessage);
    }

    console.log('[searchLeads] ✅ Pagination complete:', {
      pagesFetched: Math.min(maxPages, Math.ceil(totalFetched / pageSize) || 0),
      totalFetched,
      totalFilteredOut,
      newUsersFound: allNewUsers.length,
      returning: finalResults.length,
    });

    // Automatically store results in database for easier lookup when sending invitations
    console.log('[searchLeads] Storing search results in database...');
    try {
      await this.storeSearchResults(filters.tenantId, account.id, finalResults);
      console.log('[searchLeads] ✅ Search results stored successfully');
    } catch (storeError: any) {
      console.warn(
        '[searchLeads] ⚠️ Failed to store search results (non-fatal):',
        storeError.message,
      );
    }

    console.log('[searchLeads] ====== END ======');

    return {
      success: true,
      results: finalResults, // Return only new users
      total: finalResults.length,
      originalTotal: totalFetched, // Total fetched across all pages
      filteredOut: totalFilteredOut, // Total filtered out across all pages
      limit: requestedLimit,
      offset: initialOffset,
      nextOffset: initialOffset + finalResults.length,
      hasMore: allNewUsers.length > requestedLimit, // More new users available
      pagesFetched: Math.min(maxPages, Math.ceil(totalFetched / pageSize)),
      account: {
        id: account.id,
        profileName: account.profileName,
      },
    };
  }

  /**
   * 👤 Get LinkedIn Followers
   * Uses Unipile endpoint: GET /api/v1/users/followers
   */
  async getFollowers(data: { tenantId: string; cursor?: string; limit?: number }) {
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
        console.log(
          `[storeSearchResults] ✅ Stored: ${profile.name || profile.first_name} (${publicIdentifier}) with URN: ${memberUrn || 'none'}`,
        );
      } catch (error: any) {
        errors++;
        console.warn(
          `[storeSearchResults] ❌ Failed to store profile ${profile.name || publicIdentifier}:`,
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
    // Strategy: Try multiple formats including URL, public identifier, fsd_profile, numeric, and URN
    const formatsToTry: Array<{ format: string; value: string }> = [];

    // Priority 0: If we have the prospect's LinkedIn URL, try the public identifier and full URL
    if (prospect && prospect.linkedInUrl) {
      // Extract public identifier from the prospect's URL
      const urlMatch = prospect.linkedInUrl.match(/linkedin\.com\/in\/([^\/\?]+)/i);
      if (urlMatch) {
        const publicId = urlMatch[1];
        // Try public identifier (this might be what Unipile expects)
        formatsToTry.push({ format: 'public_identifier', value: publicId });
        // Try full URL
        formatsToTry.push({ format: 'profile_url', value: prospect.linkedInUrl });
      }
    }

    // Priority 1: fsd_profile ID (most reliable format for Unipile API)
    if (/^AC[ow][A-Z0-9_-]+$/i.test(providerId)) {
      // Already an fsd_profile ID (starts with ACo or ACw)
      formatsToTry.push({ format: 'fsd_profile', value: providerId });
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
      console.log(`[sendInvitation] No invitation message provided, sending invitation without message`);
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
      const suggestions = [];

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
   * Send a message to a connected user (for AI chat)
   * Uses the Unipile API to send messages to already connected users
   */
  async sendMessageToConnectedUser(data: {
    tenantId: string;
    linkedinProfileId: string;
    message: string;
  }) {
    console.log(`[sendMessageToConnectedUser] Attempting to send message:`, {
      tenantId: data.tenantId,
      linkedinProfileId: data.linkedinProfileId,
      messageLength: data.message?.length || 0,
    });

    const account = await prisma.linkedInAccount.findFirst({
      where: { tenantId: data.tenantId, isActive: true },
    });

    if (!account?.unipileId) {
      console.error(`[sendMessageToConnectedUser] ❌ No active LinkedIn account found for tenant ${data.tenantId}`);
      throw new Error('No active LinkedIn account found');
    }

    console.log(`[sendMessageToConnectedUser] Found LinkedIn account:`, {
      accountId: account.id,
      unipileId: account.unipileId,
      profileName: account.profileName,
    });

    // Find the prospect to get the proper LinkedIn ID
    // Try multiple matching strategies - first with CONNECTED status
    let prospect = await prisma.prospect.findFirst({
      where: {
        tenantId: data.tenantId,
        OR: [
          { linkedInId: data.linkedinProfileId },
          { linkedInUrl: data.linkedinProfileId },
          { linkedInUrl: { contains: data.linkedinProfileId } },
        ],
        status: 'CONNECTED', // Only send to connected users
      },
    });

    // If not found with CONNECTED status, try without status filter to see if prospect exists
    if (!prospect) {
      prospect = await prisma.prospect.findFirst({
        where: {
          tenantId: data.tenantId,
          OR: [
            { linkedInId: data.linkedinProfileId },
            { linkedInUrl: data.linkedinProfileId },
            { linkedInUrl: { contains: data.linkedinProfileId } },
          ],
        },
      });
    }

    if (!prospect) {
      // Try to find prospect without status filter to see if it exists but not connected
      const prospectAnyStatus = await prisma.prospect.findFirst({
        where: {
          tenantId: data.tenantId,
          OR: [
            { linkedInId: data.linkedinProfileId },
            { linkedInUrl: { contains: data.linkedinProfileId } },
          ],
        },
      });

      if (prospectAnyStatus) {
        console.error(`[sendMessageToConnectedUser] ❌ Prospect found but status is ${prospectAnyStatus.status}, not CONNECTED:`, {
          prospectId: prospectAnyStatus.id,
          fullName: prospectAnyStatus.fullName,
          status: prospectAnyStatus.status,
          linkedInId: prospectAnyStatus.linkedInId,
          linkedInUrl: prospectAnyStatus.linkedInUrl,
        });
        throw new Error(`Prospect found but status is ${prospectAnyStatus.status}, not CONNECTED`);
      } else {
        console.error(`[sendMessageToConnectedUser] ❌ Prospect not found:`, {
          tenantId: data.tenantId,
          linkedinProfileId: data.linkedinProfileId,
        });
        throw new Error(`Prospect not found or not connected: ${data.linkedinProfileId}`);
      }
    }

    console.log(`[sendMessageToConnectedUser] Found prospect:`, {
      prospectId: prospect.id,
      fullName: prospect.fullName,
      status: prospect.status,
      linkedInId: prospect.linkedInId,
      linkedInUrl: prospect.linkedInUrl,
    });

    // Get the proper LinkedIn ID (fsd_profile format preferred)
    const linkedInId = prospect.linkedInId || data.linkedinProfileId;

    let apiUrl = unipileConfig.dsn;
    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, '');

    // Try to find or create a conversation first
    let conversation = await prisma.conversation.findFirst({
      where: {
        prospectId: prospect.id,
      },
    });

    // If no conversation exists, we'll need to send via the message API
    // Unipile API endpoint for sending messages: /api/v1/users/message
    const fullUrl = `${apiUrl}/api/v1/users/message`;

    console.log(`[sendMessageToConnectedUser] Sending message via Unipile:`, {
      url: fullUrl,
      account_id: account.unipileId,
      provider_id: linkedInId,
      messageLength: data.message?.length || 0,
    });

    try {
      const response = await axios.post(
        fullUrl,
        {
          account_id: account.unipileId,
          provider_id: linkedInId,
          text: data.message,
        },
        {
          headers: {
            'X-API-KEY': unipileConfig.accessToken,
            'Content-Type': 'application/json',
          },
        },
      );

      console.log(`[sendMessageToConnectedUser] ✅ Message sent to ${prospect.fullName}`, {
        responseStatus: response.status,
        responseData: response.data,
      });
      return response.data;
    } catch (error: any) {
      console.error(`[sendMessageToConnectedUser] ❌ Failed to send message:`, {
        error: error.message,
        responseStatus: error.response?.status,
        responseData: error.response?.data,
        requestData: {
          account_id: account.unipileId,
          provider_id: linkedInId,
          messageLength: data.message?.length || 0,
        },
        prospectId: prospect.id,
        prospectStatus: prospect.status,
      });
      throw new Error(`Failed to send message: ${error.response?.data?.message || error.response?.data?.detail || error.message}`);
    }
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
