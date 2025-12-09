import { prisma } from '../../db/prisma/client.js';
import { unipile } from '../../config/unipile.js';
import { scraperQueue } from '../../queues/scraper.queue.js';
import type { ProspectStatus } from '../../types/prisma.js';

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
