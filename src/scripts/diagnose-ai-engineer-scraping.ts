/**
 * Diagnostic Script: Check why AI engineer automation is not scraping prospects
 * 
 * This script checks:
 * 1. If SearchAutomation exists for "AI engineer"
 * 2. If it's enabled
 * 3. If there's an active LinkedIn account
 * 4. Scraping cursor status
 * 5. Daily limits
 * 6. Last run time
 */

import { prisma } from '../db/prisma/client.js';

async function diagnoseAIEngineerScraping() {
  console.log('🔍 Diagnosing AI Engineer Automation Scraping...\n');

  try {
    // 1. Find SearchAutomation with "AI engineer" keywords
    const automations = await prisma.searchAutomation.findMany({
      where: {
        keywords: {
          contains: 'AI engineer',
          mode: 'insensitive',
        },
      },
      include: {
        scrapingCursor: true,
        linkedInAccount: {
          select: {
            id: true,
            profileName: true,
            isActive: true,
            status: true,
            accountType: true,
            unipileId: true,
          },
        },
        tenant: {
          select: {
            id: true,
            name: true,
          },
        },
        _count: {
          select: { prospects: true },
        },
      },
    });

    if (automations.length === 0) {
      console.log('❌ No SearchAutomation found with keywords containing "AI engineer"');
      console.log('\n💡 Possible reasons:');
      console.log('   - Automation was never created');
      console.log('   - Keywords are different (e.g., "AI Engineer", "ai-engineer", etc.)');
      
      // Check for all automations to see what exists
      console.log('\n🔍 Checking all SearchAutomations in database...\n');
      const allAutomations = await prisma.searchAutomation.findMany({
        select: {
          id: true,
          name: true,
          keywords: true,
          enabled: true,
          tenantId: true,
        },
        take: 20,
        orderBy: { updatedAt: 'desc' },
      });

      if (allAutomations.length === 0) {
        console.log('❌ No SearchAutomations found in database at all!');
        console.log('\n🔧 Solution: Create a SearchAutomation first');
      } else {
        console.log(`📋 Found ${allAutomations.length} SearchAutomation(s) in database:\n`);
        allAutomations.forEach((auto, idx) => {
          console.log(`   ${idx + 1}. "${auto.name}"`);
          console.log(`      Keywords: ${auto.keywords || 'None'}`);
          console.log(`      Enabled: ${auto.enabled ? '✅' : '❌'}`);
          console.log(`      ID: ${auto.id}\n`);
        });
        console.log('💡 Check if any of these match your "AI engineer" automation');
        console.log('   If keywords are different, update the automation or create a new one');
      }
      
      console.log('\n🔧 Solution: Create a new SearchAutomation with "AI engineer" keywords');
      return;
    }

    console.log(`✅ Found ${automations.length} SearchAutomation(s) with "AI engineer" keywords:\n`);

    for (const automation of automations) {
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      console.log(`📋 Automation: ${automation.name} (ID: ${automation.id})`);
      console.log(`   Keywords: ${automation.keywords || 'N/A'}`);
      console.log(`   Location: ${automation.location || 'N/A'}`);
      console.log(`   Industry: ${automation.industry || 'N/A'}`);
      console.log(`   Tenant: ${automation.tenant.name} (${automation.tenant.id})`);
      console.log(`   Total Prospects: ${automation._count.prospects}`);
      console.log(`   Last Run: ${automation.lastRunAt ? automation.lastRunAt.toISOString() : 'Never'}`);
      console.log(`   Total Runs: ${automation.totalRuns}`);
      console.log(`   Total Prospects Found: ${automation.totalProspectsFound}`);

      // Check if enabled
      console.log(`\n   ⚙️  Status: ${automation.enabled ? '✅ ENABLED' : '❌ DISABLED'}`);
      if (!automation.enabled) {
        console.log('   ⚠️  ISSUE: Automation is disabled! Enable it to start scraping.');
      }

      // Check LinkedIn Account
      console.log(`\n   🔗 LinkedIn Account:`);
      if (!automation.linkedInAccount) {
        console.log('   ❌ No LinkedIn account assigned');
        console.log('   ⚠️  ISSUE: Automation needs a LinkedIn account to scrape');
      } else {
        const account = automation.linkedInAccount;
        console.log(`   - Profile Name: ${account.profileName || 'N/A'}`);
        console.log(`   - Active: ${account.isActive ? '✅' : '❌'}`);
        console.log(`   - Status: ${account.status}`);
        console.log(`   - Type: ${account.accountType}`);
        console.log(`   - Unipile ID: ${account.unipileId || '❌ Missing'}`);

        if (!account.isActive) {
          console.log('   ⚠️  ISSUE: LinkedIn account is not active');
        }
        if (account.status !== 'OK') {
          console.log(`   ⚠️  ISSUE: LinkedIn account status is "${account.status}" (should be "OK")`);
        }
        if (account.accountType !== 'SALES_NAVIGATOR') {
          console.log(`   ⚠️  ISSUE: Account type is "${account.accountType}" (should be "SALES_NAVIGATOR")`);
        }
        if (!account.unipileId) {
          console.log('   ⚠️  ISSUE: LinkedIn account has no Unipile ID');
        }
      }

      // Check Scraping Cursor
      console.log(`\n   📊 Scraping Cursor:`);
      if (!automation.scrapingCursor) {
        console.log('   ⚠️  No scraping cursor found (will be created on first run)');
      } else {
        const cursor = automation.scrapingCursor;
        console.log(`   - Current Page: ${cursor.currentPage}`);
        console.log(`   - Total Items Found: ${cursor.totalItemsFound}`);
        console.log(`   - Items Per Page: ${cursor.itemsPerPage}`);
        console.log(`   - Daily Limit: ${cursor.dailyLimit}`);
        console.log(`   - Scraped Today: ${cursor.scrapedToday}`);
        console.log(`   - Last Reset Date: ${cursor.lastResetDate.toISOString()}`);
        console.log(`   - Last Scraped: ${cursor.lastScrapedAt ? cursor.lastScrapedAt.toISOString() : 'Never'}`);
        console.log(`   - Is Complete: ${cursor.isComplete ? '✅ YES' : '❌ NO'}`);
        console.log(`   - Has Cursor: ${cursor.cursor ? '✅ YES' : '❌ NO'}`);
        if (cursor.errorMessage) {
          console.log(`   - Error: ${cursor.errorMessage}`);
        }

        // Check stop conditions
        if (cursor.isComplete) {
          console.log('\n   ⚠️  ISSUE: Cursor is marked as complete (no more prospects to scrape)');
          console.log('   💡 Solution: Reset cursor or create new automation');
        }

        // Check daily limit
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const lastReset = new Date(cursor.lastResetDate);
        lastReset.setHours(0, 0, 0, 0);

        if (today > lastReset) {
          console.log('\n   ℹ️  Daily counter should reset (new day detected)');
        } else if (cursor.scrapedToday >= cursor.dailyLimit) {
          console.log(`\n   ⚠️  ISSUE: Daily limit reached (${cursor.scrapedToday}/${cursor.dailyLimit})`);
          console.log('   💡 Solution: Wait for next day or increase daily limit');
        }
      }

      // Check if automation has valid filters
      console.log(`\n   🔍 Search Filters:`);
      const hasKeywords = automation.keywords && automation.keywords.trim().length > 0;
      const hasValidLocation = automation.location && (
        automation.location.startsWith('urn:li:geo:') || 
        automation.location.startsWith('urn:li:fsd_geo:')
      );
      const hasValidIndustry = automation.industry && (
        automation.industry.startsWith('urn:li:fsd_industry:') || 
        automation.industry.startsWith('urn:li:industry:')
      );

      console.log(`   - Keywords: ${hasKeywords ? '✅' : '❌'} ${automation.keywords || 'None'}`);
      console.log(`   - Location: ${hasValidLocation ? '✅' : '❌'} ${automation.location || 'None'}`);
      console.log(`   - Industry: ${hasValidIndustry ? '✅' : '❌'} ${automation.industry || 'None'}`);

      if (!hasKeywords && !hasValidLocation && !hasValidIndustry) {
        console.log('\n   ⚠️  ISSUE: No valid search filters! Need at least one of:');
        console.log('      - Keywords (non-empty string)');
        console.log('      - Location (URN format: urn:li:geo:... or urn:li:fsd_geo:...)');
        console.log('      - Industry (URN format: urn:li:fsd_industry:... or urn:li:industry:...)');
      }

      // Check when cron last ran
      console.log(`\n   ⏰ Cron Schedule:`);
      console.log('   - Sales Navigator scraping cron runs every 4 hours (00:00, 04:00, 08:00, 12:00, 16:00, 20:00)');
      if (automation.lastRunAt) {
        const hoursSinceLastRun = (Date.now() - automation.lastRunAt.getTime()) / (1000 * 60 * 60);
        console.log(`   - Last run: ${hoursSinceLastRun.toFixed(1)} hours ago`);
        if (hoursSinceLastRun > 5) {
          console.log('   ⚠️  Last run was more than 5 hours ago - cron may not be running');
        }
      } else {
        console.log('   ⚠️  Automation has never run');
      }

      console.log('\n');
    }

    // Summary
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('\n📝 SUMMARY OF ISSUES:\n');

    const issues: string[] = [];
    for (const automation of automations) {
      if (!automation.enabled) {
        issues.push(`❌ "${automation.name}" is DISABLED`);
      }
      if (!automation.linkedInAccount) {
        issues.push(`❌ "${automation.name}" has NO LinkedIn account assigned`);
      } else {
        const account = automation.linkedInAccount;
        if (!account.isActive) {
          issues.push(`❌ "${automation.name}" LinkedIn account is NOT ACTIVE`);
        }
        if (account.status !== 'OK') {
          issues.push(`❌ "${automation.name}" LinkedIn account status is "${account.status}"`);
        }
        if (account.accountType !== 'SALES_NAVIGATOR') {
          issues.push(`❌ "${automation.name}" account type is "${account.accountType}" (needs SALES_NAVIGATOR)`);
        }
        if (!account.unipileId) {
          issues.push(`❌ "${automation.name}" LinkedIn account has NO Unipile ID`);
        }
      }
      if (automation.scrapingCursor?.isComplete) {
        issues.push(`❌ "${automation.name}" cursor is COMPLETE (no more prospects)`);
      }
      if (automation.scrapingCursor && automation.scrapingCursor.scrapedToday >= automation.scrapingCursor.dailyLimit) {
        issues.push(`❌ "${automation.name}" DAILY LIMIT reached (${automation.scrapingCursor.scrapedToday}/${automation.scrapingCursor.dailyLimit})`);
      }
      const hasKeywords = automation.keywords && automation.keywords.trim().length > 0;
      const hasValidLocation = automation.location && (
        automation.location.startsWith('urn:li:geo:') || 
        automation.location.startsWith('urn:li:fsd_geo:')
      );
      const hasValidIndustry = automation.industry && (
        automation.industry.startsWith('urn:li:fsd_industry:') || 
        automation.industry.startsWith('urn:li:industry:')
      );
      if (!hasKeywords && !hasValidLocation && !hasValidIndustry) {
        issues.push(`❌ "${automation.name}" has NO VALID search filters`);
      }
    }

    if (issues.length === 0) {
      console.log('✅ No issues found! Automation should be working.');
      console.log('\n💡 If still not scraping, check:');
      console.log('   - Cron job is running (check server logs)');
      console.log('   - Unipile API is accessible');
      console.log('   - LinkedIn Sales Navigator search returns results');
    } else {
      issues.forEach(issue => console.log(`   ${issue}`));
    }

    console.log('\n');

  } catch (error: any) {
    console.error('❌ Error during diagnosis:', error.message);
    console.error(error.stack);
  } finally {
    await prisma.$disconnect();
  }
}

// Run if executed directly
diagnoseAIEngineerScraping().catch(console.error);

export { diagnoseAIEngineerScraping };

