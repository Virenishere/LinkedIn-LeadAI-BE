import { Job } from 'bullmq';
import { prisma } from '../../db/prisma/client.js';
import { scraperService } from './scrapper.service.js';

export async function salesNavScraperWorker(job: Job) {
  console.log('[Scraper Worker] Processing job', job.id);

  const { tenantId, linkedInAccountId, searchUrl, filters, limit } = job.data;

  const account = await prisma.linkedInAccount.findUnique({
    where: { id: linkedInAccountId },
  });

  if (!account?.unipileId) {
    throw new Error('Unipile account not found');
  }

  // Use advanced scraper service with Unipile API + fallback
  const result = await scraperService.searchAndStoreProfiles(
    tenantId,
    linkedInAccountId,
    account.unipileId,
    filters || {}, // Use filters if provided
    limit || 25
  );

  console.log(`[Scraper Worker] ✅ Completed: ${result.created} new, ${result.duplicates} duplicates (${result.method})`);

  return {
    totalScraped: result.count,
    newProspects: result.created,
    duplicates: result.duplicates,
    method: result.method,
  };
}
