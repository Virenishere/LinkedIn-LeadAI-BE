import { Response } from 'express';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma, withRetry } from '../../db/prisma/client.js';
import { catchupFetchService } from './catchup-fetch.service.js';
import { catchupScraper } from './catchup-scraper.service.js';
import { linkedinService } from './linkedin.service.js';

export class CatchupController {
  private setNoCache(res: Response) {
    // Prevent browser/proxy caching (avoids confusing 304s during debugging)
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }

  /* ================= FETCH CATCHUP DATA ================= */
  async scrapeCatchup(req: AuthRequest, res: Response) {
    try {
      this.setNoCache(res);
      const user = req.user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { accountId } = req.body;

      if (!accountId) {
        return res.status(400).json({
          success: false,
          message: 'accountId is required',
          help: 'Provide the LinkedIn account ID from GET /api/v1/unipile/linkedin/accounts',
        });
      }

      // Resolve the correct LinkedIn Account ID
      let resolvedAccountId = accountId;
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId);

      if (!isUUID) {
        const linkedInAccount = await withRetry(() =>
          prisma.linkedInAccount.findFirst({
            where: {
              OR: [{ unipileId: accountId }, { id: accountId }],
              tenantId: user.tenantId,
            },
          })
        );

        if (!linkedInAccount) {
          // Check if there are any accounts for this tenant
          const anyAccounts = await withRetry(() =>
            prisma.linkedInAccount.findMany({
              where: { tenantId: user.tenantId },
              select: { id: true, profileName: true, unipileId: true },
            })
          );

          return res.status(404).json({
            success: false,
            message: `LinkedIn account not found for ID: ${accountId}`,
            help: anyAccounts.length > 0
              ? {
                  message: 'Available accounts for your tenant:',
                  accounts: anyAccounts.map((a) => ({
                    id: a.id,
                    profileName: a.profileName,
                    unipileId: a.unipileId,
                  })),
                  setupEndpoint: 'POST /api/v1/unipile/linkedin/sales/setup',
                }
              : {
                  message: 'No LinkedIn accounts found. Please connect a LinkedIn account first.',
                },
          });
        }

        resolvedAccountId = linkedInAccount.id;
      } else {
        // Verify the account exists and belongs to this tenant
        const account = await withRetry(() =>
          prisma.linkedInAccount.findFirst({
            where: {
              id: resolvedAccountId,
              tenantId: user.tenantId,
            },
          })
        );

        if (!account) {
          return res.status(404).json({
            success: false,
            message: `LinkedIn account not found or does not belong to your tenant`,
            accountId: resolvedAccountId,
          });
        }
      }

      // Verify account has Unipile ID (required for API access)
      const accountWithUnipile = await withRetry(() =>
        prisma.linkedInAccount.findFirst({
          where: { id: resolvedAccountId, tenantId: user.tenantId },
          select: { id: true, unipileId: true, isActive: true },
        })
      );

      if (!accountWithUnipile?.unipileId) {
        return res.status(400).json({
          success: false,
          message: 'LinkedIn account does not have Unipile ID configured',
          accountId: resolvedAccountId,
          help: 'The account must be connected via Unipile to use the API. Please reconnect the account.',
        });
      }

      if (!accountWithUnipile.isActive) {
        return res.status(400).json({
          success: false,
          message: 'LinkedIn account is not active',
          accountId: resolvedAccountId,
        });
      }

      console.log(`✅ Account ${resolvedAccountId} found with Unipile ID, proceeding with fetch from LinkedIn API...`);

      let anniversaries: any[] = [];
      let source = 'API';
      let message = '';

      // Try API fetch first
      try {
        anniversaries = await catchupFetchService.fetchCatchup({
          tenantId: user.tenantId,
          accountId: resolvedAccountId,
        });

        if (anniversaries.length > 0) {
          message = 'Catchup data fetched from LinkedIn API successfully. Anniversaries sorted by date (latest first).';
        } else {
          // API returned empty - fall back to scraper
          console.log('[Catchup] API returned empty results, falling back to scraper...');
          source = 'SCRAPER';
          try {
            anniversaries = await catchupScraper.scrapeCatchup({
              tenantId: user.tenantId,
              accountId: resolvedAccountId,
            });
            message = anniversaries.length > 0
              ? 'Catchup data scraped from LinkedIn successfully. Anniversaries sorted by date (latest first).'
              : 'No anniversaries found. There may be no anniversaries to display at this time.';
          } catch (scraperError: any) {
            console.warn('[Catchup] Scraper fallback failed:', scraperError.message);
            // If scraper also fails, return empty with helpful message
            message = 'No anniversaries found. The catchup/anniversary endpoint may not be available in your Unipile plan. ' +
              'To use the scraper fallback, ensure LinkedIn cookies are set up via POST /api/v1/unipile/linkedin/sales/setup';
          }
        }
      } catch (apiError: any) {
        // API failed completely - try scraper as fallback
        console.log('[Catchup] API fetch failed, falling back to scraper...', apiError.message);
        source = 'SCRAPER';
        try {
          anniversaries = await catchupScraper.scrapeCatchup({
            tenantId: user.tenantId,
            accountId: resolvedAccountId,
          });
          message = anniversaries.length > 0
            ? 'Catchup data scraped from LinkedIn successfully. Anniversaries sorted by date (latest first).'
            : 'No anniversaries found. There may be no anniversaries to display at this time.';
        } catch (scraperError: any) {
          console.error('[Catchup] Both API and scraper failed:', scraperError.message);
          throw new Error(
            `Failed to fetch catchup data. API error: ${apiError.message}. ` +
            `Scraper error: ${scraperError.message}. ` +
            `To use the scraper, ensure LinkedIn cookies are set up via POST /api/v1/unipile/linkedin/sales/setup`
          );
        }
      }

      return res.json({
        success: true,
        total: anniversaries.length,
        data: anniversaries,
        source,
        message,
      });
    } catch (err: any) {
      console.error('❌ Catchup fetch error:', err);
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  /* ================= GET ANNIVERSARIES ================= */
  async getAnniversaries(req: AuthRequest, res: Response) {
    try {
      this.setNoCache(res);
      const user = req.user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { sector, upcoming, limit, offset, accountId, includePast } = req.query;

      const where: any = {
        tenantId: user.tenantId,
      };

      // Optional: filter by LinkedIn account (useful when multiple accounts are connected)
      if (accountId) {
        const accountIdStr = String(accountId);
        const isUUID =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            accountIdStr,
          );

        const linkedInAccount = await withRetry(() =>
          prisma.linkedInAccount.findFirst({
            where: {
              tenantId: user.tenantId,
              OR: isUUID ? [{ id: accountIdStr }] : [{ unipileId: accountIdStr }, { id: accountIdStr }],
            },
            select: { id: true },
          })
        );

        if (linkedInAccount?.id) {
          where.linkedInAccountId = linkedInAccount.id;
        }
      }

      // Filter by sector if provided
      if (sector && sector !== 'all') {
        where.sector = sector;
      }

      // Date filtering:
      // - includePast=true: return all stored anniversaries (no date filter)
      // - upcoming=true: next 30 days
      // - default: today and future
      if (includePast === 'true') {
        // no filter
      } else if (upcoming === 'true') {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const nextMonth = new Date();
        nextMonth.setDate(today.getDate() + 30);
        nextMonth.setHours(23, 59, 59, 999);

        where.anniversaryDate = {
          gte: today,
          lte: nextMonth,
        };
      } else {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        where.anniversaryDate = {
          gte: today,
        };
      }

      // Sort by anniversary date descending (latest first), then by createdAt descending for same dates
      const anniversaries = await withRetry(() => 
        prisma.catchupAnniversary.findMany({
          where,
          orderBy: [
            { anniversaryDate: 'desc' },
            { createdAt: 'desc' },
          ],
          take: limit ? parseInt(limit as string) : 1000, // Increased limit to show more anniversaries
          skip: offset ? parseInt(offset as string) : 0,
        })
      );

      // Get unique sectors for filtering
      const sectorsWhere: any = { tenantId: user.tenantId };
      if (where.linkedInAccountId) {
        sectorsWhere.linkedInAccountId = where.linkedInAccountId;
      }
      const sectors = await withRetry(() =>
        prisma.catchupAnniversary.findMany({
          where: sectorsWhere,
          select: { sector: true },
          distinct: ['sector'],
        })
      );

      const message =
        includePast === 'true'
          ? 'Anniversaries sorted by date (latest first). Showing all stored anniversaries (including past).'
          : upcoming === 'true'
            ? 'Anniversaries sorted by date (latest first). Showing upcoming anniversaries (next 30 days).'
            : 'Anniversaries sorted by date (latest first). Showing today\'s anniversaries and future ones.';

      return res.json({
        success: true,
        total: anniversaries.length,
        sectors: sectors.map((s) => s.sector).filter(Boolean),
        data: anniversaries,
        message,
      });
    } catch (err: any) {
      console.error('❌ Get anniversaries error:', err);
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  /* ================= GET PROSPECT ID FOR ANNIVERSARY ================= */
  async getProspectIdForAnniversary(req: AuthRequest, res: Response) {
    try {
      const user = req.user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { anniversaryId, accountId, message } = req.body;

      if (!anniversaryId || !accountId) {
        return res.status(400).json({
          success: false,
          message: 'anniversaryId and accountId are required',
        });
      }

      // Get the anniversary
      const anniversary = await withRetry(() =>
        prisma.catchupAnniversary.findFirst({
          where: {
            id: anniversaryId,
            tenantId: user.tenantId,
          },
        })
      );

      if (!anniversary) {
        return res.status(404).json({
          success: false,
          message: 'Anniversary not found',
        });
      }

      // Get LinkedIn profile ID from anniversary
      let linkedInProfileId = anniversary.linkedInId || anniversary.linkedInUrl?.split('/in/')[1]?.split('/')[0];
      const linkedInUrl = anniversary.linkedInUrl || (linkedInProfileId ? `https://linkedin.com/in/${linkedInProfileId}` : null);
      
      if (!linkedInProfileId) {
        return res.status(400).json({
          success: false,
          message: 'LinkedIn profile ID not found for this anniversary',
        });
      }

      // Resolve account ID
      let resolvedAccountId = accountId;
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId);

      if (!isUUID) {
        const linkedInAccount = await withRetry(() =>
          prisma.linkedInAccount.findFirst({
            where: {
              OR: [{ unipileId: accountId }, { id: accountId }],
              tenantId: user.tenantId,
            },
          })
        );

        if (linkedInAccount) {
          resolvedAccountId = linkedInAccount.id;
        }
      }

      // Find or create prospect
      let prospect = await withRetry(() =>
        prisma.prospect.findFirst({
          where: {
            tenantId: user.tenantId,
            OR: [
              { linkedInId: linkedInProfileId },
              { linkedInUrl: linkedInUrl || undefined },
              { attendeeId: linkedInProfileId },
              { attendeeProviderId: linkedInProfileId },
            ],
          },
        })
      );

      // Get active LinkedIn account for Unipile API calls
      const linkedInAccount = await withRetry(() =>
        prisma.linkedInAccount.findFirst({
          where: {
            id: resolvedAccountId,
            tenantId: user.tenantId,
            isActive: true,
          },
        })
      );

      if (!linkedInAccount || !linkedInAccount.unipileId) {
        return res.status(400).json({
          success: false,
          message: 'No active LinkedIn account found',
        });
      }

      // If prospect doesn't exist or doesn't have attendeeId/attendeeProviderId, fetch from Unipile
      let needsProfileFetch = !prospect || (!prospect.attendeeId && !prospect.attendeeProviderId);
      let attendeeId: string | null = null;
      let attendeeProviderId: string | null = null;

      if (needsProfileFetch) {
        try {
          console.log(`[Get Prospect ID] Fetching profile from Unipile for ${linkedInProfileId}...`);
          
          // Try to get profile using the LinkedIn ID
          const profileData = await linkedinService.getUserProfile({
            providerId: linkedInProfileId,
            accountId: linkedInAccount.unipileId,
          });

          if (profileData.success && profileData.profile) {
            // Extract attendeeId and attendeeProviderId from various possible fields
            attendeeId = profileData.profile.attendee_id || profileData.profile.attendeeId || null;
            attendeeProviderId = profileData.profile.attendee_provider_id || profileData.profile.attendeeProviderId || null;
            
            // The provider_id field contains the fsd_profile ID (starts with ACo/ACw) which is what we need
            // Check both the nested structure and direct fields
            const providerId = profileData.profile.provider_id || 
                              profileData.profile.providerId ||
                              (profileData.profile as any)?.object?.provider_id ||
                              null;
            
            console.log(`[Get Prospect ID] Profile data keys:`, Object.keys(profileData.profile || {}));
            console.log(`[Get Prospect ID] Raw provider_id:`, providerId);
            
            if (providerId && providerId.startsWith('AC')) {
              // provider_id is the fsd_profile ID format (ACo... or ACw...)
              // This is what Unipile expects for messaging
              attendeeId = providerId;
              attendeeProviderId = providerId;
              console.log(`[Get Prospect ID] ✅ Using provider_id as attendeeId: ${attendeeId}`);
            } else if (!attendeeId && !attendeeProviderId) {
              // Also check if profile.id is in the correct format (ACo/ACw)
              const profileId = profileData.profile.id;
              if (profileId && profileId.startsWith('AC')) {
                attendeeId = profileId;
                attendeeProviderId = profileId;
                console.log(`[Get Prospect ID] ✅ Using profile.id as attendeeId: ${attendeeId}`);
              }
            }

            console.log(`[Get Prospect ID] ✅ Final - attendeeId: ${attendeeId}, attendeeProviderId: ${attendeeProviderId}`);
          }
        } catch (profileError: any) {
          console.warn(`[Get Prospect ID] Failed to fetch profile:`, profileError.message);
          // Continue anyway - will use linkedInId as fallback
        }
      } else {
        // Use existing prospect's IDs
        attendeeId = prospect.attendeeId;
        attendeeProviderId = prospect.attendeeProviderId;
      }

      // If prospect doesn't exist, create one
      if (!prospect) {
        prospect = await withRetry(() =>
          prisma.prospect.create({
            data: {
              tenantId: user.tenantId,
              linkedInAccountId: linkedInAccount.id,
              linkedInId: linkedInProfileId,
              linkedInUrl: linkedInUrl,
              fullName: anniversary.fullName,
              firstName: anniversary.firstName,
              lastName: anniversary.lastName,
              headline: anniversary.headline || null,
              location: anniversary.location || null,
              company: anniversary.company || null,
              position: anniversary.position || null,
              avatarUrl: anniversary.avatarUrl || null,
              status: 'CONNECTED',
              attendeeId: attendeeId || null,
              attendeeProviderId: attendeeProviderId || null,
              reviewRequired: true,
              adjustedMessage1: message || `Happy ${anniversary.anniversaryType === 'BIRTHDAY' ? 'Birthday' : 'Anniversary'}! 🎉`,
              sentFirstMessage: false,
              firstMessageSentAt: null,
            },
          })
        );
      } else {
        // Update prospect to meet soul-scan approve requirements and add attendeeId if we fetched it
        const updateData: any = {
          reviewRequired: true,
          adjustedMessage1: message || prospect.adjustedMessage1 || `Happy ${anniversary.anniversaryType === 'BIRTHDAY' ? 'Birthday' : 'Anniversary'}! 🎉`,
          sentFirstMessage: false, // Reset to allow sending
          firstMessageSentAt: null, // Reset to allow sending
        };

        // Update attendeeId/attendeeProviderId if we fetched them
        // Always update if we have a new value (even if prospect already has one, use the fetched one)
        if (attendeeId) {
          updateData.attendeeId = attendeeId;
        }
        if (attendeeProviderId) {
          updateData.attendeeProviderId = attendeeProviderId;
        }

        prospect = await withRetry(() =>
          prisma.prospect.update({
            where: { id: prospect.id },
            data: updateData,
          })
        );
      }

      // Verify prospect meets soul-scan approve requirements
      if (!prospect.reviewRequired || !prospect.adjustedMessage1) {
        return res.status(400).json({
          success: false,
          message: 'Prospect does not meet requirements. Please try again.',
        });
      }

      // Verify we have a valid attendeeId or attendeeProviderId (not just numeric linkedInId)
      const finalAttendeeId = prospect.attendeeId || prospect.attendeeProviderId || prospect.linkedInId;
      const isNumericId = /^\d+$/.test(finalAttendeeId || '');
      
      if (!finalAttendeeId || (isNumericId && !prospect.attendeeId && !prospect.attendeeProviderId)) {
        return res.status(400).json({
          success: false,
          message: 'Cannot send message: Invalid LinkedIn profile ID format. The system needs attendeeId or attendeeProviderId to send messages.',
          error: 'The profile ID appears to be a numeric LinkedIn ID, which is not supported for sending messages via Unipile API.',
          help: 'Please ensure the prospect has been synced with Unipile to get the correct attendeeId format. You may need to search for this profile using the LinkedIn search feature first.',
        });
      }

      return res.json({
        success: true,
        prospectId: prospect.id,
        message: 'Prospect ready for soul-scan approve',
        hasAttendeeId: !!prospect.attendeeId,
        hasAttendeeProviderId: !!prospect.attendeeProviderId,
      });
    } catch (err: any) {
      console.error('❌ Error getting prospect ID:', err);
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  /* ================= UPDATE ANNIVERSARY STATUS ================= */
  async updateAnniversaryStatus(req: AuthRequest, res: Response) {
    try {
      const user = req.user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { anniversaryId, wishStatus, wishMessage } = req.body;

      if (!anniversaryId || !wishStatus) {
        return res.status(400).json({
          success: false,
          message: 'anniversaryId and wishStatus are required',
        });
      }

      const updated = await withRetry(() =>
        prisma.catchupAnniversary.update({
          where: {
            id: anniversaryId,
            tenantId: user.tenantId,
          },
          data: {
            wishStatus,
            wishMessage: wishMessage || undefined,
            wishedAt: wishStatus === 'SENT' ? new Date() : undefined,
          },
        })
      );

      return res.json({
        success: true,
        data: updated,
      });
    } catch (err: any) {
      console.error('❌ Error updating anniversary status:', err);
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  /* ================= WISH ANNIVERSARY ================= */
  async wishAnniversary(req: AuthRequest, res: Response) {
    try {
      const user = req.user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { anniversaryId, message, accountId } = req.body;

      if (!anniversaryId || !message || !accountId) {
        return res.status(400).json({
          success: false,
          message: 'anniversaryId, message, and accountId are required',
        });
      }

      // Get the anniversary
      const anniversary = await withRetry(() =>
        prisma.catchupAnniversary.findFirst({
          where: {
            id: anniversaryId,
            tenantId: user.tenantId,
          },
        })
      );

      if (!anniversary) {
        return res.status(404).json({
          success: false,
          message: 'Anniversary not found',
        });
      }

      // Get LinkedIn profile ID from anniversary
      let linkedInProfileId = anniversary.linkedInId || anniversary.linkedInUrl?.split('/in/')[1]?.split('/')[0];
      const linkedInUrl = anniversary.linkedInUrl || (linkedInProfileId ? `https://linkedin.com/in/${linkedInProfileId}` : null);
      
      if (!linkedInProfileId) {
        return res.status(400).json({
          success: false,
          message: 'LinkedIn profile ID not found for this anniversary',
        });
      }

      // Resolve account ID to get linkedInAccountId
      let resolvedAccountId = accountId;
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId);

      if (!isUUID) {
        const linkedInAccount = await withRetry(() =>
          prisma.linkedInAccount.findFirst({
            where: {
              OR: [{ unipileId: accountId }, { id: accountId }],
              tenantId: user.tenantId,
            },
          })
        );

        if (linkedInAccount) {
          resolvedAccountId = linkedInAccount.id;
        }
      }

      // Find or create prospect for soul-scan approve API
      // The soul-scan approve API requires: reviewRequired=true, adjustedMessage1, sentFirstMessage=false
      let prospect = await withRetry(() =>
        prisma.prospect.findFirst({
          where: {
            tenantId: user.tenantId,
            OR: [
              { linkedInId: linkedInProfileId },
              { linkedInUrl: linkedInUrl || undefined },
              { attendeeId: linkedInProfileId },
              { attendeeProviderId: linkedInProfileId },
            ],
          },
          include: {
            linkedInAccount: true,
          },
        })
      );

      // If prospect doesn't exist, create one with required fields
      if (!prospect) {
        console.log(`[Wish Anniversary] Creating new prospect for ${anniversary.fullName}...`);
        
        // Get active LinkedIn account
        const linkedInAccount = await withRetry(() =>
          prisma.linkedInAccount.findFirst({
            where: {
              id: resolvedAccountId,
              tenantId: user.tenantId,
              isActive: true,
            },
          })
        );

        if (!linkedInAccount) {
          return res.status(400).json({
            success: false,
            message: 'No active LinkedIn account found',
          });
        }

        // Create prospect with required fields for soul-scan approve
        prospect = await withRetry(() =>
          prisma.prospect.create({
            data: {
              tenantId: user.tenantId,
              linkedInAccountId: linkedInAccount.id,
              linkedInId: linkedInProfileId,
              linkedInUrl: linkedInUrl,
              fullName: anniversary.fullName,
              firstName: anniversary.firstName,
              lastName: anniversary.lastName,
              headline: anniversary.headline || null,
              location: anniversary.location || null,
              company: anniversary.company || null,
              position: anniversary.position || null,
              avatarUrl: anniversary.avatarUrl || null,
              status: 'CONNECTED', // Assume connected if we're sending wishes
              reviewRequired: true, // Required for soul-scan approve
              adjustedMessage1: message, // Set the wish message
              sentFirstMessage: false, // Required for soul-scan approve
              firstMessageSentAt: null, // Required for soul-scan approve
            },
            include: {
              linkedInAccount: true,
            },
          })
        );
      } else {
        // Prospect exists - update it to meet soul-scan approve requirements
        console.log(`[Wish Anniversary] Updating prospect ${prospect.id} for soul-scan approve...`);
        
        prospect = await withRetry(() =>
          prisma.prospect.update({
            where: { id: prospect.id },
            data: {
              // Update fields if needed
              reviewRequired: true, // Required for soul-scan approve
              adjustedMessage1: message, // Set the wish message
              sentFirstMessage: false, // Reset if already sent (for retry)
              firstMessageSentAt: null, // Reset if already sent
              // Update anniversary-related fields
              fullName: prospect.fullName || anniversary.fullName,
              firstName: prospect.firstName || anniversary.firstName,
              lastName: prospect.lastName || anniversary.lastName,
              headline: prospect.headline || anniversary.headline || null,
              linkedInId: prospect.linkedInId || linkedInProfileId,
              linkedInUrl: prospect.linkedInUrl || linkedInUrl,
            },
            include: {
              linkedInAccount: true,
            },
          })
        );
      }

      // Verify prospect has required fields for soul-scan approve
      if (!prospect.reviewRequired || !prospect.adjustedMessage1 || prospect.sentFirstMessage) {
        return res.status(400).json({
          success: false,
          message: 'Prospect does not meet requirements for sending message',
          error: 'Prospect must have reviewRequired=true, adjustedMessage1 set, and sentFirstMessage=false',
        });
      }

      if (!prospect.linkedInAccount?.unipileId) {
        return res.status(400).json({
          success: false,
          message: 'No active LinkedIn account found for prospect',
        });
      }

      // Use the same ID selection logic as soul-scan approve API
      const attendeeId = prospect.attendeeId || prospect.attendeeProviderId || prospect.linkedInId;
      
      if (!attendeeId) {
        return res.status(400).json({
          success: false,
          message: 'No attendee ID found - cannot send message',
        });
      }

      console.log(`[Wish Anniversary] 📤 Sending wish message via soul-scan approve logic to ${prospect.fullName} using attendeeId: ${attendeeId}`);

      // Send message using the same method as soul-scan approve API (linkedinService.sendMessageToConnectedUser)
      try {
        await linkedinService.sendMessageToConnectedUser({
          tenantId: user.tenantId,
          linkedinProfileId: attendeeId,
          message: message,
        });

        // Update prospect status (same as soul-scan approve)
        await withRetry(() =>
          prisma.prospect.updateMany({
            where: { 
              id: prospect.id,
              sentFirstMessage: false, // Only update if not already sent
              firstMessageSentAt: null,
            },
            data: {
              status: 'MESSAGE_1_SENT' as any,
              sentFirstMessage: true,
              firstMessageSentAt: new Date(),
              lastMessageAt: new Date(),
              reviewRequired: false, // Clear review flag
              messagesSentCount: { increment: 1 },
              totalMessageCount: { increment: 1 },
            },
          })
        );

        // Update anniversary with wish status
        const updated = await withRetry(() =>
          prisma.catchupAnniversary.update({
            where: { id: anniversaryId },
            data: {
              wishedAt: new Date(),
              wishMessage: message,
              wishStatus: 'SENT',
            },
          })
        );

        return res.json({
          success: true,
          message: 'Wish sent successfully',
          data: {
            ...updated,
            prospectId: prospect.id, // Return prospect ID for reference
          },
        });
      } catch (sendError: any) {
        console.error('❌ Error sending wish message:', sendError);
        
        // Extract error message (same error handling as soul-scan approve)
        let errorMessage = sendError.message || 'Failed to send wish message';
        let helpText = 'Make sure you are connected with this person on LinkedIn.';
        
        // Check for "not connected" errors (same as soul-scan approve)
        const errorMessageStr = errorMessage.toLowerCase();
        const isNotConnected = errorMessageStr.includes('not to be first degree') || 
                               errorMessageStr.includes('no_connection_with_recipient') ||
                               errorMessageStr.includes('not connected');
        
        if (isNotConnected) {
          errorMessage = 'Cannot send message: You are not connected with this person on LinkedIn. Please connect first before sending anniversary wishes.';
          helpText = 'You need to be connected (1st degree) with this person on LinkedIn to send messages.';
        }
        
        // Check for specific errors from Unipile API
        if (sendError.response?.data) {
          const errorData = sendError.response.data;
          if (errorData.detail) {
            errorMessage = `Failed to send message: ${errorData.detail}`;
          } else if (errorData.message) {
            errorMessage = `Failed to send message: ${errorData.message}`;
          }
        }
        
        // Update status to failed
        await withRetry(() =>
          prisma.catchupAnniversary.update({
            where: { id: anniversaryId },
            data: {
              wishStatus: 'FAILED',
              wishMessage: message,
            },
          })
        );

        return res.status(500).json({
          success: false,
          message: errorMessage,
          help: helpText,
        });
      }
    } catch (err: any) {
      console.error('❌ Wish anniversary error:', err);
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  /* ================= GENERATE CATCHUP WISH ================= */
  async generateCatchupWish(req: AuthRequest, res: Response) {
    try {
      const user = req.user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { prospectId, anniversaryId } = req.body;

      if (!prospectId || !anniversaryId) {
        return res.status(400).json({
          success: false,
          message: 'prospectId and anniversaryId are required',
        });
      }

      // Get prospect
      const prospect = await withRetry(() =>
        prisma.prospect.findFirst({
          where: {
            id: prospectId,
            tenantId: user.tenantId,
          },
        })
      );

      if (!prospect) {
        return res.status(404).json({
          success: false,
          message: 'Prospect not found',
        });
      }

      // Get anniversary
      const anniversary = await withRetry(() =>
        prisma.catchupAnniversary.findFirst({
          where: {
            id: anniversaryId,
            tenantId: user.tenantId,
          },
        })
      );

      if (!anniversary) {
        return res.status(404).json({
          success: false,
          message: 'Anniversary not found',
        });
      }

      // Import AI functions
      const { profileAnalysisPrompt } = await import('../ai/prompts/profile-analysis.js');
      const { aiConfig, openai } = await import('../../config/openai.js');

      if (!openai || !aiConfig.enabled) {
        return res.status(500).json({
          success: false,
          message: 'AI service not available',
        });
      }

      // Step 1: Analyze profile
      const profileData = {
        firstName: prospect.firstName,
        lastName: prospect.lastName,
        fullName: prospect.fullName,
        headline: prospect.headline ?? undefined,
        location: prospect.location ?? undefined,
        company: prospect.company ?? undefined,
        position: prospect.position ?? undefined,
        summary: prospect.summary ?? undefined,
        profileSummary: prospect.profileSummary ?? undefined,
        jobDescription: prospect.jobDescription ?? undefined,
      };

      const analysisPrompt = profileAnalysisPrompt(profileData);
      
      const analysisResponse = await openai.chat.completions.create({
        model: aiConfig.model,
        messages: [
          {
            role: 'system',
            content: 'You are an expert at analyzing LinkedIn profiles to understand a person\'s essence, communication style, and what makes them unique.',
          },
          {
            role: 'user',
            content: analysisPrompt,
          },
        ],
        temperature: 0.7,
        max_tokens: 800,
      });

      const analysisContent = analysisResponse.choices[0]?.message?.content?.trim() || '';

      // Step 2: Generate catchup wish message
      const catchupPrompt = `Generate a warm, personalized catchup/anniversary wish message for a LinkedIn connection.

This is a ${anniversary.anniversaryType || 'anniversary'} message${anniversary.years ? ` celebrating ${anniversary.years} years` : ''}.

The message should:
1. Be warm, genuine, and celebratory
2. Reference the specific anniversary type (${anniversary.anniversaryType || 'anniversary'})
3. Be personalized based on the profile analysis
4. Keep it concise (80-150 words)
5. Feel authentic and human, not generic
6. Start with their first name followed by a comma

Profile Analysis:
${analysisContent}

Prospect Information:
- Name: ${prospect.fullName}
- Headline: ${prospect.headline || 'Not provided'}
- Company: ${prospect.company || 'Not provided'}
- Position: ${prospect.position || 'Not provided'}

Generate the catchup wish message:`;

      const wishResponse = await openai.chat.completions.create({
        model: aiConfig.model,
        messages: [
          {
            role: 'system',
            content: 'You are a warm, genuine messaging artist who creates personalized anniversary and catchup wishes that make people feel truly seen and celebrated.',
          },
          {
            role: 'user',
            content: catchupPrompt,
          },
        ],
        temperature: 0.8,
        max_tokens: 300,
      });

      const generatedWish = wishResponse.choices[0]?.message?.content?.trim() || '';

      // Update prospect with the generated wish
      await withRetry(() =>
        prisma.prospect.update({
          where: { id: prospect.id },
          data: {
            adjustedMessage1: generatedWish,
            profileSummary: analysisContent,
          },
        })
      );

      return res.json({
        success: true,
        data: {
          analysis: analysisContent,
          wish: generatedWish,
        },
      });
    } catch (err: any) {
      console.error('❌ Error generating catchup wish:', err);
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  /* ================= GET STATS ================= */
  async getStats(req: AuthRequest, res: Response) {
    try {
      this.setNoCache(res);
      const user = req.user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { accountId } = req.query;

      const baseWhere: any = { tenantId: user.tenantId };

      if (accountId) {
        const accountIdStr = String(accountId);
        const isUUID =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            accountIdStr,
          );

        const linkedInAccount = await withRetry(() =>
          prisma.linkedInAccount.findFirst({
            where: {
              tenantId: user.tenantId,
              OR: isUUID ? [{ id: accountIdStr }] : [{ unipileId: accountIdStr }, { id: accountIdStr }],
            },
            select: { id: true },
          })
        );

        if (linkedInAccount?.id) {
          baseWhere.linkedInAccountId = linkedInAccount.id;
        }
      }

      const today = new Date();
      const nextMonth = new Date();
      nextMonth.setDate(today.getDate() + 30);

      const [total, upcoming, wished, bySector] = await Promise.all([
        withRetry(() => prisma.catchupAnniversary.count({
          where: baseWhere,
        })),
        withRetry(() => prisma.catchupAnniversary.count({
          where: {
            ...baseWhere,
            anniversaryDate: {
              gte: today,
              lte: nextMonth,
            },
          },
        })),
        withRetry(() => prisma.catchupAnniversary.count({
          where: {
            ...baseWhere,
            wishStatus: 'SENT',
          },
        })),
        withRetry(() => prisma.catchupAnniversary.groupBy({
          by: ['sector'],
          where: baseWhere,
          _count: true,
        })),
      ]);

      return res.json({
        success: true,
        data: {
          total,
          upcoming,
          wished,
          bySector: bySector.map((s) => ({
            sector: s.sector || 'Unknown',
            count: s._count,
          })),
        },
      });
    } catch (err: any) {
      console.error('❌ Get stats error:', err);
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }
}

export const catchupController = new CatchupController();
