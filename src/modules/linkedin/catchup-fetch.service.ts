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
      throw new Error(
        `Failed to fetch catchup data from LinkedIn API. All endpoints failed. Last error: ${errorMessage}\n` +
        `Note: The catchup/anniversary endpoint may not be available in your Unipile plan.`
      );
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

    // Store anniversaries in database
    await this.storeAnniversaries(tenantId, accountId, uniqueAnniversaries);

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
          // Update existing record
          await prisma.catchupAnniversary.update({
            where: { id: existing.id },
            data: {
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
