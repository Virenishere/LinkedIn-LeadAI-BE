import { Worker, Job } from 'bullmq';
import { redisConnection } from '../config/redis.js';
import { scraperService } from '../modules/scrapper/scrapper.service.js';

/**
 * Scraper Worker
 * Processes Sales Navigator scraping jobs
 */

interface ScraperJob {
  tenantId: string;
  linkedInAccountId: string;
  unipileId: string;
  options: {
    searchUrl?: string;
    keywords?: string;
    location?: string;
    companySize?: string;
    industry?: string;
    limit?: number;
    campaignId?: string;
  };
}

const scraperWorker = new Worker<ScraperJob>(
  'scraper',
  async (job: Job<ScraperJob>) => {
    console.log(`[Scraper Worker] Processing job ${job.id}`);

    const { tenantId, linkedInAccountId, unipileId, options } = job.data;

    try {
      // Update progress
      await job.updateProgress(10);

      // Execute scraping
      const result = await scraperService.scrapeProfiles(
        tenantId,
        linkedInAccountId,
        unipileId,
        options,
      );

      await job.updateProgress(100);

      console.log(
        `[Scraper Worker] Job ${job.id} completed: ${result.totalScraped} profiles scraped`,
      );

      return result;
    } catch (error: any) {
      console.error(`[Scraper Worker] Job ${job.id} failed:`, error);
      throw error;
    }
  },
  {
    connection: redisConnection,
    concurrency: 2, // Process 2 scraping jobs at a time
    limiter: {
      max: 5, // Max 5 jobs
      duration: 60000, // Per 60 seconds
    },
  },
);

// Worker event handlers
scraperWorker.on('completed', (job) => {
  console.log(`[Scraper Worker] Job ${job.id} completed`);
});

scraperWorker.on('failed', (job, err) => {
  console.error(`[Scraper Worker] Job ${job?.id} failed:`, err.message);
});

scraperWorker.on('error', (err) => {
  console.error('[Scraper Worker] Worker error:', err);
});

console.log('✅ Scraper Worker started');

export default scraperWorker;
