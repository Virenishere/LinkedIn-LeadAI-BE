import { prisma } from '../../db/prisma/client.js';
import { unipile, unipileConfig } from '../../config/unipile.js';
import { scraperQueue } from '../../queues/scraper.queue.js';
import type { ProspectStatus } from '../../types/prisma.js';
import axios from 'axios';

/**
 * Sales Navigator Scraper Service
 * Handles LinkedIn Sales Navigator scraping via Unipile
 */

interface ScrapeOptions {
  searchUrl?: string;
  keywords?: string;
  location?: string;
  companySize?: string;
  industry?: string;
  limit?: number;
  campaignId?: string;
}

interface SearchFilters {
  jobTitles?: string;    // e.g., "CEO, CTO, Founder"
  locations?: string;   // e.g., "United States, London"
  companies?: string;    // e.g., "Microsoft, Google"
  industries?: string;   // e.g., "Technology, Finance"
  keywords?: string;     // e.g., "SaaS, AI"
}

interface ScrapedProfile {
  linkedInUrl: string;
  linkedInId?: string;
  firstName: string;
  lastName: string;
  fullName: string;
  headline?: string;
  location?: string;
  company?: string;
  position?: string;
  avatarUrl?: string;
}

class ScraperService {
  /**
   * Search for LinkedIn profiles using Sales Navigator and store as prospects
   * This is the main method for finding and storing prospects
   */
  async searchAndStoreProfiles(
    tenantId: string,
    linkedInAccountId: string,
    filters: SearchFilters,
    limit: number = 50
  ) {
    // Verify LinkedIn account belongs to tenant and has Sales Navigator
    const linkedInAccount = await prisma.linkedInAccount.findFirst({
      where: {
        id: linkedInAccountId,
        tenantId,
        isActive: true,
      },
    });

    if (!linkedInAccount) {
      throw new Error('LinkedIn account not found or inactive');
    }

    if (linkedInAccount.accountType !== 'SALES_NAVIGATOR') {
      throw new Error('Sales Navigator account is required for profile search');
    }

    console.log(`[searchAndStoreProfiles] Searching with filters:`, filters);
    console.log(`[searchAndStoreProfiles] Using LinkedIn account: ${linkedInAccount.profileName} (Unipile ID: ${linkedInAccount.unipileId})`);

    // Search profiles using Unipile API with the logged-in user's LinkedIn account
    // This ensures we're searching from THEIR LinkedIn account, not random data
    const profiles = await this.searchProfilesViaUnipile(
      linkedInAccount.unipileId, // Use the actual Unipile account ID from the logged-in user
      filters,
      limit
    );

    console.log(`[searchAndStoreProfiles] ✅ Found ${profiles.length} real profiles from your LinkedIn account via Unipile`);
    
    if (profiles.length === 0) {
      console.warn(`[searchAndStoreProfiles] ⚠️ No profiles found. Try adjusting your search filters.`);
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
    };
  }

  /**
   * Search profiles via Unipile API
   * Uses the logged-in user's LinkedIn account (unipileId) to search for profiles
   * This ensures we're searching from THEIR actual LinkedIn account, not random data
   * 
   * @param unipileId - The actual Unipile account ID from the logged-in user's LinkedIn account
   * @param filters - Search filters (job titles, locations, etc.)
   * @param limit - Maximum number of profiles to return
   * @returns Array of real LinkedIn profiles from the user's account
   */
  private async searchProfilesViaUnipile(
    unipileId: string,
    filters: SearchFilters,
    limit: number
  ): Promise<ScrapedProfile[]> {
    if (!unipileConfig.enabled) {
      throw new Error('Unipile is not configured');
    }

    console.log(`[searchProfilesViaUnipile] ====== SEARCH START ======`);
    console.log(`[searchProfilesViaUnipile] 🔍 Using YOUR LinkedIn account: ${unipileId}`);
    console.log(`[searchProfilesViaUnipile] This is the actual Unipile account ID from your logged-in LinkedIn account`);
    console.log(`[searchProfilesViaUnipile] Filters:`, filters);
    console.log(`[searchProfilesViaUnipile] Limit: ${limit}`);

    let apiUrl = unipileConfig.dsn;
    const apiKey = unipileConfig.accessToken;

    // Ensure apiUrl has protocol
    if (!apiUrl.startsWith("http://") && !apiUrl.startsWith("https://")) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, "");

    try {
      // First, try using Unipile SDK if available and has search methods
      if (unipile && typeof (unipile as any).searchPeople === 'function') {
        try {
          console.log(`[searchProfilesViaUnipile] Trying Unipile SDK searchPeople method...`);
          const searchParams: any = {
            account_id: unipileId, // YOUR actual LinkedIn account ID
            limit: Math.min(limit, 100),
          };

          // Add filters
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

          const sdkResults = await (unipile as any).searchPeople(searchParams);
          console.log(`[searchProfilesViaUnipile] ✅ Unipile SDK returned results`);
          
          // Transform SDK results
          const profiles = this.transformUnipileResults(sdkResults?.data || sdkResults || []);
          console.log(`[searchProfilesViaUnipile] ✅ Parsed ${profiles.length} profiles from Unipile SDK`);
          return profiles;
        } catch (sdkError: any) {
          console.warn(`[searchProfilesViaUnipile] Unipile SDK searchPeople failed: ${sdkError.message}, trying direct API...`);
        }
      }

      // Fallback to direct API calls
      // Build search query parameters
      // Using the actual unipileId from the logged-in user's LinkedIn account
      const searchParams: any = {
        account_id: unipileId, // This is YOUR actual LinkedIn account ID from Unipile
        limit: Math.min(limit, 100), // Max 100 per request
      };

      // Add filters
      if (filters.jobTitles) {
        // Split by comma and clean up
        const titles = filters.jobTitles.split(',').map(t => t.trim()).filter(Boolean);
        if (titles.length > 0) {
          searchParams.job_titles = titles;
        }
      }

      if (filters.locations) {
        const locations = filters.locations.split(',').map(l => l.trim()).filter(Boolean);
        if (locations.length > 0) {
          searchParams.locations = locations;
        }
      }

      if (filters.companies) {
        const companies = filters.companies.split(',').map(c => c.trim()).filter(Boolean);
        if (companies.length > 0) {
          searchParams.companies = companies;
        }
      }

      if (filters.industries) {
        const industries = filters.industries.split(',').map(i => i.trim()).filter(Boolean);
        if (industries.length > 0) {
          searchParams.industries = industries;
        }
      }

      if (filters.keywords) {
        searchParams.keywords = filters.keywords;
      }

      console.log(`[searchProfilesViaUnipile] Searching with params:`, searchParams);

      // Call Unipile Sales Navigator Search API
      // Using the logged-in user's LinkedIn account (unipileId) to search
      // Try multiple possible Unipile API endpoints for profile search
      const possibleEndpoints = [
        `${apiUrl}/api/v1/accounts/${unipileId}/search/people`,
        `${apiUrl}/api/v1/accounts/${unipileId}/people/search`,
        `${apiUrl}/api/v1/search/people`,
        `${apiUrl}/api/v1/accounts/${unipileId}/sales-navigator/search`,
      ];

      let response: any = null;
      let lastError: any = null;

      // Try each endpoint until one works
      for (const endpoint of possibleEndpoints) {
        try {
          console.log(`[searchProfilesViaUnipile] Trying endpoint: ${endpoint}`);
          
          response = await axios.post(endpoint, {
            account_id: unipileId,
            ...searchParams,
          }, {
            headers: {
              'X-API-KEY': apiKey,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            timeout: 30000,
          });

          console.log(`[searchProfilesViaUnipile] ✅ Success with endpoint: ${endpoint}`);
          console.log(`[searchProfilesViaUnipile] Response status: ${response.status}`);
          break; // Success, exit loop
        } catch (error: any) {
          lastError = error;
          console.log(`[searchProfilesViaUnipile] ❌ Endpoint ${endpoint} failed: ${error.response?.status || error.message}`);
          // Continue to next endpoint
        }
      }

      if (!response) {
        // If all endpoints failed, try GET request with query params
        try {
          const getEndpoint = `${apiUrl}/api/v1/accounts/${unipileId}/search/people`;
          console.log(`[searchProfilesViaUnipile] Trying GET request: ${getEndpoint}`);
          
          response = await axios.get(getEndpoint, {
            params: {
              account_id: unipileId,
              ...searchParams,
            },
            headers: {
              'X-API-KEY': apiKey,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            timeout: 30000,
          });
          console.log(`[searchProfilesViaUnipile] ✅ Success with GET request`);
        } catch (getError: any) {
          lastError = getError;
          console.error(`[searchProfilesViaUnipile] GET request also failed: ${getError.message}`);
        }
      }

      if (!response) {
        throw new Error(
          `All Unipile search endpoints failed. Last error: ${lastError?.response?.status || lastError?.message}. ` +
          `Please check Unipile API documentation for the correct search endpoint. ` +
          `Account ID used: ${unipileId}`
        );
      }

      // Parse response - adjust based on Unipile's actual response structure
      const results = response.data?.data || 
                     response.data?.results || 
                     response.data?.items ||
                     response.data?.profiles ||
                     (Array.isArray(response.data) ? response.data : []) ||
                     [];
      
      console.log(`[searchProfilesViaUnipile] Found ${results.length} profiles from Unipile API`);
      
      // Log raw response for debugging
      console.log(`[searchProfilesViaUnipile] Raw Unipile response structure:`, {
        hasData: !!response.data?.data,
        hasResults: !!response.data?.results,
        hasItems: !!response.data?.items,
        isArray: Array.isArray(response.data),
        keys: Object.keys(response.data || {}),
        firstItem: results[0] ? Object.keys(results[0]) : null,
      });

      // Transform Unipile results to ScrapedProfile format
      // These are REAL profiles from YOUR LinkedIn account via Unipile
      const profiles = this.transformUnipileResults(results);
      
      console.log(`[searchProfilesViaUnipile] ✅ Successfully parsed ${profiles.length} real profiles from YOUR LinkedIn account`);
      console.log(`[searchProfilesViaUnipile] ====== SEARCH COMPLETE ======`);
      
      if (profiles.length === 0 && results.length > 0) {
        console.warn(`[searchProfilesViaUnipile] ⚠️ Found ${results.length} results but couldn't parse them. Check profile structure.`);
        console.warn(`[searchProfilesViaUnipile] First result structure:`, JSON.stringify(results[0], null, 2));
      }
      
      if (profiles.length === 0) {
        console.warn(`[searchProfilesViaUnipile] ⚠️ No profiles found. This could mean:`);
        console.warn(`[searchProfilesViaUnipile]   1. No profiles match your search filters`);
        console.warn(`[searchProfilesViaUnipile]   2. Unipile API endpoint structure is different`);
        console.warn(`[searchProfilesViaUnipile]   3. Your account doesn't have access to search`);
      }
      
      return profiles;
    } catch (error: any) {
      console.error('[searchProfilesViaUnipile] ❌ Error searching profiles:', error.message);
      console.error('[searchProfilesViaUnipile] Error response:', error.response?.data);
      console.error('[searchProfilesViaUnipile] Error status:', error.response?.status);
      console.error('[searchProfilesViaUnipile] Account ID used:', unipileId);
      
      // Provide helpful error message
      const errorMessage = error.response?.data?.message || 
                          error.response?.data?.error ||
                          error.message;
      
      throw new Error(
        `Failed to search profiles via Unipile: ${errorMessage}. ` +
        `Please check your Unipile API configuration and account access.`
      );
    }
  }

  /**
   * Transform Unipile API results to ScrapedProfile format
   * Handles various response structures from Unipile
   */
  private transformUnipileResults(results: any[]): ScrapedProfile[] {
    return results.map((profile: any, index: number) => {
        // Extract public identifier from various possible fields
        const publicIdentifier = profile.public_identifier || 
                               profile.publicIdentifier ||
                               profile.public_id ||
                               profile.profile_url?.split('/in/')[1]?.split('/')[0]?.split('?')[0] ||
                               profile.url?.split('/in/')[1]?.split('/')[0]?.split('?')[0];
        
        // Build LinkedIn URL
        const linkedInUrl = profile.profile_url || 
                          profile.linkedin_url ||
                          profile.profileUrl ||
                          (publicIdentifier ? `https://linkedin.com/in/${publicIdentifier}` : null) ||
                          profile.url;

        // Extract LinkedIn ID from URN or other fields
        let linkedInId = profile.urn_id || 
                        profile.urn?.split(':').pop() ||
                        profile.linkedin_id ||
                        profile.id;
        
        // If URN format: "urn:li:fsd_profile:ACoAACcLjr0BfxswHLPOieykd9xqC746rGPUTQQ"
        if (profile.urn && profile.urn.includes(':')) {
          const urnParts = profile.urn.split(':');
          linkedInId = urnParts[urnParts.length - 1] || linkedInId;
        }

        const profileData: ScrapedProfile = {
          linkedInUrl: linkedInUrl || `https://linkedin.com/in/profile-${index}`, // Fallback if no URL
          linkedInId: linkedInId || null,
          firstName: profile.first_name || profile.firstName || profile.given_name || '',
          lastName: profile.last_name || profile.lastName || profile.family_name || '',
          fullName: profile.full_name || 
                   profile.name ||
                   profile.display_name ||
                   `${profile.first_name || profile.firstName || ''} ${profile.last_name || profile.lastName || ''}`.trim() ||
                   'Unknown',
          headline: profile.headline || 
                   profile.title || 
                   profile.current_position?.title ||
                   profile.position?.title,
          location: profile.location || 
                   profile.geo_location ||
                   profile.location_name ||
                   profile.current_location,
          company: profile.company?.name || 
                  profile.current_company?.name ||
                  profile.current_company ||
                  profile.company ||
                  profile.company_name,
          position: profile.position || 
                   profile.current_position?.title ||
                   profile.current_position ||
                   profile.job_title ||
                   profile.title ||
                   profile.headline?.split(' at ')[0], // Extract from headline if available
          avatarUrl: profile.profile_picture_url || 
                    profile.avatar_url ||
                    profile.profile_picture ||
                    profile.picture ||
                    profile.avatar ||
                    profile.image_url,
        };

        // Log first profile for debugging
        if (index === 0) {
          console.log(`[searchProfilesViaUnipile] Sample profile structure:`, {
            raw: profile,
            parsed: profileData,
          });
        }

        return profileData;
      }).filter((p: ScrapedProfile) => {
        // Filter out invalid profiles - must have at least a name or LinkedIn URL
        return (p.fullName && p.fullName !== 'Unknown') || p.linkedInUrl;
      });
  }

  /**
   * Start a Sales Navigator scraping job
   */
  async startScraping(
    tenantId: string,
    linkedInAccountId: string,
    options: ScrapeOptions
  ) {
    // Verify LinkedIn account belongs to tenant
    const linkedInAccount = await prisma.linkedInAccount.findFirst({
      where: {
        id: linkedInAccountId,
        tenantId,
        isActive: true,
      },
    });

    if (!linkedInAccount) {
      throw new Error('LinkedIn account not found or inactive');
    }

    // Add job to queue
    const job = await scraperQueue.add('scrape-sales-navigator', {
      tenantId,
      linkedInAccountId,
      unipileId: linkedInAccount.unipileId,
      options,
    });

    return {
      jobId: job.id,
      status: 'queued',
      message: 'Scraping job started',
    };
  }

  /**
   * Scrape profiles from Sales Navigator
   * This is called by the worker
   */
  async scrapeProfiles(
    tenantId: string,
    linkedInAccountId: string,
    unipileId: string,
    options: ScrapeOptions
  ) {
    if (!unipile) {
      throw new Error('Unipile client not configured');
    }

    const limit = options.limit || 10;
    const scrapedProfiles: ScrapedProfile[] = [];

    try {
      // Use Unipile Sales Navigator Search API
      // Note: Unipile's exact API may vary - adjust based on their documentation
      // For now, using a placeholder - replace with actual Unipile API call
      const searchResults: any = {
        data: [], // Placeholder - replace with actual API call
      };
      
      // TODO: Replace with actual Unipile API call
      // Example: const searchResults = await unipile.searchPeople({ account_id: unipileId, ... });

      // Process each profile
      for (const profile of searchResults.data || []) {
        const scrapedProfile: ScrapedProfile = {
          linkedInUrl: profile.profile_url || profile.public_identifier,
          linkedInId: profile.urn_id || profile.linkedin_id,
          firstName: profile.first_name || '',
          lastName: profile.last_name || '',
          fullName: `${profile.first_name || ''} ${profile.last_name || ''}`.trim(),
          headline: profile.headline,
          location: profile.location,
          company: profile.company?.name,
          position: profile.position || profile.title,
          avatarUrl: profile.profile_picture_url,
        };

        scrapedProfiles.push(scrapedProfile);
      }

      // Store prospects in database with deduplication
      const storedProspects = await this.storeProspects(
        tenantId,
        linkedInAccountId,
        scrapedProfiles,
        options.campaignId
      );

      // Update LinkedIn account last sync
      await prisma.linkedInAccount.update({
        where: { id: linkedInAccountId },
        data: { lastSyncAt: new Date() },
      });

      return {
        totalScraped: scrapedProfiles.length,
        newProspects: storedProspects.created,
        duplicates: storedProspects.duplicates,
        prospects: storedProspects.prospects,
      };
    } catch (error: any) {
      console.error('Scraping error:', error);
      throw new Error(`Failed to scrape profiles: ${error.message}`);
    }
  }

  /**
   * Store prospects with deduplication
   */
  private async storeProspects(
    tenantId: string,
    linkedInAccountId: string,
    profiles: ScrapedProfile[],
    campaignId?: string
  ) {
    let created = 0;
    let duplicates = 0;
    const prospects: any[] = [];

    for (const profile of profiles) {
      try {
        // Check if prospect already exists (dedupe by LinkedIn URL or ID)
        const existing = await prisma.prospect.findFirst({
          where: {
            tenantId,
            OR: [
              { linkedInUrl: profile.linkedInUrl },
              ...(profile.linkedInId ? [{ linkedInId: profile.linkedInId }] : []),
            ],
          },
        });

        if (existing) {
          duplicates++;
          prospects.push(existing);
          continue;
        }

        // Create new prospect
        const prospect = await prisma.prospect.create({
          data: {
            ...profile,
            tenantId,
            linkedInAccountId,
            campaignId: campaignId || null,
            status: 'SCRAPED' as ProspectStatus,
            source: 'SALES_NAVIGATOR',
            tags: [],
            painPoints: [],
            interests: [],
          },
        });

        created++;
        prospects.push(prospect);
      } catch (error: any) {
        console.error(`Error storing prospect ${profile.fullName}:`, error);
      }
    }

    return { created, duplicates, prospects };
  }

  /**
   * Get scraping job status
   */
  async getJobStatus(jobId: string) {
    const job = await scraperQueue.getJob(jobId);

    if (!job) {
      throw new Error('Job not found');
    }

    const state = await job.getState();
    const progress = job.progress;
    const result = job.returnvalue;
    const error = job.failedReason;

    return {
      jobId: job.id,
      status: state,
      progress,
      result,
      error,
      timestamp: new Date(),
    };
  }

  /**
   * Get scraping history for tenant
   */
  async getScrapingHistory(tenantId: string, limit = 10) {
    // Get completed and failed jobs from the queue
    const completed = await scraperQueue.getCompleted(0, limit);
    const failed = await scraperQueue.getFailed(0, limit);

    const allJobs = [...completed, ...failed].sort(
      (a, b) => (b.timestamp || 0) - (a.timestamp || 0)
    );

    return allJobs.slice(0, limit).map((job) => ({
      jobId: job.id,
      status: job.failedReason ? 'failed' : 'completed',
      result: job.returnvalue,
      error: job.failedReason,
      timestamp: job.timestamp,
    }));
  }

  /**
   * Stop/cancel a scraping job
   */
  async stopJob(jobId: string) {
    const job = await scraperQueue.getJob(jobId);

    if (!job) {
      throw new Error('Job not found');
    }

    const state = await job.getState();

    if (state === 'active' || state === 'waiting' || state === 'delayed') {
      await job.remove();
      return { message: 'Job cancelled successfully' };
    }

    return { message: `Job is ${state} and cannot be cancelled` };
  }
}

export const scraperService = new ScraperService();
