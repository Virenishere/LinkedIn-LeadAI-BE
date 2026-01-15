import { prisma } from '../../db/prisma/client.js';
import { unipileConfig } from '../../config/unipile.js';
import axios from 'axios';

interface CatchupFetchParams {
  accountId: string;
  tenantId: string;
}

interface AnniversaryData {
  linkedInId?: string;
  linkedInUrl?: string;
  firstName: string;
  lastName: string;
  fullName: string;
  headline?: string;
  location?: string;
  company?: string;
  position?: string;
  avatarUrl?: string;
  sector?: string;
  anniversaryDate: Date;
  anniversaryType?: string;
  years?: number;
  isConnected: boolean;
}

export class CatchupFetchService {
  /**
   * Fetch catchup/anniversary data from LinkedIn via Unipile API
   * Instead of scraping with Playwright, we use the Unipile API to get feed/anniversary data
   * Returns empty array if endpoints are not available (404/422)
   */
  async fetchCatchup(params: CatchupFetchParams): Promise<AnniversaryData[]> {
    const { accountId, tenantId } = params;

    // Get LinkedIn account
    const account = await prisma.linkedInAccount.findFirst({
      where: {
        id: accountId,
        tenantId,
        isActive: true,
      },
    });

    if (!account?.unipileId) {
      throw new Error('No active LinkedIn account found with Unipile ID');
    }

    console.log(`[CatchupFetch] Fetching catchup data for account: ${account.unipileId}`);

    const anniversaries: AnniversaryData[] = [];

    // Try multiple Unipile endpoints to get feed/anniversary data
    const endpoints = [
      `/api/v1/linkedin/feed`,
      `/api/v1/users/feed`,
      `/api/v1/linkedin/catchup`,
      `/api/v1/users/catchup`,
      `/api/v1/linkedin/anniversaries`,
      `/api/v1/users/anniversaries`,
    ];

    let apiUrl = unipileConfig.dsn;
    if (!apiUrl.startsWith('http')) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, '');

    const headers = {
      'X-API-KEY': unipileConfig.accessToken,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };

    let lastError: any = null;
    let success = false;

    // Try each endpoint
    for (const endpoint of endpoints) {
      try {
        console.log(`[CatchupFetch] Trying endpoint: ${endpoint}`);
        
        const response = await axios.get(`${apiUrl}${endpoint}`, {
          headers,
          params: {
            account_id: account.unipileId,
            limit: 100,
          },
          timeout: 30000,
        });

        const data = response.data?.data || response.data?.items || response.data || [];
        
        if (Array.isArray(data) && data.length > 0) {
          console.log(`[CatchupFetch] ✅ Success with ${endpoint}, found ${data.length} items`);
          const parsed = this.parseAnniversariesFromFeed(data);
          anniversaries.push(...parsed);
          success = true;
          break;
        } else if (data && typeof data === 'object') {
          // Try to extract items from nested structure
          const items = data.items || data.data || data.feed || data.updates || [];
          if (Array.isArray(items) && items.length > 0) {
            console.log(`[CatchupFetch] ✅ Success with ${endpoint}, found ${items.length} items in nested structure`);
            const parsed = this.parseAnniversariesFromFeed(items);
            anniversaries.push(...parsed);
            success = true;
            break;
          }
        }
      } catch (error: any) {
        lastError = error;
        console.log(`[CatchupFetch] ❌ Failed ${endpoint}: ${error.response?.status || error.message}`);
        // Continue to next endpoint
      }
    }

    // If no endpoint worked, try using the feed API with different parameters
    if (!success && anniversaries.length === 0) {
      console.log('[CatchupFetch] Trying feed API with catchup filter...');
      try {
        const response = await axios.get(`${apiUrl}/api/v1/linkedin/feed`, {
          headers,
          params: {
            account_id: account.unipileId,
            filter: 'catchup',
            type: 'anniversary',
            limit: 100,
          },
          timeout: 30000,
        });

        const data = response.data?.data || response.data?.items || response.data || [];
        if (Array.isArray(data) && data.length > 0) {
          const parsed = this.parseAnniversariesFromFeed(data);
          anniversaries.push(...parsed);
          success = true;
        }
      } catch (error: any) {
        console.log('[CatchupFetch] Feed API with filter also failed:', error.message);
      }
    }

    if (!success && anniversaries.length === 0) {
      const errorMessage = lastError?.response?.data?.message || lastError?.message || 'Unknown error';
      const statusCode = lastError?.response?.status;
      
      // Handle gracefully - return empty array instead of throwing error
      // This allows the frontend to display "no anniversaries" instead of an error
      if (statusCode === 404 || statusCode === 422) {
        console.warn(
          `[CatchupFetch] ⚠️ Catchup/anniversary endpoints not available (${statusCode}). ` +
          `This feature may not be included in your Unipile plan. Returning empty result.`
        );
        return [];
      }
      
      // For other errors, still log but return empty array gracefully
      console.warn(
        `[CatchupFetch] ⚠️ Failed to fetch catchup data from LinkedIn API. All endpoints failed. ` +
        `Last error: ${errorMessage}. Returning empty result.`
      );
      return [];
    }

    // Remove duplicates
    const uniqueAnniversaries = Array.from(
      new Map(
        anniversaries.map((a) => [
          a.linkedInId || a.fullName,
          a,
        ])
      ).values()
    );

    console.log(`[CatchupFetch] ✅ Found ${uniqueAnniversaries.length} unique anniversaries`);

    // Store anniversaries first, then enrich in background to avoid timeout
    await this.storeAnniversaries(tenantId, accountId, uniqueAnniversaries);

    // Enrich anniversaries with correct LinkedIn IDs in background (non-blocking)
    if (uniqueAnniversaries.length > 0 && account.unipileId) {
      console.log(`[CatchupFetch] Starting background enrichment for ${uniqueAnniversaries.length} anniversaries...`);
      
      // Run enrichment in background - don't await to avoid timeout
      this.enrichAndUpdateAnniversaries(tenantId, accountId, uniqueAnniversaries, account.unipileId)
        .catch((error) => {
          console.warn(`[CatchupFetch] Background enrichment failed:`, error.message);
        });
    }

    // Store anniversaries in database (only if we have data)
    if (uniqueAnniversaries.length > 0) {
      await this.storeAnniversaries(tenantId, accountId, uniqueAnniversaries);
    }

    return uniqueAnniversaries;
  }

  /**
   * Parse anniversary data from LinkedIn feed/API response
   */
  private parseAnniversariesFromFeed(feedItems: any[]): AnniversaryData[] {
    const anniversaries: AnniversaryData[] = [];

    const normalizeToDay = (d: Date) => {
      const nd = new Date(d);
      nd.setHours(0, 0, 0, 0);
      return nd;
    };

    for (const item of feedItems) {
      try {
        // Check if this item is an anniversary/birthday
        const updateType = item.updateMetadata?.updateType || 
                          item.updateType || 
                          item.type ||
                          item.$type ||
                          '';
        
        const typeStr = String(updateType).toLowerCase();
        const isCelebration =
          updateType === 'CONNECTION_ANNIVERSARY' ||
          updateType === 'MEMBER_BIRTHDAY' ||
          typeStr.includes('anniversary') ||
          typeStr.includes('birthday') ||
          item.anniversaryDate ||
          item.anniversaryYears ||
          item.years ||
          item.birthday;

        if (!isCelebration) continue;

        // Extract actor/profile information
        const actor = item.actor || 
                     item.miniProfile || 
                     item.entity || 
                     item.profile ||
                     item.user ||
                     item;

        const firstName = actor.firstName || 
                         actor.localizedFirstName || 
                         actor.first_name ||
                         '';
        const lastName = actor.lastName || 
                        actor.localizedLastName || 
                        actor.last_name ||
                        '';
        const fullName = `${firstName} ${lastName}`.trim() || 
                       actor.name || 
                       actor.full_name ||
                       '';
        
        if (!fullName || fullName === 'Unknown') continue;

        const headline = item.headline ||
                        actor.headline ||
                        actor.localizedHeadline ||
                        actor.title?.text ||
                        actor.title ||
                        item.primarySubtitle?.text ||
                        '';

        const location = item.location ||
                        actor.locationName ||
                        actor.geoLocationName ||
                        actor.location ||
                        item.secondarySubtitle?.text ||
                        '';

        // Determine anniversary type
        let anniversaryType: string = 'WORK_ANNIVERSARY';
        const headlineText = String(headline || '').toLowerCase();
        const itemText = JSON.stringify(item).toLowerCase();

        if (
          updateType === 'MEMBER_BIRTHDAY' ||
          typeStr.includes('birthday') ||
          item.birthday ||
          headlineText.includes('birthday') ||
          headlineText.includes('happy birthday') ||
          itemText.includes('"birthday"') ||
          (headlineText.includes('celebrate') && headlineText.includes('today'))
        ) {
          anniversaryType = 'BIRTHDAY';
        } else if (
          updateType === 'CONNECTION_ANNIVERSARY' ||
          typeStr.includes('anniversary') ||
          item.anniversaryYears ||
          headlineText.includes('work anniversary') ||
          (headlineText.includes('completed') && headlineText.includes('year')) ||
          (headlineText.includes('anniversary') && headlineText.includes('at'))
        ) {
          anniversaryType = 'WORK_ANNIVERSARY';
        }

        // Extract years
        let years: number | undefined;
        if (item.years || item.anniversaryYears) {
          years = item.years || item.anniversaryYears;
        } else if (typeof headline === 'string') {
          const yearMatch = headline.match(/(\d+)(?:st|nd|rd|th)?\s*(?:year|yr|anniversary)/i);
          if (yearMatch) years = parseInt(yearMatch[1]);
        }

        // Extract anniversary date
        let anniversaryDate: Date | null = null;
        if (item.anniversaryDate) {
          anniversaryDate = new Date(item.anniversaryDate);
        } else if (item.created?.time) {
          anniversaryDate = new Date(item.created.time);
        } else if (item.timestamp) {
          anniversaryDate = new Date(item.timestamp);
        } else if (item.createdAt) {
          anniversaryDate = new Date(item.createdAt);
        } else if (item.time) {
          anniversaryDate = new Date(item.time);
        }
        const finalDate = normalizeToDay(anniversaryDate || new Date());

        // Extract LinkedIn profile info
        const publicIdentifier = actor.publicIdentifier ||
                                actor.username ||
                                actor.public_identifier ||
                                actor.entityUrn?.split(':').pop()?.split(',')[0];
        const linkedInId = actor.id || 
                          actor.member_urn ||
                          actor.entityUrn?.split(':').pop();
        const linkedInUrl = publicIdentifier
          ? `https://www.linkedin.com/in/${publicIdentifier}`
          : linkedInId
            ? `https://www.linkedin.com/in/${linkedInId}`
            : actor.profile_url ||
              actor.profileUrl ||
              undefined;

        // Extract company and position from headline
        let company: string | null = null;
        if (typeof headline === 'string') {
          const atMatch = headline.match(/\bat\s+([^,|•]+)/i);
          if (atMatch) company = atMatch[1].trim();
        }
        const position =
          typeof headline === 'string'
            ? headline.split(' at ')[0]?.split(' | ')[0]?.trim() || null
            : null;

        const sector = item.industry || 
                      actor.industry || 
                      null;

        const isConnected =
          item.connectionStatus === 'CONNECTED' ||
          actor.connectionStatus === 'CONNECTED' ||
          item.isConnected === true ||
          actor.isConnected === true;

        anniversaries.push({
          linkedInId: linkedInId || publicIdentifier,
          linkedInUrl,
          firstName: firstName || fullName.split(' ')[0] || '',
          lastName: lastName || fullName.split(' ').slice(1).join(' ') || '',
          fullName,
          headline: headline || null,
          location: location || null,
          company,
          position,
          avatarUrl: actor.profilePicture?.displayImage ||
                    actor.profileImage ||
                    actor.profile_picture_url ||
                    actor.avatar_url ||
                    null,
          sector,
          anniversaryDate: finalDate,
          anniversaryType,
          years,
          isConnected,
        });

        console.log(
          `✅ [API] Found ${anniversaryType === 'BIRTHDAY' ? 'birthday' : 'work anniversary'}: ${fullName}${years ? ` - ${years} years` : ''}`
        );
      } catch (err: any) {
        console.warn(`⚠️ Error parsing feed item:`, err.message);
        // Continue with next item
      }
    }

    return anniversaries;
  }

  /**
   * Enrich and update anniversaries in the database with correct LinkedIn IDs
   * This runs in the background to avoid blocking the main flow
   */
  private async enrichAndUpdateAnniversaries(
    tenantId: string,
    accountId: string,
    anniversaries: AnniversaryData[],
    unipileAccountId: string
  ): Promise<void> {
    console.log(`[CatchupFetch] Starting background enrichment for ${anniversaries.length} anniversaries...`);
    
    const enriched = await this.enrichAnniversariesWithCorrectIds(anniversaries, unipileAccountId);
    
    // Update database records with enriched IDs
    let updatedCount = 0;
    for (const ann of enriched) {
      try {
        // Find by linkedInUrl or fullName + anniversaryDate since linkedInId might have changed
        const existing = await prisma.catchupAnniversary.findFirst({
          where: {
            tenantId,
            anniversaryDate: ann.anniversaryDate,
            OR: [
              { linkedInUrl: ann.linkedInUrl },
              { fullName: ann.fullName },
            ],
          },
        });

        if (existing && ann.linkedInId && existing.linkedInId !== ann.linkedInId) {
          // Update with enriched ID
          await prisma.catchupAnniversary.update({
            where: { id: existing.id },
            data: { linkedInId: ann.linkedInId },
          });
          updatedCount++;
        }
      } catch (err: any) {
        console.warn(`[CatchupFetch] Failed to update anniversary ${ann.fullName}:`, err.message);
      }
    }
    
    console.log(`[CatchupFetch] ✅ Background enrichment complete: ${updatedCount} records updated`);
  }

  /**
   * Enrich anniversaries with correct LinkedIn IDs by searching for profiles
   * This ensures we store fsd_profile IDs or member_urns instead of public identifiers
   */
  private async enrichAnniversariesWithCorrectIds(
    anniversaries: AnniversaryData[],
    unipileAccountId: string
  ): Promise<AnniversaryData[]> {
    const enriched: AnniversaryData[] = [];
    let enrichedCount = 0;
    let skippedCount = 0;

    for (const ann of anniversaries) {
      try {
        // Check if we already have a valid ID format (not a public identifier)
        const hasValidId = ann.linkedInId && (
          ann.linkedInId.startsWith('urn:li:') ||
          ann.linkedInId.startsWith('AC') ||
          /^\d+$/.test(ann.linkedInId)
        );

        // If we have a valid ID, use it as-is
        if (hasValidId) {
          enriched.push(ann);
          continue;
        }

        // If we only have a public identifier (username), try to search for the profile
        const publicIdentifier = ann.linkedInId || ann.linkedInUrl?.split('/in/')[1]?.split('/')[0];
        
        if (!publicIdentifier) {
          // No identifier at all, skip enrichment
          enriched.push(ann);
          skippedCount++;
          continue;
        }

        // Check if it's a public identifier (username format with hyphens)
        const isPublicIdentifier = 
          !publicIdentifier.startsWith('urn:li:') &&
          !publicIdentifier.startsWith('AC') &&
          !/^\d+$/.test(publicIdentifier) &&
          publicIdentifier.includes('-');

          if (isPublicIdentifier) {
            console.log(`[CatchupFetch] Searching for correct ID for: ${publicIdentifier}`);
            
            // Try to lookup the profile to get the correct ID format
            const correctId = await this.lookupProfileId(unipileAccountId, publicIdentifier);
            
            if (correctId) {
              console.log(`[CatchupFetch] ✅ Found correct ID for ${publicIdentifier}: ${correctId}`);
              enriched.push({
                ...ann,
                linkedInId: correctId,
              });
              enrichedCount++;
            } else {
              // Couldn't find the profile, keep original but log warning
              console.warn(`[CatchupFetch] ⚠️ Could not find correct ID for ${publicIdentifier}, keeping original`);
              enriched.push(ann);
              skippedCount++;
            }
            
          // Add small delay to avoid rate limiting (reduced delay for faster processing)
          if (enriched.length < anniversaries.length) {
            await new Promise(resolve => setTimeout(resolve, 200)); // 200ms delay (reduced from 500ms)
          }
          } else {
            // Not a public identifier, use as-is
            enriched.push(ann);
          }
      } catch (error: any) {
        console.warn(`[CatchupFetch] ⚠️ Error enriching anniversary for ${ann.fullName}:`, error.message);
        // On error, keep original
        enriched.push(ann);
        skippedCount++;
      }
    }

    console.log(`[CatchupFetch] Enrichment complete: ${enrichedCount} enriched, ${skippedCount} skipped`);
    return enriched;
  }

  /**
   * Lookup LinkedIn profile ID by public identifier (username)
   * Returns fsd_profile ID, member_urn, or null if not found
   */
  private async lookupProfileId(
    unipileAccountId: string,
    publicIdentifier: string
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

    const headers = {
      'X-API-KEY': unipileConfig.accessToken,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };

    // Strategy 1: Try to get profile directly by URL/username using GET /api/v1/users/{provider_id}
    try {
      console.log(`[CatchupFetch] Trying direct profile lookup for: ${username}`);
      const profileResponse = await axios.get(
        `${apiUrl}/api/v1/users/${encodeURIComponent(username)}`,
        {
          headers,
          params: { account_id: unipileAccountId },
          timeout: 30000,
        },
      );

      if (profileResponse.data) {
        const profile = profileResponse.data;
        // Extract LinkedIn ID - prioritize attendeeId, then fsd_profile format
        let linkedInId = null;

        // Priority 1: attendeeId (most reliable for messaging)
        if (profile.attendee_id || profile.attendeeId) {
          linkedInId = profile.attendee_id || profile.attendeeId;
          console.log(`[CatchupFetch] ✅ Found attendeeId via direct lookup: ${linkedInId}`);
          return linkedInId;
        }

        // Priority 2: fsd_profile format (starts with ACo, ACw, etc.)
        const possibleFsdId = profile.id || profile.fsd_profile_id || profile.profile_id;
        if (possibleFsdId && /^AC[ow][A-Z0-9_-]+$/i.test(possibleFsdId)) {
          linkedInId = possibleFsdId;
        }
        // Priority 3: member_urn format
        else if (profile.member_urn || profile.urn_id) {
          linkedInId = profile.member_urn || profile.urn_id;
        }
        // Priority 4: Extract from URN if available
        else if (profile.urn && profile.urn.includes('fsd_profile:')) {
          linkedInId = profile.urn.split('fsd_profile:')[1];
        } else if (profile.urn && profile.urn.includes('member:')) {
          linkedInId = profile.urn;
        }
        // Priority 5: Numeric ID (fallback - may not work for messaging)
        else if (profile.id && /^\d+$/.test(profile.id)) {
          linkedInId = profile.id;
        }

        if (linkedInId && (
          linkedInId.startsWith('urn:li:') ||
          /^\d+$/.test(linkedInId) ||
          /^AC[ow][A-Z0-9_-]+$/i.test(linkedInId)
        )) {
          console.log(`[CatchupFetch] ✅ Found ID via direct lookup: ${linkedInId}`);
          return linkedInId;
        }
      }
    } catch (directError: any) {
      console.log(`[CatchupFetch] Direct lookup failed: ${directError.response?.status || directError.message}`);
      // Continue to search method
    }

    // Strategy 2: Try searching using Sales Navigator (may fail with 400)
    const searchUrl = `https://www.linkedin.com/sales/search/people?query=(${encodeURIComponent(username)})&count=10&start=0`;

    try {
      console.log(`[CatchupFetch] Trying Sales Navigator search for: ${username}`);
      const response = await axios.post(
        `${apiUrl}/api/v1/linkedin/search?account_id=${unipileAccountId}`,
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
          // Priority 4: Use id or linkedin_id as fallback (if valid format)
          else if (profile.id || profile.linkedin_id) {
            const candidateId = profile.id || profile.linkedin_id;
            // Only use if it's a valid format
            if (
              candidateId.startsWith('urn:li:') ||
              /^\d+$/.test(candidateId) ||
              /^AC[ow][A-Z0-9_-]+$/i.test(candidateId)
            ) {
              linkedInId = candidateId;
            }
          }

          // Return if we found a valid ID
          if (
            linkedInId &&
            typeof linkedInId === 'string' &&
            (linkedInId.startsWith('urn:li:') ||
              /^\d+$/.test(linkedInId) ||
              /^AC[ow][A-Z0-9_-]+$/i.test(linkedInId))
          ) {
            return linkedInId;
          }
        }
      }

      return null;
    } catch (error: any) {
      // Search may fail if profile is not in Sales Navigator or API is unavailable
      const errorDetails = error.response?.data || error.message;
      console.warn(
        `[CatchupFetch] Sales Navigator search failed for ${username}:`,
        error.response?.status || 'N/A',
        errorDetails,
      );
      return null;
    }
  }

  /**
   * Store anniversaries in database
   */
  private async storeAnniversaries(
    tenantId: string,
    accountId: string,
    anniversaries: AnniversaryData[],
  ) {
    console.log(`💾 Storing ${anniversaries.length} anniversaries...`);
    let created = 0;
    let updated = 0;
    let skipped = 0;

    for (const ann of anniversaries) {
      try {
        // Check if anniversary already exists
        const existing = await prisma.catchupAnniversary.findFirst({
          where: {
            tenantId,
            linkedInId: ann.linkedInId || undefined,
            anniversaryDate: ann.anniversaryDate,
          },
        });

        if (existing) {
          // Update existing record (including linkedInId if it's been enriched)
          await prisma.catchupAnniversary.update({
            where: { id: existing.id },
            data: {
              linkedInId: ann.linkedInId, // Update ID if it was enriched
              firstName: ann.firstName,
              lastName: ann.lastName,
              fullName: ann.fullName,
              headline: ann.headline,
              location: ann.location,
              company: ann.company,
              position: ann.position,
              avatarUrl: ann.avatarUrl,
              sector: ann.sector,
              anniversaryType: ann.anniversaryType,
              years: ann.years,
              isConnected: ann.isConnected,
              linkedInUrl: ann.linkedInUrl,
            },
          });
          updated++;
        } else {
          // Create new record
          await prisma.catchupAnniversary.create({
            data: {
              tenantId,
              linkedInAccountId: accountId,
              linkedInId: ann.linkedInId,
              linkedInUrl: ann.linkedInUrl,
              firstName: ann.firstName,
              lastName: ann.lastName,
              fullName: ann.fullName,
              headline: ann.headline,
              location: ann.location,
              company: ann.company,
              position: ann.position,
              avatarUrl: ann.avatarUrl,
              sector: ann.sector,
              anniversaryDate: ann.anniversaryDate,
              anniversaryType: ann.anniversaryType || 'WORK_ANNIVERSARY',
              years: ann.years,
              isConnected: ann.isConnected,
              connectionStatus: ann.isConnected ? 'CONNECTED' : 'NOT_CONNECTED',
              source: 'LINKEDIN_API',
            },
          });
          created++;
        }
      } catch (err: any) {
        console.warn(`⚠️ Failed to store anniversary for ${ann.fullName}:`, err.message);
        skipped++;
      }
    }

    console.log(`📊 Summary: Created: ${created}, Updated: ${updated}, Skipped: ${skipped}`);
  }
}

export const catchupFetchService = new CatchupFetchService();
