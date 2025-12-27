import { Job } from 'bullmq';
import { unipile } from '../config/unipile.js';
import { prisma } from '../db/prisma/client.js';

export async function salesNavScraperWorker(job: Job) {
  console.log('[Scraper Worker] Processing job', job.id);

  const { tenantId, linkedInAccountId, searchUrl, limit } = job.data;

  const account = await prisma.linkedInAccount.findUnique({
    where: { id: linkedInAccountId },
  });

  if (!account?.unipileId) {
    throw new Error('Unipile account not found');
  }

  // 🔥 REAL WORK DONE HERE
  await unipile.openUrl({
    account_id: account.unipileId,
    url: searchUrl,
  });

  await new Promise((r) => setTimeout(r, 8000));

  const profiles = await unipile.extract({
    account_id: account.unipileId,
    selector: "a[href*='/in/']",
    limit,
  });

  for (const profileUrl of profiles) {
    await prisma.prospect.upsert({
      where: {
        tenantId_linkedInUrl: {
          tenantId,
          linkedInUrl: profileUrl,
        },
      },
      update: {},
      create: {
        tenantId,
        linkedInAccountId,
        linkedInUrl: profileUrl,
        firstName: 'Unknown',
        lastName: 'Unknown',
        status: 'SCRAPED',
      },
    });
  }

  console.log(`[Scraper Worker] Scraped ${profiles.length} profiles`);

  return { scraped: profiles.length };
}
