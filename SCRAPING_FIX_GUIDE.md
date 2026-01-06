# LinkedIn Sales Navigator Scraping Fix Guide

## Issues Found & Fixed

### 1. **Database Schema Issue** ✅ FIXED
**Problem**: The `LinkedInCookies` table was missing the `linkedInAccountId` field, but the scraper service expected it.

**Location**: `src/db/prisma/schema.prisma` (lines 71-80)

**Fix Applied**:
```prisma
model LinkedInCookies {
  id                 String   @id @default(uuid())
  linkedInAccountId  String   // ← ADDED
  cookies            Json
  isActive           Boolean  @default(true)
  createdAt          DateTime @default(now())
  updatedAt          DateTime @updatedAt

  @@index([isActive])
  @@index([linkedInAccountId])  // ← ADDED
  @@map("LinkedInCookies")
}
```

### 2. **Missing Error Handling** ✅ FIXED
**Problem**: The scraper was failing silently when cookies weren't found, returning empty results without any error message.

**Fixes Applied**:
- Added comprehensive logging throughout the scraping process
- Added validation to check if cookies exist before scraping
- Added better error messages to guide users

### 3. **Insufficient Logging** ✅ FIXED
**Problem**: No visibility into what was happening during the scraping process.

**Fix Applied**: Added detailed console logs at every step:
- Browser initialization
- Cookie loading
- XHR interception
- Data collection
- Storage operations

---

## How to Apply the Fixes

### Step 1: Apply Database Migration

You need to run the SQL migration to add the `linkedInAccountId` column to your database.

**Option A: Using Prisma CLI (Recommended)**
```bash
npm run prisma:migrate
```

**Option B: Manual SQL Execution**
If Prisma CLI doesn't work, run this SQL directly on your database:
```sql
ALTER TABLE "LinkedInCookies" ADD COLUMN IF NOT EXISTS "linkedInAccountId" TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS "LinkedInCookies_linkedInAccountId_idx" ON "LinkedInCookies"("linkedInAccountId");
```

Or use the provided script:
```bash
psql $DATABASE_URL -f apply_migration.sql
```

### Step 2: Regenerate Prisma Client
```bash
npm run prisma:generate
```

### Step 3: Restart Your Server
```bash
npm run dev
```

---

## How to Use the Scraping API

### Prerequisites
Before you can scrape, you **MUST** set up a session first.

### Step 1: Setup LinkedIn Session (One-Time)

**Endpoint**: `POST /api/v1/unipile/linkedin/sales/setup`

**Request Body**:
```json
{
  "accountId": "your-linkedin-account-id"
}
```

**What this does**:
1. Opens a browser with Playwright (in headed mode if you run locally)
2. Navigates to LinkedIn login page
3. **YOU MUST MANUALLY LOG IN** within 5 minutes
4. Wait for redirect to LinkedIn feed
5. Navigate to Sales Navigator
6. Saves cookies to database

**Note**: This step is required only once per LinkedIn account, or when cookies expire.

---

### Step 2: Scrape Sales Navigator

**Endpoint**: `POST /api/v1/unipile/linkedin/sales/scrape`

**Request Headers**:
```
Authorization: Bearer YOUR_JWT_TOKEN
```

**Request Body**:
```json
{
  "accountId": "your-linkedin-account-id",
  "keywords": "software engineer",
  "limit": 25
}
```

**Parameters**:
- `accountId` (required): Your LinkedIn account ID from the database
- `keywords` (required): Search keywords for Sales Navigator
- `limit` (optional): Maximum number of prospects to return (default: 25)

**Example using curl**:
```bash
curl -X POST http://localhost:8000/api/v1/unipile/linkedin/sales/scrape \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "accountId": "your-account-id",
    "keywords": "software engineer",
    "limit": 25
  }'
```

**Success Response**:
```json
{
  "success": true,
  "total": 15,
  "data": [
    {
      "linkedInId": "john-doe",
      "linkedInUrl": "https://www.linkedin.com/in/john-doe",
      "fullName": "John Doe",
      "firstName": "John",
      "lastName": "Doe",
      "headline": "Software Engineer at Google",
      "location": "San Francisco Bay Area"
    }
    // ... more prospects
  ]
}
```

**Error Responses**:

1. **No cookies found** (HTTP 400):
```json
{
  "success": false,
  "message": "No active session found for this account. Please run setup first at POST /api/v1/unipile/linkedin/sales/setup",
  "setupRequired": true
}
```
→ **Solution**: Run the setup endpoint first

2. **Account not found** (HTTP 404):
```json
{
  "success": false,
  "message": "LinkedIn account not found or does not belong to your tenant"
}
```
→ **Solution**: Check your `accountId` or create a LinkedIn account first

3. **Missing parameters** (HTTP 400):
```json
{
  "success": false,
  "message": "keywords and accountId are required"
}
```
→ **Solution**: Include both `keywords` and `accountId` in request body

---

### Step 3: Check Status

**Endpoint**: `GET /api/v1/unipile/linkedin/sales/status`

**Response**:
```json
{
  "success": true,
  "method": "Sales Navigator",
  "configuredAccounts": ["account-id-1", "account-id-2"],
  "configured": true,
  "mode": "XHR / GraphQL",
  "cost": "FREE"
}
```

---

## Troubleshooting

### Issue: Empty Response `{ "success": true, "total": 0, "data": [] }`

**Possible Causes**:

1. **No cookies in database**
   - Check console logs for: `❌ No cookies found for accountId: ...`
   - **Solution**: Run the setup endpoint first

2. **LinkedIn logged out**
   - Cookies may have expired
   - **Solution**: Run setup again to refresh cookies

3. **Sales Navigator access required**
   - The scraper is designed for Sales Navigator
   - **Solution**: Ensure the LinkedIn account has Sales Navigator access

4. **Wrong URL structure**
   - The scraper intercepts specific LinkedIn API calls
   - **Solution**: Check that you're using the correct Sales Navigator search URL

5. **Network interception failing**
   - Playwright might not be capturing the XHR responses
   - **Solution**: Check console logs for `📡 Intercepted API call:` messages

### Debugging with Console Logs

The scraper now outputs detailed logs:

```
🚀 Initializing browser for accountId: xxx
✅ Found cookies, adding to browser context
🔍 Starting scrape with filters: {...}
🌐 Navigating to: https://www.linkedin.com/sales/search/people?keywords=...
⏳ Waiting for XHR responses...
📡 Intercepted API call: https://www.linkedin.com/voyager/api/graphql?...
📦 Response data structure: ['data', 'included']
✅ Found 15 elements in response
👤 Collected prospect: John Doe
📊 Total collected before dedup: 20
🎯 Unique prospects to store: 15
✅ Scraping completed: 15 prospects found
```

**If you don't see `📡 Intercepted API call:` messages**, it means:
- LinkedIn changed their API structure
- The account doesn't have Sales Navigator
- Cookies are invalid/expired

### Issue: Browser Doesn't Open During Setup

The setup runs in headed mode by default. If running on a server without display:

1. Install Xvfb (virtual display):
```bash
sudo apt-get install xvfb
```

2. Run with Xvfb:
```bash
xvfb-run npm run dev
```

Or modify the code to run headless and use a different auth method.

---

## Files Modified

1. **`src/db/prisma/schema.prisma`**
   - Added `linkedInAccountId` field to `LinkedInCookies` model
   - Added index for performance

2. **`src/modules/linkedin/linkedin-scraper.service.ts`**
   - Added comprehensive logging
   - Better error messages
   - Improved cookie validation

3. **`src/modules/linkedin/linkedin-scraping.controller.ts`**
   - Added account validation
   - Added cookie existence check
   - Better error handling
   - More informative error messages

4. **`src/db/prisma/migrations/20260106000000_add_accountid_to_cookies/migration.sql`**
   - Migration file to add the new field

---

## Next Steps

1. ✅ Apply the database migration
2. ✅ Regenerate Prisma client
3. ✅ Restart server
4. ⚠️ Run setup endpoint for your LinkedIn account
5. ⚠️ Test scraping endpoint

---

## Support

If you still encounter issues after following this guide:

1. **Check Console Logs**: The detailed logs will show exactly where it's failing
2. **Verify Database**: Ensure the `linkedInAccountId` column exists in `LinkedInCookies` table
3. **Check Cookies**: Query the database to see if cookies are stored:
   ```sql
   SELECT id, "linkedInAccountId", "isActive", "createdAt" 
   FROM "LinkedInCookies" 
   WHERE "isActive" = true;
   ```
4. **Verify Playwright**: Ensure Playwright browsers are installed:
   ```bash
   npx playwright install
   ```

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                     Scraping Flow                            │
└─────────────────────────────────────────────────────────────┘

1. Client → POST /linkedin/sales/scrape
   ├─ Auth Middleware validates JWT
   ├─ Controller validates accountId & keywords
   └─ Checks if cookies exist for account

2. Scraper Service → linkedInSalesNavScraper.scrape()
   ├─ Initialize Playwright browser
   ├─ Load cookies from database
   ├─ Navigate to Sales Navigator search
   ├─ Intercept XHR/GraphQL responses
   └─ Extract prospect data from responses

3. Data Processing
   ├─ Deduplicate prospects by linkedInId
   ├─ Limit results to specified count
   └─ Store in Prospect table

4. Response → { success: true, total: N, data: [...] }
```

---

## API Reference Summary

| Endpoint | Method | Auth Required | Purpose |
|----------|--------|---------------|---------|
| `/linkedin/sales/setup` | POST | ✅ Yes | One-time session setup with manual login |
| `/linkedin/sales/scrape` | POST | ✅ Yes | Scrape prospects from Sales Navigator |
| `/linkedin/sales/status` | GET | ✅ Yes | Check which accounts have active cookies |

---

## Important Notes

⚠️ **LinkedIn Rate Limits**: Be mindful of LinkedIn's usage limits:
- Max 25-50 prospects per scrape recommended
- Wait 2-3 minutes between scrapes
- Don't scrape too frequently (risk of account suspension)

⚠️ **Cookie Expiration**: LinkedIn cookies typically expire after:
- 7-14 days of inactivity
- When you log out on another device
- When LinkedIn detects suspicious activity

⚠️ **Sales Navigator Required**: This scraper is specifically designed for Sales Navigator URLs and API endpoints.

---

**Last Updated**: 2026-01-06
**Version**: 1.0
