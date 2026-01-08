import { prisma } from '../../db/prisma/client.js';
import { unipile, unipileConfig } from '../../config/unipile.js';
import { scraperQueue } from '../../queues/scraper.queue.js';
import type { ProspectStatus } from '../../types/prisma.js';
import axios from 'axios';

/**
 * Sales Navigator Scraper Service
 * Handles LinkedIn Sales Navigator scraping via Unipile
 */

interface SearchFilters {
  jobTitles?: string;
  locations?: string;
  companies?: string;
  industries?: string;
  keywords?: string;
}

interface ScrapedProfile {
  linkedInUrl: string;
  linkedInId?: string;
  salesNavId?: string;      // Step 2: Sales Navigator specific ID
  attendeeId?: string;      // Step 2: Unique identifier for duplicate checking
  firstName: string;
  lastName: string;
  fullName: string;
  headline?: string;
  location?: string;
  company?: string;
  position?: string;
  avatarUrl?: string;
  summary?: string;         // Step 2: Profile summary
  jobDescription?: string;  // Step 2: Job description
  isOpenProfile?: boolean;  // Step 2: Open Profile status (free InMail)
}

class ScraperService {
  /**
   * Convert filters → Sales Navigator URL (for fallback scraping)
   */
  private buildSalesNavSearchUrl(filters: SearchFilters): string {
    const parts: string[] = [];

    if (filters.jobTitles) parts.push(filters.jobTitles);
    if (filters.companies) parts.push(filters.companies);
    if (filters.industries) parts.push(filters.industries);
    if (filters.locations) parts.push(filters.locations);
    if (filters.keywords) parts.push(filters.keywords);

    if (parts.length === 0) {
      throw new Error("At least one filter is required");
    }

    const keywordString = parts.join(" ");

    return `https://www.linkedin.com/sales/search/people?query=(keywords:${encodeURIComponent(
      keywordString
    )})`;
  }

  /**
   * Queue Sales Navigator scraping job with filters
   * This method tries Unipile API first, falls back to URL scraping
   */
  async queueSalesNavScrapeFromFilters(
    tenantId: string,
    linkedInAccountId: string,
    filters: SearchFilters,
    limit: number
  ) {
    const searchUrl = this.buildSalesNavSearchUrl(filters);

    await scraperQueue.add("sales-nav-scrape", {
      tenantId,
      linkedInAccountId,
      searchUrl,
      filters, // Pass filters for API search
      limit,
    });
  }

  /**
   * Search and store profiles - called by worker
   * Uses Unipile API for structured data, falls back to URL scraping
   */
  async searchAndStoreProfiles(
    tenantId: string,
    linkedInAccountId: string,
    unipileId: string,
    filters: SearchFilters,
    limit: number = 50
  ) {
    try {
      console.log(`[searchAndStoreProfiles] 🔍 Searching with filters:`, filters);
      console.log(`[searchAndStoreProfiles] Using Unipile ID: ${unipileId}`);

      // Try Unipile API first for structured data
      let profiles: ScrapedProfile[] = [];
      let usedFallback = false;

      try {
        const searchResult = await this.searchProfilesViaUnipile(unipileId, filters, limit);
        profiles = searchResult.profiles;
        
        if (searchResult.searchUnavailable || profiles.length === 0) {
          if (searchResult.searchUnavailable) {
            console.log(`[searchAndStoreProfiles] ⚠️ Unipile API search unavailable - all endpoints returned 404`);
            console.log(`[searchAndStoreProfiles] 💡 Profile search is NOT available via Unipile API`);
            console.log(`[searchAndStoreProfiles] 💡 This feature may not be included in your plan or may not exist`);
            console.log(`[searchAndStoreProfiles] 💡 Please contact Unipile support or use manual profile import`);
          } else {
            console.log(`[searchAndStoreProfiles] ⚠️ Unipile API search returned no results, will use fallback scraping`);
          }
          usedFallback = true;
        } else {
          console.log(`[searchAndStoreProfiles] ✅ Found ${profiles.length} profiles via Unipile API`);
        }
      } catch (error: any) {
        console.warn(`[searchAndStoreProfiles] Unipile API failed: ${error.message}, using fallback`);
        usedFallback = true;
      }

      // Fallback to URL scraping via Unipile HTTP API
      if (usedFallback && unipileConfig.enabled) {
        try {
          const searchUrl = this.buildSalesNavSearchUrl(filters);
          console.log(`[searchAndStoreProfiles] 🔄 Using fallback URL scraping via Unipile HTTP API`);
          console.log(`[searchAndStoreProfiles] Search URL: ${searchUrl}`);
          
          let apiUrl = unipileConfig.dsn;
          const apiKey = unipileConfig.accessToken;
          
          if (!apiUrl.startsWith("http://") && !apiUrl.startsWith("https://")) {
            apiUrl = `https://${apiUrl}`;
          }
          apiUrl = apiUrl.replace(/\/$/, "");

          // Step 1: Open Sales Navigator search page - try multiple endpoint variations
          console.log(`[searchAndStoreProfiles] Step 1: Opening Sales Navigator URL...`);
          const browserOpenEndpoints = [
            `${apiUrl}/api/v1/accounts/${unipileId}/browser/open`,
            `${apiUrl}/api/v1/accounts/${unipileId}/browser/navigate`,
            `${apiUrl}/api/v1/browser/open`,
            `${apiUrl}/api/v1/browser/navigate`,
          ];

          let browserOpened = false;
          for (const endpoint of browserOpenEndpoints) {
            try {
              console.log(`[searchAndStoreProfiles] Trying browser open endpoint: ${endpoint}`);
              await axios.post(
                endpoint,
                { url: searchUrl },
                {
                  headers: {
                    'X-API-KEY': apiKey,
                    'Content-Type': 'application/json',
                  },
                  timeout: 30000,
                }
              );
              browserOpened = true;
              console.log(`[searchAndStoreProfiles] ✅ Successfully opened browser with ${endpoint}`);
              break;
            } catch (error: any) {
              console.log(`[searchAndStoreProfiles] ❌ Failed ${endpoint}: ${error.response?.status || error.message}`);
              if (endpoint === browserOpenEndpoints[browserOpenEndpoints.length - 1]) {
                throw new Error(`All browser open endpoints failed. Last error: ${error.message}`);
              }
            }
          }

          if (!browserOpened) {
            throw new Error('Failed to open browser - all endpoints failed');
          }

          // Step 2: Wait for page to load
          console.log(`[searchAndStoreProfiles] Step 2: Waiting 10 seconds for page load...`);
          await new Promise((r) => setTimeout(r, 10000));

          // Step 3: Extract profile URLs from the page - try multiple endpoint variations
          console.log(`[searchAndStoreProfiles] Step 3: Extracting profile links...`);
          const browserExtractEndpoints = [
            `${apiUrl}/api/v1/accounts/${unipileId}/browser/extract`,
            `${apiUrl}/api/v1/accounts/${unipileId}/browser/query`,
            `${apiUrl}/api/v1/browser/extract`,
            `${apiUrl}/api/v1/browser/query`,
          ];

          let extractResponse: any = null;
          for (const endpoint of browserExtractEndpoints) {
            try {
              console.log(`[searchAndStoreProfiles] Trying browser extract endpoint: ${endpoint}`);
              extractResponse = await axios.post(
                endpoint,
                {
                  selector: "a[href*='linkedin.com/sales/lead/']",
                  attribute: "href",
                  limit: limit,
                },
                {
                  headers: {
                    'X-API-KEY': apiKey,
                    'Content-Type': 'application/json',
                  },
                  timeout: 30000,
                }
              );
              console.log(`[searchAndStoreProfiles] ✅ Successfully extracted with ${endpoint}`);
              break;
            } catch (error: any) {
              console.log(`[searchAndStoreProfiles] ❌ Failed ${endpoint}: ${error.response?.status || error.message}`);
              if (endpoint === browserExtractEndpoints[browserExtractEndpoints.length - 1]) {
                throw new Error(`All browser extract endpoints failed. Last error: ${error.message}`);
              }
            }
          }

          if (!extractResponse) {
            throw new Error('Failed to extract data - all endpoints failed');
          }

          const extractedData = extractResponse.data?.data || extractResponse.data?.results || extractResponse.data;
          console.log(`[searchAndStoreProfiles] Extracted data:`, extractedData);

          if (Array.isArray(extractedData) && extractedData.length > 0) {
            // Convert Sales Navigator URLs to regular LinkedIn profile URLs
            profiles = extractedData
              .filter((url: string) => url && typeof url === 'string')
              .map((salesNavUrl: string) => {
                // Extract profile identifier from Sales Navigator URL
                // Format: /sales/lead/ACwAA...
                const linkedInUrl = salesNavUrl.includes('linkedin.com') 
                  ? salesNavUrl 
                  : `https://www.linkedin.com${salesNavUrl}`;
                
                return {
                  linkedInUrl,
                  firstName: 'Unknown',
                  lastName: 'Unknown',
                  fullName: 'Unknown',
                };
              });
            
            console.log(`[searchAndStoreProfiles] ✅ Extracted ${profiles.length} profile URLs via fallback`);
          } else {
            console.warn(`[searchAndStoreProfiles] ⚠️ No profile URLs extracted from Sales Navigator`);
          }
        } catch (fallbackError: any) {
          console.error(`[searchAndStoreProfiles] Fallback scraping failed: ${fallbackError.message}`);
          console.error(`[searchAndStoreProfiles] Error response:`, fallbackError.response?.data);
          console.error(`[searchAndStoreProfiles] Error status:`, fallbackError.response?.status);
        }
      } else if (usedFallback) {
        console.warn(`[searchAndStoreProfiles] ⚠️ Fallback needed but Unipile not configured`);
      }

      // Store prospects in database
      const storedProspects = await this.storeProspects(
        tenantId,
        linkedInAccountId,
        profiles
      );
      
      return {
        count: profiles.length,
        created: storedProspects.created,
        duplicates: storedProspects.duplicates,
        prospects: storedProspects.prospects,
        method: usedFallback ? 'url-scraping' : 'api',
      };
    } catch (error: any) {
      console.error('[searchAndStoreProfiles] Error:', error);
      throw error;
    }
  }

  /**
   * Search profiles via Unipile API
   * Tries multiple endpoints for compatibility
   */
  private async searchProfilesViaUnipile(
    unipileId: string,
    filters: SearchFilters,
    limit: number
  ): Promise<{ profiles: ScrapedProfile[]; searchUnavailable?: boolean }> {
    if (!unipileId || !unipileConfig.enabled) {
      throw new Error('Unipile is not configured properly');
    }

    console.log(`[searchProfilesViaUnipile] 🔍 Searching via Unipile API`);
    console.log(`[searchProfilesViaUnipile] Account: ${unipileId}, Limit: ${limit}`);

    let apiUrl = unipileConfig.dsn;
    const apiKey = unipileConfig.accessToken;

    if (!apiUrl.startsWith("http://") && !apiUrl.startsWith("https://")) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, "");

    // First, try to fetch account details to check capabilities
    try {
      console.log(`[searchProfilesViaUnipile] Checking account capabilities...`);
      const accountResponse = await axios.get(
        `${apiUrl}/api/v1/accounts/${unipileId}`,
        {
          headers: {
            'X-API-KEY': apiKey,
            'Content-Type': 'application/json',
          },
          timeout: 10000,
        }
      );
      const accountData = accountResponse.data;
      console.log(`[searchProfilesViaUnipile] ✅ Account details fetched successfully`);
      console.log(`[searchProfilesViaUnipile] Account status: ${accountData?.status || 'unknown'}`);
      console.log(`[searchProfilesViaUnipile] Account type: ${accountData?.account_type || accountData?.type || 'unknown'}`);
      if (accountData?.connection_params?.im?.premiumFeatures) {
        console.log(`[searchProfilesViaUnipile] Premium features:`, accountData.connection_params.im.premiumFeatures);
      }
      if (accountData?.connection_params?.im?.account_type) {
        console.log(`[searchProfilesViaUnipile] LinkedIn account type: ${accountData.connection_params.im.account_type}`);
      }
    } catch (accountError: any) {
      console.warn(`[searchProfilesViaUnipile] ⚠️ Could not fetch account details: ${accountError.message}`);
      if (accountError.response?.status) {
        console.warn(`[searchProfilesViaUnipile] ⚠️ Account details endpoint returned: ${accountError.response.status}`);
      }
    }

    // Try Unipile SDK first if available - check multiple possible method names
    if (unipile) {
      // Log SDK structure for debugging
      console.log(`[searchProfilesViaUnipile] Inspecting Unipile SDK structure...`);
      const sdkKeys = Object.keys(unipile as any);
      console.log(`[searchProfilesViaUnipile] SDK top-level keys:`, sdkKeys);
      
      // Check for nested namespaces
      if ((unipile as any).account) {
        console.log(`[searchProfilesViaUnipile] SDK has 'account' namespace with keys:`, Object.keys((unipile as any).account));
      }
      if ((unipile as any).search) {
        console.log(`[searchProfilesViaUnipile] SDK has 'search' namespace with keys:`, Object.keys((unipile as any).search));
      }
      if ((unipile as any).linkedin) {
        console.log(`[searchProfilesViaUnipile] SDK has 'linkedin' namespace with keys:`, Object.keys((unipile as any).linkedin));
      }

      const searchParams: any = {
        account_id: unipileId,
        limit: Math.min(limit, 100),
      };

      if (filters.jobTitles) {
        searchParams.job_titles = filters.jobTitles.split(',').map(t => t.trim()).filter(Boolean);
      }
      if (filters.locations) {
        searchParams.locations = filters.locations.split(',').map(l => l.trim()).filter(Boolean);
      }
      if (filters.companies) {
        searchParams.companies = filters.companies.split(',').map(c => c.trim()).filter(Boolean);
      }
      if (filters.industries) {
        searchParams.industries = filters.industries.split(',').map(i => i.trim()).filter(Boolean);
      }
      if (filters.keywords) {
        searchParams.keywords = filters.keywords;
      }

      // Try different SDK method names and namespaces
      const sdkMethods = [
        { name: 'searchPeople', method: (unipile as any).searchPeople },
        { name: 'search.people', method: (unipile as any).search?.people },
        { name: 'search.salesNavigator', method: (unipile as any).search?.salesNavigator },
        { name: 'salesNavigator.search', method: (unipile as any).salesNavigator?.search },
        { name: 'salesNavigator.searchPeople', method: (unipile as any).salesNavigator?.searchPeople },
        { name: 'linkedin.search', method: (unipile as any).linkedin?.search },
        { name: 'linkedin.searchPeople', method: (unipile as any).linkedin?.searchPeople },
        { name: 'account.search', method: (unipile as any).account?.search },
        { name: 'account.searchPeople', method: (unipile as any).account?.searchPeople },
      ].filter(item => typeof item.method === 'function');

      for (const { name, method } of sdkMethods) {
        try {
          console.log(`[searchProfilesViaUnipile] Trying Unipile SDK method: ${name}`);
          const sdkResults = await method(searchParams);
          const profiles = this.transformUnipileResults(sdkResults?.data || sdkResults || []);
          if (profiles.length > 0) {
            console.log(`[searchProfilesViaUnipile] ✅ SDK returned ${profiles.length} profiles`);
            return { profiles };
          }
        } catch (sdkError: any) {
          console.warn(`[searchProfilesViaUnipile] SDK method ${name} failed: ${sdkError.message}`);
          // Continue to next method
        }
      }

      // Try using SDK's internal HTTP client if available
      const accountClient = (unipile as any).account?.client;
      if (accountClient) {
        console.log(`[searchProfilesViaUnipile] SDK has account.client, inspecting available methods...`);
        const clientMethods = Object.keys(accountClient).filter(key => typeof accountClient[key] === 'function');
        console.log(`[searchProfilesViaUnipile] account.client methods:`, clientMethods);
        
        // Try different HTTP client methods
        const httpMethods = ['post', 'request', 'call', 'execute', 'send'];
        for (const methodName of httpMethods) {
          if (typeof accountClient[methodName] === 'function') {
            try {
              console.log(`[searchProfilesViaUnipile] Trying account.client.${methodName}()...`);
              let sdkResponse;
              
              if (methodName === 'post') {
                sdkResponse = await accountClient.post(`/api/v1/accounts/${unipileId}/search/people`, searchParams);
              } else if (methodName === 'request') {
                sdkResponse = await accountClient.request({
                  method: 'POST',
                  url: `/api/v1/accounts/${unipileId}/search/people`,
                  data: searchParams,
                });
              } else {
                // Try generic call
                sdkResponse = await accountClient[methodName](`/api/v1/accounts/${unipileId}/search/people`, searchParams);
              }
              
              const profiles = this.transformUnipileResults(sdkResponse?.data?.data || sdkResponse?.data || sdkResponse || []);
              if (profiles.length > 0) {
                console.log(`[searchProfilesViaUnipile] ✅ SDK account.client.${methodName} returned ${profiles.length} profiles`);
                return { profiles };
              }
            } catch (httpError: any) {
              console.warn(`[searchProfilesViaUnipile] account.client.${methodName} failed: ${httpError.message}`);
            }
          }
        }
      }
      
      // Also check for top-level client
      if ((unipile as any).request || (unipile as any).http || (unipile as any).client) {
        console.log(`[searchProfilesViaUnipile] SDK has top-level HTTP client, trying direct API call via SDK...`);
        try {
          const httpClient = (unipile as any).request || (unipile as any).http || (unipile as any).client;
          const clientMethods = Object.keys(httpClient).filter(key => typeof httpClient[key] === 'function');
          console.log(`[searchProfilesViaUnipile] Top-level client methods:`, clientMethods);
          
          // Try POST if available
          if (typeof httpClient.post === 'function') {
            const sdkResponse = await httpClient.post(`${apiUrl}/api/v1/accounts/${unipileId}/search/people`, searchParams);
            const profiles = this.transformUnipileResults(sdkResponse?.data?.data || sdkResponse?.data || []);
            if (profiles.length > 0) {
              console.log(`[searchProfilesViaUnipile] ✅ SDK HTTP client returned ${profiles.length} profiles`);
              return { profiles };
            }
          }
        } catch (httpError: any) {
          console.warn(`[searchProfilesViaUnipile] SDK HTTP client failed: ${httpError.message}`);
        }
      }
    }

    // Fallback to direct API calls
    const searchParams: any = { account_id: unipileId, limit: Math.min(limit, 100) };
    
    if (filters.jobTitles) searchParams.job_titles = filters.jobTitles.split(',').map(t => t.trim()).filter(Boolean);
    if (filters.locations) searchParams.locations = filters.locations.split(',').map(l => l.trim()).filter(Boolean);
    if (filters.companies) searchParams.companies = filters.companies.split(',').map(c => c.trim()).filter(Boolean);
    if (filters.industries) searchParams.industries = filters.industries.split(',').map(i => i.trim()).filter(Boolean);
    if (filters.keywords) searchParams.keywords = filters.keywords;

    // Try multiple endpoint variations including sales-navigator specific ones
    const possibleEndpoints = [
      // Try v2 API version
      { method: 'POST', url: `${apiUrl}/api/v2/accounts/${unipileId}/search/people` },
      { method: 'POST', url: `${apiUrl}/api/v2/accounts/${unipileId}/people/search` },
      { method: 'GET', url: `${apiUrl}/api/v2/accounts/${unipileId}/search/people` },
      // Sales Navigator specific endpoints
      { method: 'POST', url: `${apiUrl}/api/v1/accounts/${unipileId}/sales-navigator/search` },
      { method: 'POST', url: `${apiUrl}/api/v1/accounts/${unipileId}/sales-navigator/people` },
      { method: 'POST', url: `${apiUrl}/api/v1/accounts/${unipileId}/sales-navigator/search/people` },
      { method: 'GET', url: `${apiUrl}/api/v1/accounts/${unipileId}/sales-navigator/search` },
      // Standard search endpoints
      { method: 'POST', url: `${apiUrl}/api/v1/accounts/${unipileId}/search/people` },
      { method: 'POST', url: `${apiUrl}/api/v1/accounts/${unipileId}/people/search` },
      { method: 'POST', url: `${apiUrl}/api/v1/search/people` },
      { method: 'GET', url: `${apiUrl}/api/v1/accounts/${unipileId}/search/people` },
      { method: 'GET', url: `${apiUrl}/api/v1/accounts/${unipileId}/people/search` },
      // Alternative endpoint structures
      { method: 'POST', url: `${apiUrl}/api/v1/linkedin/search/people` },
      { method: 'POST', url: `${apiUrl}/api/v1/linkedin/accounts/${unipileId}/search/people` },
      // Try without /api prefix
      { method: 'POST', url: `${apiUrl}/v1/accounts/${unipileId}/search/people` },
      { method: 'GET', url: `${apiUrl}/v1/accounts/${unipileId}/search/people` },
    ];

    let response: any = null;
    let lastError: any = null;

    for (const endpoint of possibleEndpoints) {
      try {
        console.log(`[searchProfilesViaUnipile] Trying ${endpoint.method} ${endpoint.url}`);
        
        if (endpoint.method === 'GET') {
          response = await axios.get(endpoint.url, {
            params: searchParams,
            headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
            timeout: 30000,
          });
        } else {
          response = await axios.post(endpoint.url, searchParams, {
            headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
            timeout: 30000,
          });
        }

        console.log(`[searchProfilesViaUnipile] ✅ Success with ${endpoint.method} ${endpoint.url}`);
        break;
      } catch (error: any) {
        lastError = error;
        const status = error.response?.status;
        const statusText = error.response?.statusText;
        const errorData = error.response?.data;
        console.log(`[searchProfilesViaUnipile] ❌ Failed: ${status || 'N/A'} ${statusText || ''} - ${error.message}`);
        if (errorData && typeof errorData === 'object') {
          console.log(`[searchProfilesViaUnipile] Error details:`, JSON.stringify(errorData, null, 2));
        }
      }
    }

    if (!response) {
      if (lastError?.response?.status === 404) {
        console.warn(`[searchProfilesViaUnipile] ⚠️ All endpoints returned 404 - feature may be unavailable`);
        console.warn(`[searchProfilesViaUnipile] ⚠️ This could mean:`);
        console.warn(`[searchProfilesViaUnipile]    1. Profile search is not available in your Unipile plan`);
        console.warn(`[searchProfilesViaUnipile]    2. The API endpoints have changed`);
        console.warn(`[searchProfilesViaUnipile]    3. Your account (${unipileId}) doesn't have access to search features`);
        console.warn(`[searchProfilesViaUnipile] ⚠️ API URL used: ${apiUrl}`);
        console.warn(`[searchProfilesViaUnipile] ⚠️ Tried ${possibleEndpoints.length} different endpoints, all returned 404`);
        console.warn(`[searchProfilesViaUnipile] 💡 Suggestion: Check Unipile documentation or contact support to verify:`);
        console.warn(`[searchProfilesViaUnipile]    - If profile search is available in your plan`);
        console.warn(`[searchProfilesViaUnipile]    - What the correct endpoint structure is`);
        console.warn(`[searchProfilesViaUnipile]    - If Sales Navigator access is required`);
        return { profiles: [], searchUnavailable: true };
      }
      const errorMsg = lastError?.response?.data?.message || lastError?.message || 'Unknown error';
      throw new Error(`All Unipile search endpoints failed: ${errorMsg}`);
    }

    const results = response.data?.data || response.data?.results || response.data?.profiles || 
                   (Array.isArray(response.data) ? response.data : []);
    
    const profiles = this.transformUnipileResults(results);
    console.log(`[searchProfilesViaUnipile] ✅ Parsed ${profiles.length} profiles`);
    
    return { profiles };
  }

  /**
   * Transform Unipile API results to ScrapedProfile format
   * Enhanced for Step 2: Extracts salesNavId, attendeeId, isOpenProfile, summary, jobDescription
   */
  private transformUnipileResults(results: any[]): ScrapedProfile[] {
    const profiles: ScrapedProfile[] = [];
    
    for (const profile of results) {
      const publicIdentifier = profile.public_identifier || profile.publicIdentifier || 
                             profile.profile_url?.split('/in/')[1]?.split('/')[0];
      
      const linkedInUrl = profile.profile_url || profile.linkedin_url ||
                        (publicIdentifier ? `https://linkedin.com/in/${publicIdentifier}` : null);

      if (!linkedInUrl?.trim()) continue;

      const firstName = profile.first_name || profile.firstName || '';
      const lastName = profile.last_name || profile.lastName || '';
      
      if (!firstName.trim() && !lastName.trim()) continue;

      // ============================================================
      // Step 2: Extract additional fields for pipeline tracking
      // ============================================================
      
      // Sales Nav ID - extract from various possible fields
      const salesNavId = profile.fsd_profile_id || 
                        profile.sales_nav_id || 
                        profile.salesNavId ||
                        (profile.id?.startsWith?.('ACo') || profile.id?.startsWith?.('ACw') ? profile.id : null);
      
      // Attendee ID - may come from event data or be generated
      const attendeeId = profile.attendee_id || profile.attendeeId || null;
      
      // Open Profile status - check for openProfile, open_profile, or openInmail flags
      const isOpenProfile = profile.openProfile === true || 
                           profile.open_profile === true || 
                           profile.openInmail === true ||
                           profile.open_inmail === true ||
                           profile.is_open_profile === true;

      profiles.push({
        linkedInUrl: linkedInUrl.startsWith('http') ? linkedInUrl : `https://${linkedInUrl}`,
        // Check multiple possible URN fields from different API response formats
        linkedInId: profile.member_urn || profile.urn_id || profile.linkedin_id || profile.id,
        // Step 2: New fields
        salesNavId: salesNavId,
        attendeeId: attendeeId,
        isOpenProfile: isOpenProfile,
        summary: profile.summary || profile.profile_summary || profile.about || null,
        jobDescription: profile.job_description || profile.current_job_description || 
                       profile.current_positions?.[0]?.description || null,
        // Standard fields
        firstName: firstName || 'Unknown',
        lastName: lastName || 'Unknown',
        fullName: profile.full_name || profile.name || `${firstName} ${lastName}`.trim() || 'Unknown',
        headline: profile.headline || profile.title,
        location: profile.location || profile.geo_location,
        company: profile.company?.name || profile.current_company?.name || profile.company,
        position: profile.position || profile.current_position?.title || profile.job_title,
        avatarUrl: profile.profile_picture_url || profile.avatar_url || profile.picture,
      });
    }
    
    return profiles;
  }

  /**
   * Store prospects with enhanced deduplication (Step 2)
   * Checks: attendee_id, Sales Nav ID, LinkedIn URL, LinkedIn ID, AND Full Name
   */
  private async storeProspects(
    tenantId: string,
    linkedInAccountId: string,
    profiles: ScrapedProfile[],
    source: string = 'SALES_NAVIGATOR'
  ) {
    let created = 0;
    let duplicates = 0;
    const prospects: any[] = [];

    for (const profile of profiles) {
      try {
        if (!profile.linkedInUrl?.trim() || !profile.firstName?.trim() || !profile.lastName?.trim()) {
          continue;
        }

        let normalizedUrl = profile.linkedInUrl.trim();
        if (!normalizedUrl.startsWith('http')) {
          normalizedUrl = `https://${normalizedUrl}`;
        }

        const fullName = profile.fullName || `${profile.firstName} ${profile.lastName}`.trim();

        // ============================================================
        // Step 2: Enhanced Duplicate Checking
        // Check by: attendee_id, Sales Nav ID, LinkedIn URL, LinkedIn ID, Full Name
        // ============================================================
        const duplicateConditions: any[] = [
          { linkedInUrl: normalizedUrl },
        ];

        // Check by LinkedIn ID if available
        if (profile.linkedInId) {
          duplicateConditions.push({ linkedInId: profile.linkedInId });
        }

        // Check by Sales Nav ID if available
        if (profile.salesNavId) {
          duplicateConditions.push({ salesNavId: profile.salesNavId });
        }

        // Check by Attendee ID if available
        if (profile.attendeeId) {
          duplicateConditions.push({ attendeeId: profile.attendeeId });
        }

        // Check by Full Name (case-insensitive match)
        if (fullName && fullName !== 'Unknown') {
          duplicateConditions.push({ fullName: { equals: fullName, mode: 'insensitive' } });
        }

        const existing = await prisma.prospect.findFirst({
          where: {
            tenantId,
            OR: duplicateConditions,
          },
        });

        if (existing) {
          duplicates++;
          prospects.push(existing);
          console.log(`[storeProspects] ⏭️ Skipping duplicate: ${fullName} (matched existing prospect)`);
          continue;
        }

        // ============================================================
        // Step 2: Open Profile Workflow Logic
        // Open Profile = True  → Status: OPEN_PROFILE, getRequest: "Done"
        // Open Profile = False → Status: IN_PIPELINE, getRequest: "Null"
        // ============================================================
        const isOpenProfile = profile.isOpenProfile === true;
        
        // Determine status based on Open Profile
        // Open profiles go to InMail flow, closed profiles go to Connection Request flow
        const prospectStatus = isOpenProfile ? 'OPEN_PROFILE' : 'IN_PIPELINE';
        
        // getRequest: "Done" if open profile (already enriched), "Null" if closed (needs enrichment)
        const getRequestValue = isOpenProfile ? 'Done' : 'Null';

        const prospect = await prisma.prospect.create({
          data: {
            linkedInUrl: normalizedUrl,
            linkedInId: profile.linkedInId || null,
            salesNavId: profile.salesNavId || null,
            attendeeId: profile.attendeeId || null,
            firstName: profile.firstName.trim(),
            lastName: profile.lastName.trim(),
            fullName: fullName,
            headline: profile.headline || null,
            location: profile.location || null,
            company: profile.company || null,
            position: profile.position || null,
            avatarUrl: profile.avatarUrl || null,
            summary: profile.summary || null,
            jobDescription: profile.jobDescription || null,
            // Step 2: Pipeline & Channel Tracking
            channel: 'Linkedin',
            isOpenProfile: isOpenProfile,
            getRequest: getRequestValue,
            emailVerified: 'Not yet',
            importFromUnipile: false,
            // Status based on Open Profile
            status: prospectStatus as ProspectStatus,
            source: source,
            tenantId,
            linkedInAccountId,
            tags: [],
            painPoints: [],
            interests: [],
          },
        });

        created++;
        prospects.push(prospect);
        
        console.log(`[storeProspects] ✅ Created: ${fullName} | OpenProfile: ${isOpenProfile} | Status: ${prospectStatus}`);
      } catch (error: any) {
        console.error(`[storeProspects] ❌ Error storing prospect ${profile.fullName}:`, error.message);
      }
    }

    console.log(`[storeProspects] 📊 Summary: Created ${created}, Duplicates ${duplicates}`);
    return { created, duplicates, prospects };
  }
}

export const scraperService = new ScraperService();










// import { prisma } from '../../db/prisma/client.js';
// import { unipile, unipileConfig } from '../../config/unipile.js';
// import { scraperQueue } from '../../queues/scraper.queue.js';
// import type { ProspectStatus } from '../../types/prisma.js';
// import axios from 'axios';

// /**
//  * Sales Navigator Scraper Service
//  * Handles LinkedIn Sales Navigator scraping via Unipile
//  */

// interface ScrapeOptions {
//   searchUrl?: string;
//   keywords?: string;
//   location?: string;
//   companySize?: string;
//   industry?: string;
//   limit?: number;
//   campaignId?: string;
// }

// interface SearchFilters {
//   jobTitles?: string;    // e.g., "CEO, CTO, Founder"
//   locations?: string;   // e.g., "United States, London"
//   companies?: string;    // e.g., "Microsoft, Google"
//   industries?: string;   // e.g., "Technology, Finance"
//   keywords?: string;     // e.g., "SaaS, AI"
// }

// interface ScrapedProfile {
//   linkedInUrl: string;
//   linkedInId?: string;
//   firstName: string;
//   lastName: string;
//   fullName: string;
//   headline?: string;
//   location?: string;
//   company?: string;
//   position?: string;
//   avatarUrl?: string;
// }

// class ScraperService {
//   /**
//    * Search for LinkedIn profiles using Sales Navigator and store as prospects
//    * This is the main method for finding and storing prospects
//    */
//   async searchAndStoreProfiles(
//     tenantId: string,
//     linkedInAccountId: string,
//     filters: SearchFilters,
//     limit: number = 50
//   ) {
//     try {
//       // Verify LinkedIn account belongs to tenant and has Sales Navigator
//       const linkedInAccount = await prisma.linkedInAccount.findFirst({
//         where: {
//           id: linkedInAccountId,
//           tenantId,
//           isActive: true,
//         },
//       });

//       if (!linkedInAccount) {
//         throw new Error('LinkedIn account not found or inactive');
//       }

//       if (linkedInAccount.accountType !== 'SALES_NAVIGATOR') {
//         throw new Error('Sales Navigator account is required for profile search');
//       }

//       if (!linkedInAccount.unipileId) {
//         throw new Error('LinkedIn account is not connected to Unipile. Please reconnect your LinkedIn account.');
//       }

//       console.log(`[searchAndStoreProfiles] Searching with filters:`, filters);
//       console.log(`[searchAndStoreProfiles] Using LinkedIn account: ${linkedInAccount.profileName} (Unipile ID: ${linkedInAccount.unipileId})`);

//       // Search profiles using Unipile API with the logged-in user's LinkedIn account
//       // This ensures we're searching from THEIR LinkedIn account, not random data
//       const searchResult = await this.searchProfilesViaUnipile(
//         linkedInAccount.unipileId, // Use the actual Unipile account ID from the logged-in user
//         filters,
//         limit
//       );

//       const profiles = searchResult.profiles;
//       const searchUnavailable = searchResult.searchUnavailable;

//       console.log(`[searchAndStoreProfiles] ✅ Found ${profiles.length} real profiles from your LinkedIn account via Unipile`);
      
//       if (profiles.length === 0) {
//         if (searchUnavailable) {
//           console.warn(`[searchAndStoreProfiles] ⚠️ Profile search is not available via Unipile API (all endpoints returned 404)`);
//         } else {
//           console.warn(`[searchAndStoreProfiles] ⚠️ No profiles found. This could mean:`);
//           console.warn(`[searchAndStoreProfiles]   1. No profiles match your search filters`);
//           console.warn(`[searchAndStoreProfiles]   2. Your account doesn't have access to search`);
//         }
//       }

//       // Store prospects in database
//       const storedProspects = await this.storeProspects(
//         tenantId,
//         linkedInAccountId,
//         profiles
//       );
      
//       return {
//         count: profiles.length,
//         created: storedProspects.created,
//         duplicates: storedProspects.duplicates,
//         prospects: storedProspects.prospects,
//         warning: searchUnavailable 
//           ? 'Profile search may not be available via Unipile API. All search endpoints returned 404. Please check Unipile documentation or contact support.'
//           : undefined,
//       };
//     } catch (error: any) {
//       console.error('[searchAndStoreProfiles] Error:', error);
//       console.error('[searchAndStoreProfiles] Error stack:', error.stack);
//       console.error('[searchAndStoreProfiles] Parameters:', {
//         tenantId,
//         linkedInAccountId,
//         filters,
//         limit,
//       });
//       throw error;
//     }
//   }

//   /**
//    * Search profiles via Unipile API
//    * Uses the logged-in user's LinkedIn account (unipileId) to search for profiles
//    * This ensures we're searching from THEIR actual LinkedIn account, not random data
//    * 
//    * @param unipileId - The actual Unipile account ID from the logged-in user's LinkedIn account
//    * @param filters - Search filters (job titles, locations, etc.)
//    * @param limit - Maximum number of profiles to return
//    * @returns Object with profiles array and metadata about the search
//    */
//   private async searchProfilesViaUnipile(
//     unipileId: string,
//     filters: SearchFilters,
//     limit: number
//   ): Promise<{ profiles: ScrapedProfile[]; searchUnavailable?: boolean }> {
//     if (!unipileId) {
//       throw new Error('Unipile account ID is required');
//     }

//     if (!unipileConfig.enabled) {
//       throw new Error('Unipile is not configured. Please check UNIPILE_DSN and UNIPILE_ACCESS_TOKEN environment variables.');
//     }

//     if (!unipileConfig.dsn) {
//       throw new Error('Unipile DSN is not configured');
//     }

//     if (!unipileConfig.accessToken) {
//       throw new Error('Unipile access token is not configured');
//     }

//     console.log(`[searchProfilesViaUnipile] ====== SEARCH START ======`);
//     console.log(`[searchProfilesViaUnipile] 🔍 Using YOUR LinkedIn account: ${unipileId}`);
//     console.log(`[searchProfilesViaUnipile] This is the actual Unipile account ID from your logged-in LinkedIn account`);
//     console.log(`[searchProfilesViaUnipile] Filters:`, filters);
//     console.log(`[searchProfilesViaUnipile] Limit: ${limit}`);

//     let apiUrl = unipileConfig.dsn;
//     const apiKey = unipileConfig.accessToken;

//     // Ensure apiUrl has protocol
//     if (!apiUrl.startsWith("http://") && !apiUrl.startsWith("https://")) {
//       apiUrl = `https://${apiUrl}`;
//     }
//     apiUrl = apiUrl.replace(/\/$/, "");

//     try {
//       // First, try using Unipile SDK if available and has search methods
//       if (unipile && typeof (unipile as any).searchPeople === 'function') {
//         try {
//           console.log(`[searchProfilesViaUnipile] Trying Unipile SDK searchPeople method...`);
//           const searchParams: any = {
//             account_id: unipileId, // YOUR actual LinkedIn account ID
//             limit: Math.min(limit, 100),
//           };

//           // Add filters
//           if (filters.jobTitles) {
//             searchParams.job_titles = filters.jobTitles.split(',').map(t => t.trim()).filter(Boolean);
//           }
//           if (filters.locations) {
//             searchParams.locations = filters.locations.split(',').map(l => l.trim()).filter(Boolean);
//           }
//           if (filters.companies) {
//             searchParams.companies = filters.companies.split(',').map(c => c.trim()).filter(Boolean);
//           }
//           if (filters.industries) {
//             searchParams.industries = filters.industries.split(',').map(i => i.trim()).filter(Boolean);
//           }
//           if (filters.keywords) {
//             searchParams.keywords = filters.keywords;
//           }

//           const sdkResults = await (unipile as any).searchPeople(searchParams);
//           console.log(`[searchProfilesViaUnipile] ✅ Unipile SDK returned results`);
          
//           // Transform SDK results
//           const profiles = this.transformUnipileResults(sdkResults?.data || sdkResults || []);
//           console.log(`[searchProfilesViaUnipile] ✅ Parsed ${profiles.length} profiles from Unipile SDK`);
//           return { profiles };
//         } catch (sdkError: any) {
//           console.warn(`[searchProfilesViaUnipile] Unipile SDK searchPeople failed: ${sdkError.message}, trying direct API...`);
//         }
//       }

//       // Fallback to direct API calls
//       // Build search query parameters
//       // Using the actual unipileId from the logged-in user's LinkedIn account
//       const searchParams: any = {
//         account_id: unipileId, // This is YOUR actual LinkedIn account ID from Unipile
//         limit: Math.min(limit, 100), // Max 100 per request
//       };

//       // Add filters
//       if (filters.jobTitles) {
//         // Split by comma and clean up
//         const titles = filters.jobTitles.split(',').map(t => t.trim()).filter(Boolean);
//         if (titles.length > 0) {
//           searchParams.job_titles = titles;
//         }
//       }

//       if (filters.locations) {
//         const locations = filters.locations.split(',').map(l => l.trim()).filter(Boolean);
//         if (locations.length > 0) {
//           searchParams.locations = locations;
//         }
//       }

//       if (filters.companies) {
//         const companies = filters.companies.split(',').map(c => c.trim()).filter(Boolean);
//         if (companies.length > 0) {
//           searchParams.companies = companies;
//         }
//       }

//       if (filters.industries) {
//         const industries = filters.industries.split(',').map(i => i.trim()).filter(Boolean);
//         if (industries.length > 0) {
//           searchParams.industries = industries;
//         }
//       }

//       if (filters.keywords) {
//         searchParams.keywords = filters.keywords;
//       }

//       console.log(`[searchProfilesViaUnipile] Searching with params:`, searchParams);

//       // Call Unipile Sales Navigator Search API
//       // Using the logged-in user's LinkedIn account (unipileId) to search
//       // Try multiple possible Unipile API endpoints for profile search
//       const possibleEndpoints = [
//         // Standard search endpoints
//         { method: 'POST', url: `${apiUrl}/api/v1/accounts/${unipileId}/search/people` },
//         { method: 'POST', url: `${apiUrl}/api/v1/accounts/${unipileId}/people/search` },
//         { method: 'POST', url: `${apiUrl}/api/v1/search/people` },
//         { method: 'POST', url: `${apiUrl}/api/v1/accounts/${unipileId}/sales-navigator/search` },
//         { method: 'POST', url: `${apiUrl}/api/v1/accounts/${unipileId}/sales-navigator/people` },
//         { method: 'POST', url: `${apiUrl}/api/v1/sales-navigator/search` },
//         // GET endpoints
//         { method: 'GET', url: `${apiUrl}/api/v1/accounts/${unipileId}/search/people` },
//         { method: 'GET', url: `${apiUrl}/api/v1/accounts/${unipileId}/people/search` },
//         { method: 'GET', url: `${apiUrl}/api/v1/search/people` },
//         { method: 'GET', url: `${apiUrl}/api/v1/accounts/${unipileId}/sales-navigator/search` },
//       ];

//       let response: any = null;
//       let lastError: any = null;
//       let triedEndpoints: string[] = [];

//       // Try each endpoint until one works
//       for (const endpoint of possibleEndpoints) {
//         try {
//           const fullUrl = `${endpoint.method} ${endpoint.url}`;
//           console.log(`[searchProfilesViaUnipile] Trying ${fullUrl}`);
//           triedEndpoints.push(fullUrl);
          
//           if (endpoint.method === 'GET') {
//             response = await axios.get(endpoint.url, {
//               params: {
//                 account_id: unipileId,
//                 ...searchParams,
//               },
//               headers: {
//                 'X-API-KEY': apiKey,
//                 'Content-Type': 'application/json',
//                 Accept: 'application/json',
//               },
//               timeout: 30000,
//             });
//           } else {
//             response = await axios.post(endpoint.url, {
//               account_id: unipileId,
//               ...searchParams,
//             }, {
//               headers: {
//                 'X-API-KEY': apiKey,
//                 'Content-Type': 'application/json',
//                 Accept: 'application/json',
//               },
//               timeout: 30000,
//             });
//           }

//           console.log(`[searchProfilesViaUnipile] ✅ Success with ${fullUrl}`);
//           console.log(`[searchProfilesViaUnipile] Response status: ${response.status}`);
//           break; // Success, exit loop
//         } catch (error: any) {
//           lastError = error;
//           const status = error.response?.status || 'N/A';
//           const message = error.response?.data?.message || error.message || 'Unknown error';
//           console.log(`[searchProfilesViaUnipile] ❌ ${endpoint.method} ${endpoint.url} failed: ${status} - ${message}`);
//           // Continue to next endpoint
//         }
//       }

//       if (!response) {
//         // If all endpoints failed with 404, it means the search feature might not be available
//         const is404 = lastError?.response?.status === 404;
        
//         if (is404) {
//           // Return empty results with a flag indicating search is unavailable
//           // This allows the frontend to handle it gracefully
//           console.warn(`[searchProfilesViaUnipile] ⚠️ Profile search is not available via Unipile API.`);
//           console.warn(`[searchProfilesViaUnipile] All search endpoints returned 404 (Not Found).`);
//           console.warn(`[searchProfilesViaUnipile] This feature may require a different Unipile plan or the API structure may have changed.`);
//           console.warn(`[searchProfilesViaUnipile] Tried ${triedEndpoints.length} endpoints: ${triedEndpoints.join(', ')}`);
          
//           // Return empty array with flag - the calling function will handle this gracefully
//           return { profiles: [], searchUnavailable: true };
//         }
        
//         // For other errors, throw an exception
//         const errorMessage = `All Unipile search endpoints failed. Last error: ${lastError?.response?.status || lastError?.message}. ` +
//           `Please check Unipile API documentation for the correct search endpoint. ` +
//           `Account ID used: ${unipileId}. ` +
//           `Tried ${triedEndpoints.length} endpoints: ${triedEndpoints.join(', ')}`;
        
//         throw new Error(errorMessage);
//       }

//       // Parse response - adjust based on Unipile's actual response structure
//       const results = response.data?.data || 
//                      response.data?.results || 
//                      response.data?.items ||
//                      response.data?.profiles ||
//                      (Array.isArray(response.data) ? response.data : []) ||
//                      [];
      
//       console.log(`[searchProfilesViaUnipile] Found ${results.length} profiles from Unipile API`);
      
//       // Log raw response for debugging
//       console.log(`[searchProfilesViaUnipile] Raw Unipile response structure:`, {
//         hasData: !!response.data?.data,
//         hasResults: !!response.data?.results,
//         hasItems: !!response.data?.items,
//         isArray: Array.isArray(response.data),
//         keys: Object.keys(response.data || {}),
//         firstItem: results[0] ? Object.keys(results[0]) : null,
//       });

//       // Transform Unipile results to ScrapedProfile format
//       // These are REAL profiles from YOUR LinkedIn account via Unipile
//       const profiles = this.transformUnipileResults(results);
      
//       console.log(`[searchProfilesViaUnipile] ✅ Successfully parsed ${profiles.length} real profiles from YOUR LinkedIn account`);
//       console.log(`[searchProfilesViaUnipile] ====== SEARCH COMPLETE ======`);
      
//       if (profiles.length === 0 && results.length > 0) {
//         console.warn(`[searchProfilesViaUnipile] ⚠️ Found ${results.length} results but couldn't parse them. Check profile structure.`);
//         console.warn(`[searchProfilesViaUnipile] First result structure:`, JSON.stringify(results[0], null, 2));
//       }
      
//       if (profiles.length === 0) {
//         console.warn(`[searchProfilesViaUnipile] ⚠️ No profiles found. This could mean:`);
//         console.warn(`[searchProfilesViaUnipile]   1. No profiles match your search filters`);
//         console.warn(`[searchProfilesViaUnipile]   2. Unipile API endpoint structure is different`);
//         console.warn(`[searchProfilesViaUnipile]   3. Your account doesn't have access to search`);
//       }
      
//       return { profiles };
//     } catch (error: any) {
//       console.error('[searchProfilesViaUnipile] ❌ Error searching profiles:', error.message);
//       console.error('[searchProfilesViaUnipile] Error response:', error.response?.data);
//       console.error('[searchProfilesViaUnipile] Error status:', error.response?.status);
//       console.error('[searchProfilesViaUnipile] Account ID used:', unipileId);
      
//       // Provide helpful error message
//       const errorMessage = error.response?.data?.message || 
//                           error.response?.data?.error ||
//                           error.message;
      
//       throw new Error(
//         `Failed to search profiles via Unipile: ${errorMessage}. ` +
//         `Please check your Unipile API configuration and account access.`
//       );
//     }
//   }

//   /**
//    * Transform Unipile API results to ScrapedProfile format
//    * Handles various response structures from Unipile
//    */
//   private transformUnipileResults(results: any[]): ScrapedProfile[] {
//     return results.map((profile: any, index: number) => {
//         // Extract public identifier from various possible fields
//         const publicIdentifier = profile.public_identifier || 
//                                profile.publicIdentifier ||
//                                profile.public_id ||
//                                profile.profile_url?.split('/in/')[1]?.split('/')[0]?.split('?')[0] ||
//                                profile.url?.split('/in/')[1]?.split('/')[0]?.split('?')[0];
        
//         // Build LinkedIn URL
//         const linkedInUrl = profile.profile_url || 
//                           profile.linkedin_url ||
//                           profile.profileUrl ||
//                           (publicIdentifier ? `https://linkedin.com/in/${publicIdentifier}` : null) ||
//                           profile.url;

//         // Extract LinkedIn ID from URN or other fields
//         let linkedInId = profile.urn_id || 
//                         profile.urn?.split(':').pop() ||
//                         profile.linkedin_id ||
//                         profile.id;
        
//         // If URN format: "urn:li:fsd_profile:ACoAACcLjr0BfxswHLPOieykd9xqC746rGPUTQQ"
//         if (profile.urn && profile.urn.includes(':')) {
//           const urnParts = profile.urn.split(':');
//           linkedInId = urnParts[urnParts.length - 1] || linkedInId;
//         }

//         // Ensure we have a valid LinkedIn URL
//         let validLinkedInUrl = linkedInUrl;
//         if (!validLinkedInUrl || !validLinkedInUrl.trim()) {
//           // Try to construct from public identifier
//           if (publicIdentifier) {
//             validLinkedInUrl = `https://www.linkedin.com/in/${publicIdentifier}`;
//           } else {
//             // Skip profiles without valid URL - we can't store them
//             console.warn(`[transformUnipileResults] Skipping profile ${index}: no valid LinkedIn URL`);
//             return null;
//           }
//         }

//         // Normalize URL
//         if (!validLinkedInUrl.startsWith('http://') && !validLinkedInUrl.startsWith('https://')) {
//           validLinkedInUrl = `https://www.${validLinkedInUrl}`;
//         }

//         // Ensure we have at least first and last name
//         const firstName = profile.first_name || profile.firstName || profile.given_name || '';
//         const lastName = profile.last_name || profile.lastName || profile.family_name || '';
        
//         if (!firstName.trim() && !lastName.trim()) {
//           console.warn(`[transformUnipileResults] Skipping profile ${index}: no name data`);
//           return null;
//         }

//         const profileData: ScrapedProfile = {
//           linkedInUrl: validLinkedInUrl,
//           linkedInId: linkedInId || null,
//           firstName: firstName || 'Unknown',
//           lastName: lastName || 'Unknown',
//           fullName: profile.full_name || 
//                    profile.name ||
//                    profile.display_name ||
//                    `${firstName} ${lastName}`.trim() ||
//                    'Unknown',
//           headline: profile.headline || 
//                    profile.title || 
//                    profile.current_position?.title ||
//                    profile.position?.title || null,
//           location: profile.location || 
//                    profile.geo_location ||
//                    profile.location_name ||
//                    profile.current_location || null,
//           company: profile.company?.name || 
//                   profile.current_company?.name ||
//                   profile.current_company ||
//                   profile.company ||
//                   profile.company_name || null,
//           position: profile.position || 
//                    profile.current_position?.title ||
//                    profile.current_position ||
//                    profile.job_title ||
//                    profile.title ||
//                    (profile.headline ? profile.headline.split(' at ')[0] : null) || null,
//           avatarUrl: profile.profile_picture_url || 
//                     profile.avatar_url ||
//                     profile.profile_picture ||
//                     profile.picture ||
//                     profile.avatar ||
//                     profile.image_url || null,
//         };

//         // Log first profile for debugging
//         if (index === 0) {
//           console.log(`[searchProfilesViaUnipile] Sample profile structure:`, {
//             raw: profile,
//             parsed: profileData,
//           });
//         }

//         return profileData;
//       })
//       .filter((p: ScrapedProfile | null): p is ScrapedProfile => {
//         // Filter out null profiles and invalid ones
//         if (!p) return false;
//         // Must have valid LinkedIn URL and at least a name
//         return !!(p.linkedInUrl && p.linkedInUrl.trim() && (p.firstName || p.lastName));
//       });
//   }

//   /**
//    * Start a Sales Navigator scraping job
//    */
//   async startScraping(
//     tenantId: string,
//     linkedInAccountId: string,
//     options: ScrapeOptions
//   ) {
//     // Verify LinkedIn account belongs to tenant
//     const linkedInAccount = await prisma.linkedInAccount.findFirst({
//       where: {
//         id: linkedInAccountId,
//         tenantId,
//         isActive: true,
//       },
//     });

//     if (!linkedInAccount) {
//       throw new Error('LinkedIn account not found or inactive');
//     }

//     // Add job to queue
//     const job = await scraperQueue.add('scrape-sales-navigator', {
//       tenantId,
//       linkedInAccountId,
//       unipileId: linkedInAccount.unipileId,
//       options,
//     });

//     return {
//       jobId: job.id,
//       status: 'queued',
//       message: 'Scraping job started',
//     };
//   }

//   /**
//    * Scrape profiles from Sales Navigator
//    * This is called by the worker
//    */
//   async scrapeProfiles(
//     tenantId: string,
//     linkedInAccountId: string,
//     unipileId: string,
//     options: ScrapeOptions
//   ) {
//     if (!unipile) {
//       throw new Error('Unipile client not configured');
//     }

//     const limit = options.limit || 10;
//     const scrapedProfiles: ScrapedProfile[] = [];

//     try {
//       // Use Unipile Sales Navigator Search API
//       // Note: Unipile's exact API may vary - adjust based on their documentation
//       // For now, using a placeholder - replace with actual Unipile API call
//       const searchResults: any = {
//         data: [], // Placeholder - replace with actual API call
//       };
      
//       // TODO: Replace with actual Unipile API call
//       // Example: const searchResults = await unipile.searchPeople({ account_id: unipileId, ... });

//       // Process each profile
//       for (const profile of searchResults.data || []) {
//         const scrapedProfile: ScrapedProfile = {
//           linkedInUrl: profile.profile_url || profile.public_identifier,
//           linkedInId: profile.urn_id || profile.linkedin_id,
//           firstName: profile.first_name || '',
//           lastName: profile.last_name || '',
//           fullName: `${profile.first_name || ''} ${profile.last_name || ''}`.trim(),
//           headline: profile.headline,
//           location: profile.location,
//           company: profile.company?.name,
//           position: profile.position || profile.title,
//           avatarUrl: profile.profile_picture_url,
//         };

//         scrapedProfiles.push(scrapedProfile);
//       }

//       // Store prospects in database with deduplication
//       const storedProspects = await this.storeProspects(
//         tenantId,
//         linkedInAccountId,
//         scrapedProfiles,
//         options.campaignId
//       );

//       // Update LinkedIn account last sync
//       await prisma.linkedInAccount.update({
//         where: { id: linkedInAccountId },
//         data: { lastSyncAt: new Date() },
//       });

//       return {
//         totalScraped: scrapedProfiles.length,
//         newProspects: storedProspects.created,
//         duplicates: storedProspects.duplicates,
//         prospects: storedProspects.prospects,
//       };
//     } catch (error: any) {
//       console.error('Scraping error:', error);
//       throw new Error(`Failed to scrape profiles: ${error.message}`);
//     }
//   }

//   /**
//    * Store prospects with deduplication
//    */
//   private async storeProspects(
//     tenantId: string,
//     linkedInAccountId: string,
//     profiles: ScrapedProfile[],
//     campaignId?: string
//   ) {
//     let created = 0;
//     let duplicates = 0;
//     const prospects: any[] = [];

//     for (const profile of profiles) {
//       try {
//         // Validate required fields
//         if (!profile.linkedInUrl || !profile.linkedInUrl.trim()) {
//           console.warn(`Skipping prospect: missing LinkedIn URL for ${profile.fullName || 'Unknown'}`);
//           continue;
//         }

//         if (!profile.firstName || !profile.firstName.trim()) {
//           console.warn(`Skipping prospect: missing first name for LinkedIn URL ${profile.linkedInUrl}`);
//           continue;
//         }

//         if (!profile.lastName || !profile.lastName.trim()) {
//           console.warn(`Skipping prospect: missing last name for LinkedIn URL ${profile.linkedInUrl}`);
//           continue;
//         }

//         // Ensure fullName is set
//         const fullName = profile.fullName && profile.fullName.trim() && profile.fullName !== 'Unknown'
//           ? profile.fullName.trim()
//           : `${profile.firstName.trim()} ${profile.lastName.trim()}`.trim();

//         // Normalize LinkedIn URL
//         let normalizedLinkedInUrl = profile.linkedInUrl.trim();
//         if (!normalizedLinkedInUrl.startsWith('http://') && !normalizedLinkedInUrl.startsWith('https://')) {
//           normalizedLinkedInUrl = `https://${normalizedLinkedInUrl}`;
//         }

//         // Check if prospect already exists (dedupe by LinkedIn URL or ID)
//         const existing = await prisma.prospect.findFirst({
//           where: {
//             tenantId,
//             OR: [
//               { linkedInUrl: normalizedLinkedInUrl },
//               ...(profile.linkedInId ? [{ linkedInId: profile.linkedInId }] : []),
//             ],
//           },
//         });

//         if (existing) {
//           duplicates++;
//           prospects.push(existing);
//           continue;
//         }

//         // Create new prospect
//         const prospect = await prisma.prospect.create({
//           data: {
//             linkedInUrl: normalizedLinkedInUrl,
//             linkedInId: profile.linkedInId || null,
//             firstName: profile.firstName.trim(),
//             lastName: profile.lastName.trim(),
//             fullName: fullName,
//             headline: profile.headline || null,
//             location: profile.location || null,
//             company: profile.company || null,
//             position: profile.position || null,
//             avatarUrl: profile.avatarUrl || null,
//             tenantId,
//             linkedInAccountId,
//             campaignId: campaignId || null,
//             status: 'SCRAPED' as ProspectStatus,
//             source: 'SALES_NAVIGATOR',
//             tags: [],
//             painPoints: [],
//             interests: [],
//           },
//         });

//         created++;
//         prospects.push(prospect);
//       } catch (error: any) {
//         console.error(`Error storing prospect ${profile.fullName || profile.linkedInUrl}:`, error);
//         console.error('Error details:', {
//           message: error.message,
//           code: error.code,
//           meta: error.meta,
//           profile: {
//             linkedInUrl: profile.linkedInUrl,
//             firstName: profile.firstName,
//             lastName: profile.lastName,
//           },
//         });
//         // Continue processing other prospects even if one fails
//       }
//     }

//     return { created, duplicates, prospects };
//   }

//   /**
//    * Get scraping job status
//    */
//   async getJobStatus(jobId: string) {
//     const job = await scraperQueue.getJob(jobId);

//     if (!job) {
//       throw new Error('Job not found');
//     }

//     const state = await job.getState();
//     const progress = job.progress;
//     const result = job.returnvalue;
//     const error = job.failedReason;

//     return {
//       jobId: job.id,
//       status: state,
//       progress,
//       result,
//       error,
//       timestamp: new Date(),
//     };
//   }

//   /**
//    * Get scraping history for tenant
//    */
//   async getScrapingHistory(tenantId: string, limit = 10) {
//     // Get completed and failed jobs from the queue
//     const completed = await scraperQueue.getCompleted(0, limit);
//     const failed = await scraperQueue.getFailed(0, limit);

//     const allJobs = [...completed, ...failed].sort(
//       (a, b) => (b.timestamp || 0) - (a.timestamp || 0)
//     );

//     return allJobs.slice(0, limit).map((job) => ({
//       jobId: job.id,
//       status: job.failedReason ? 'failed' : 'completed',
//       result: job.returnvalue,
//       error: job.failedReason,
//       timestamp: job.timestamp,
//     }));
//   }

//   /**
//    * Stop/cancel a scraping job
//    */
//   async stopJob(jobId: string) {
//     const job = await scraperQueue.getJob(jobId);

//     if (!job) {
//       throw new Error('Job not found');
//     }

//     const state = await job.getState();

//     if (state === 'active' || state === 'waiting' || state === 'delayed') {
//       await job.remove();
//       return { message: 'Job cancelled successfully' };
//     }

//     return { message: `Job is ${state} and cannot be cancelled` };
//   }
// }

// export const scraperService = new ScraperService();
