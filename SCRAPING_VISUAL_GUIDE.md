# LinkedIn Scraping - Visual Guide

## The Problem Visualized

```
┌─────────────────────────────────────────────────────────────────┐
│ Before Fix - Why Empty Response?                                │
└─────────────────────────────────────────────────────────────────┘

POST /linkedin/sales/scrape
    │
    ├─> Controller receives request ✓
    │
    ├─> Scraper Service starts
    │   │
    │   ├─> Try to find cookies WHERE linkedInAccountId = 'xxx'
    │   │
    │   ├─> ❌ DATABASE ERROR: Column "linkedInAccountId" doesn't exist
    │   │
    │   ├─> Query returns NULL (no error thrown)
    │   │
    │   ├─> Service throws: "No cookies found"
    │   │
    │   └─> Error caught and ignored somewhere...
    │
    └─> Returns: { success: true, total: 0, data: [] }
        ❌ NO ERROR MESSAGE
        ❌ NO LOGS
        ❌ USER CONFUSED
```

## The Fix Visualized

```
┌─────────────────────────────────────────────────────────────────┐
│ After Fix - Clear Flow                                          │
└─────────────────────────────────────────────────────────────────┘

POST /linkedin/sales/scrape
    │
    ├─> Controller receives request ✓
    │
    ├─> Validate account exists for tenant
    │   ├─> ✅ Found: Continue
    │   └─> ❌ Not found: Return 404 with clear error
    │
    ├─> Check if cookies exist
    │   ├─> Query: SELECT * FROM LinkedInCookies 
    │   │           WHERE linkedInAccountId = 'xxx' 
    │   │           AND isActive = true
    │   │
    │   ├─> ✅ Found: Continue to scraping
    │   │
    │   └─> ❌ Not found: Return 400 with message:
    │       "No active session found. Run setup first at 
    │        POST /api/v1/unipile/linkedin/sales/setup"
    │
    └─> Scraper Service starts
        │
        ├─> Load cookies from database ✅
        │   └─> Log: "✅ Found cookies, adding to browser"
        │
        ├─> Launch Playwright browser
        │   └─> Log: "🚀 Initializing browser"
        │
        ├─> Navigate to Sales Navigator
        │   └─> Log: "🌐 Navigating to: [URL]"
        │
        ├─> Intercept XHR/GraphQL responses
        │   └─> Log: "📡 Intercepted API call: [URL]"
        │
        ├─> Extract prospect data
        │   └─> Log: "👤 Collected prospect: John Doe"
        │
        └─> Return: { success: true, total: 15, data: [...] }
            ✅ CLEAR SUCCESS
            ✅ DETAILED LOGS
            ✅ USER HAPPY
```

## Setup Flow (Required First Time)

```
┌─────────────────────────────────────────────────────────────────┐
│ One-Time Setup Process                                          │
└─────────────────────────────────────────────────────────────────┘

POST /linkedin/sales/setup
Body: { "accountId": "abc-123" }
    │
    ├─> Playwright launches browser (headed mode)
    │
    ├─> Navigate to: https://www.linkedin.com/login
    │
    ├─> ⏸️  WAIT FOR USER TO MANUALLY LOG IN
    │   │
    │   ├─> You enter email/password
    │   ├─> You complete 2FA if needed
    │   └─> You wait for redirect to feed
    │
    ├─> Navigate to: https://www.linkedin.com/sales/search/people
    │
    ├─> Wait 15 seconds for page to fully load
    │
    ├─> Extract all cookies from browser
    │
    ├─> Save to database:
    │   INSERT INTO LinkedInCookies (
    │     linkedInAccountId,  ← Now includes this!
    │     cookies,
    │     isActive
    │   ) VALUES ('abc-123', {...}, true)
    │
    └─> Return: { success: true, message: "Session ready" }

Now you can scrape! ✅
```

## Complete User Journey

```
┌─────────────────────────────────────────────────────────────────┐
│ Step-by-Step User Journey                                       │
└─────────────────────────────────────────────────────────────────┘

1️⃣ GET /linkedin/accounts
   ↓
   Response: { accounts: [{ id: "abc-123", ... }] }
   
2️⃣ POST /linkedin/sales/setup
   Body: { accountId: "abc-123" }
   ↓
   Browser opens → You log in manually
   ↓
   Response: { success: true, message: "Session ready" }
   
3️⃣ GET /linkedin/sales/status
   ↓
   Response: { 
     configured: true,
     configuredAccounts: ["abc-123"]
   }
   
4️⃣ POST /linkedin/sales/scrape
   Body: { 
     accountId: "abc-123",
     keywords: "software engineer",
     limit: 25
   }
   ↓
   Response: {
     success: true,
     total: 15,
     data: [{ fullName: "John Doe", ... }, ...]
   }

✅ Data also saved to database in Prospect table
```

## Data Flow Diagram

```
┌─────────────────────────────────────────────────────────────────┐
│ Data Flow Through the System                                    │
└─────────────────────────────────────────────────────────────────┘

LinkedIn Sales Navigator
    │
    │ (XHR/GraphQL Responses)
    ↓
Playwright Browser
    │
    │ (Intercept & Parse)
    ↓
Scraper Service
    │
    │ collected = []
    │ 
    ├─> Extract from response.data.searchDashClustersByAll.elements
    │   OR
    ├─> Extract from response.data.searchDashResultsByAll.elements
    │
    │ {
    │   linkedInId: "john-doe",
    │   linkedInUrl: "https://linkedin.com/in/john-doe",
    │   fullName: "John Doe",
    │   firstName: "John",
    │   lastName: "Doe",
    │   headline: "Software Engineer at Google",
    │   location: "San Francisco Bay Area"
    │ }
    ↓
Deduplicate by linkedInId
    ↓
Limit to requested count
    ↓
Store in Database
    │
    ├─> Check if exists: 
    │   SELECT * FROM Prospect 
    │   WHERE tenantId = 'x' AND linkedInUrl = 'y'
    │
    ├─> If not exists:
    │   INSERT INTO Prospect (
    │     linkedInId, linkedInUrl, fullName, firstName,
    │     lastName, headline, location, status, source
    │   )
    │
    └─> Skip if duplicate
    ↓
Return to Client
```

## Database Schema Changes

```
┌─────────────────────────────────────────────────────────────────┐
│ LinkedInCookies Table                                           │
└─────────────────────────────────────────────────────────────────┘

BEFORE:
┌────────────┬──────────┬──────────┬───────────┬───────────┐
│ id         │ cookies  │ isActive │ createdAt │ updatedAt │
├────────────┼──────────┼──────────┼───────────┼───────────┤
│ uuid-1     │ {...}    │ true     │ timestamp │ timestamp │
└────────────┴──────────┴──────────┴───────────┴───────────┘
❌ No way to know which account these cookies belong to!

AFTER:
┌────────────┬───────────────────────┬──────────┬──────────┬───────────┬───────────┐
│ id         │ linkedInAccountId     │ cookies  │ isActive │ createdAt │ updatedAt │
├────────────┼───────────────────────┼──────────┼──────────┼───────────┼───────────┤
│ uuid-1     │ abc-123               │ {...}    │ true     │ timestamp │ timestamp │
│ uuid-2     │ def-456               │ {...}    │ true     │ timestamp │ timestamp │
└────────────┴───────────────────────┴──────────┴──────────┴───────────┴───────────┘
✅ Each account has its own cookies!
✅ Can query by linkedInAccountId!
```

## Error Handling Flow

```
┌─────────────────────────────────────────────────────────────────┐
│ Error Handling Decision Tree                                    │
└─────────────────────────────────────────────────────────────────┘

Request arrives
    │
    ├─> No JWT token?
    │   └─> 401 Unauthorized
    │
    ├─> Missing keywords or accountId?
    │   └─> 400 "keywords and accountId are required"
    │
    ├─> LinkedInAccount not found for tenant?
    │   └─> 404 "LinkedIn account not found or does not belong to your tenant"
    │
    ├─> No cookies for this account?
    │   └─> 400 "No active session found. Run setup first"
    │       + { setupRequired: true }
    │
    ├─> Scraping fails (browser error, network, etc)?
    │   └─> 500 + error.message + error.stack
    │
    └─> Success?
        └─> 200 { success: true, total: N, data: [...] }
```

## Console Output Examples

### Successful Scrape
```
📝 Scrape request: { tenantId: 'tenant-1', accountId: 'abc-123', keywords: 'engineer', limit: 25 }
🚀 Initializing browser for accountId: abc-123
✅ Found cookies, adding to browser context
🔍 Starting scrape with filters: { keywords: 'engineer', limit: 25, tenantId: 'tenant-1', accountId: 'abc-123' }
🌐 Navigating to: https://www.linkedin.com/sales/search/people?keywords=engineer
⏳ Waiting for XHR responses...
📡 Intercepted API call: https://www.linkedin.com/voyager/api/graphql?queryId=...
📦 Response data structure: [ 'data', 'included' ]
✅ Found 15 elements in response
👤 Collected prospect: John Doe
👤 Collected prospect: Jane Smith
👤 Collected prospect: Bob Johnson
... (more prospects)
📊 Total collected before dedup: 20
🎯 Unique prospects to store: 15
✅ Scraping completed: 15 prospects found
```

### Failed - No Cookies
```
📝 Scrape request: { tenantId: 'tenant-1', accountId: 'abc-123', keywords: 'engineer', limit: 25 }
❌ No cookies found for accountId: abc-123

Response:
{
  "success": false,
  "message": "No active session found for this account. Please run setup first at POST /api/v1/unipile/linkedin/sales/setup",
  "setupRequired": true
}
```

### Failed - Account Not Found
```
📝 Scrape request: { tenantId: 'tenant-1', accountId: 'wrong-id', keywords: 'engineer', limit: 25 }

Response:
{
  "success": false,
  "message": "LinkedIn account not found or does not belong to your tenant"
}
```

## API Endpoints Map

```
┌─────────────────────────────────────────────────────────────────┐
│ LinkedIn Scraping Endpoints                                     │
└─────────────────────────────────────────────────────────────────┘

GET /api/v1/unipile/linkedin/accounts
    ↓
    Get your LinkedIn account IDs
    Response: { accounts: [{ id, profileName, ... }] }

POST /api/v1/unipile/linkedin/sales/setup
    ↓
    One-time setup to save cookies
    Body: { accountId }
    Action: Opens browser for manual login

GET /api/v1/unipile/linkedin/sales/status
    ↓
    Check which accounts have active cookies
    Response: { configured: true, configuredAccounts: [...] }

POST /api/v1/unipile/linkedin/sales/scrape
    ↓
    Scrape prospects from Sales Navigator
    Body: { accountId, keywords, limit }
    Response: { success: true, total: N, data: [...] }
```

## Quick Comparison

```
┌─────────────────────────────────────────────────────────────────┐
│ Before vs After                                                 │
└─────────────────────────────────────────────────────────────────┘

BEFORE FIX:
├─ Empty response: { success: true, total: 0, data: [] }
├─ No error messages
├─ No logs
├─ No indication of what's wrong
└─ Users confused and frustrated

AFTER FIX:
├─ Clear error messages when setup needed
├─ Detailed console logs for debugging
├─ Validation at every step
├─ Helpful instructions in error responses
└─ Users know exactly what to do next
```

## Deployment Checklist

```
┌─────────────────────────────────────────────────────────────────┐
│ Steps to Deploy Fix                                             │
└─────────────────────────────────────────────────────────────────┘

☐ 1. Backup database
    └─> pg_dump $DATABASE_URL > backup.sql

☐ 2. Apply migration
    └─> psql $DATABASE_URL -f apply_migration.sql

☐ 3. Verify column exists
    └─> psql $DATABASE_URL -c "\d LinkedInCookies"
    
☐ 4. Regenerate Prisma client
    └─> npm run prisma:generate

☐ 5. Restart server
    └─> npm run dev

☐ 6. Test status endpoint
    └─> curl GET /linkedin/sales/status

☐ 7. Run setup for test account
    └─> curl POST /linkedin/sales/setup

☐ 8. Test scraping
    └─> curl POST /linkedin/sales/scrape

☐ 9. Verify data in database
    └─> SELECT * FROM "LinkedInCookies" LIMIT 5;
    └─> SELECT * FROM "Prospect" LIMIT 5;

☐ 10. Monitor logs
    └─> Check for emoji log messages (🚀, ✅, 📡, etc.)
```

---

## Summary

**Before**: Database schema didn't match code expectations → Silent failures → Empty responses

**After**: Schema fixed → Validation added → Helpful errors → Detailed logs → Working scraper

**Key Files**:
- ✅ `schema.prisma` - Added linkedInAccountId
- ✅ `linkedin-scraper.service.ts` - Added logging
- ✅ `linkedin-scraping.controller.ts` - Added validation
- ✅ `apply_migration.sql` - Database migration

**Required Action**: Apply the database migration!

---

**Visual Guide Created**: 2026-01-06
