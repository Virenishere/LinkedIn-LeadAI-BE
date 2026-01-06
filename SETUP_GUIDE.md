# LinkedIn Scraping Setup Guide

## You Have Two Options

Since you already have **Unipile API access with Sales Navigator**, you have two ways to scrape:

---

## Option 1: Use Unipile API (Recommended) ✅

**No browser setup required!** Uses your existing Unipile connection.

### Endpoint:
```
POST /api/v1/unipile/linkedin/search
```

### Request:
```json
{
  "accountId": "299c1566-5719-4b93-93d3-ed3e39d45dd1",
  "keywords": "MERN Developer India",
  "location": "India",
  "limit": 5
}
```

### Advantages:
- ✅ No browser setup needed
- ✅ Uses your existing Unipile connection
- ✅ More reliable (no cookie expiration)
- ✅ Faster (no browser overhead)
- ✅ Works on servers without display

### Your Account Status:
Based on your account data:
- ✅ Unipile ID: `w6RCf9xIQFapgm2DOLBwNA`
- ✅ Sales Navigator: Active (`premiumFeatures: ["sales_navigator"]`)
- ✅ Status: `OK`
- ✅ Account Type: `SALES_NAVIGATOR`

**This means you can use the Unipile API directly!**

---

## Option 2: Use Playwright Scraper (Alternative)

**Requires browser session setup.** Uses Playwright to scrape directly from LinkedIn.

### Step 1: Run Setup (One-Time)

**Endpoint:**
```
POST /api/v1/unipile/linkedin/sales/setup
```

**Request:**
```json
{
  "accountId": "299c1566-5719-4b93-93d3-ed3e39d45dd1"
}
```

**What Happens:**
1. A browser window opens (headed mode)
2. You manually log into LinkedIn
3. Navigate to Sales Navigator
4. Cookies are saved to database
5. Setup complete!

**Note:** This must be run on a machine with a display (not headless server).

### Step 2: Scrape

**Endpoint:**
```
POST /api/v1/unipile/linkedin/sales/scrape
```

**Request:**
```json
{
  "accountId": "299c1566-5719-4b93-93d3-ed3e39d45dd1",
  "keywords": "MERN Developer India",
  "limit": 5
}
```

### When to Use:
- Unipile API doesn't work for your use case
- You need features not available via Unipile API
- You want to scrape without API rate limits

---

## Quick Comparison

| Feature | Unipile API | Playwright Scraper |
|---------|-------------|-------------------|
| Setup Required | ❌ No | ✅ Yes (one-time) |
| Browser Needed | ❌ No | ✅ Yes |
| Cookie Management | ✅ Automatic | ⚠️ Manual |
| Reliability | ✅ High | ⚠️ Medium |
| Speed | ✅ Fast | ⚠️ Slower |
| Server Compatible | ✅ Yes | ⚠️ Needs display |
| Rate Limits | ⚠️ API limits | ✅ None |

---

## Recommendation for You

**Use Option 1 (Unipile API)** because:
1. ✅ You already have Unipile access
2. ✅ You have Sales Navigator subscription
3. ✅ No setup required
4. ✅ More reliable

### Try It Now:

```bash
curl -X POST http://localhost:8000/api/v1/unipile/linkedin/search \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "accountId": "299c1566-5719-4b93-93d3-ed3e39d45dd1",
    "keywords": "MERN Developer India",
    "limit": 5
  }'
```

---

## If You Still Want to Use Playwright

### Setup Instructions:

1. **Make sure you're running locally** (not on a headless server)

2. **Run setup endpoint:**
   ```bash
   POST /api/v1/unipile/linkedin/sales/setup
   Body: { "accountId": "299c1566-5719-4b93-93d3-ed3e39d45dd1" }
   ```

3. **Browser will open:**
   - Log into LinkedIn manually
   - Wait for redirect to feed
   - Browser will navigate to Sales Navigator
   - Wait 15 seconds
   - Cookies will be saved

4. **Then scrape:**
   ```bash
   POST /api/v1/unipile/linkedin/sales/scrape
   Body: {
     "accountId": "299c1566-5719-4b93-93d3-ed3e39d45dd1",
     "keywords": "MERN Developer India",
     "limit": 5
   }
   ```

### Troubleshooting Setup:

**Issue: Browser doesn't open**
- Make sure you're running locally (not on server)
- Check that Playwright is installed: `npx playwright install`

**Issue: Cookies expire**
- Run setup again to refresh cookies
- Cookies typically last 7-14 days

**Issue: Setup times out**
- Make sure you log in within 5 minutes
- Check your internet connection

---

## Your Current Situation

Based on your error message, you're trying to use the Playwright scraper but haven't run setup yet.

**Quick Fix Options:**

1. **Switch to Unipile API** (Easiest):
   ```
   POST /api/v1/unipile/linkedin/search
   ```
   No setup needed!

2. **Run Playwright Setup** (If you prefer):
   ```
   POST /api/v1/unipile/linkedin/sales/setup
   ```
   Then try scraping again.

---

## API Endpoints Summary

### Unipile API (Recommended)
- **Search**: `POST /api/v1/unipile/linkedin/search`
- **No setup required**
- Uses your existing Unipile connection

### Playwright Scraper
- **Setup**: `POST /api/v1/unipile/linkedin/sales/setup` (one-time)
- **Scrape**: `POST /api/v1/unipile/linkedin/sales/scrape`
- **Status**: `GET /api/v1/unipile/linkedin/sales/status`

---

**Recommendation: Use Unipile API endpoint for your use case!**
