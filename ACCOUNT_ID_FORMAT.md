# LinkedIn Account ID Format Guide

## The Issue

The scraping API accepts `accountId` in the request body, but there are multiple ID formats that can be confusing:

1. **Database ID** (UUID): `299c1566-5719-4b93-93d3-ed3e39d45dd1` ✅ **RECOMMENDED**
2. **Unipile ID**: `w6RCf9xIQFapgm2DOLBwNA` ✅ **SUPPORTED**
3. **LinkedIn Internal ID**: `ACoAACcLjr0BfxswHLPOieykd9xqC746rGPUTQQ` ✅ **SUPPORTED**

## Which ID Should You Use?

### ✅ **Recommended: Database ID (UUID)**

This is the `id` field from the accounts response:

```json
{
  "id": "299c1566-5719-4b93-93d3-ed3e39d45dd1",  ← Use this!
  "unipileId": "w6RCf9xIQFapgm2DOLBwNA",
  "profileName": "Shubham K. Dutta",
  ...
}
```

**Example Request**:
```json
{
  "accountId": "299c1566-5719-4b93-93d3-ed3e39d45dd1",
  "keywords": "MERN Developer India",
  "limit": 5
}
```

### ✅ **Alternative: Unipile ID**

You can also use the `unipileId`:

```json
{
  "accountId": "w6RCf9xIQFapgm2DOLBwNA",
  "keywords": "MERN Developer India",
  "limit": 5
}
```

### ✅ **Alternative: LinkedIn Internal ID**

The API now also accepts the LinkedIn internal ID from `unipileDetails.connection_params.im.id`:

```json
{
  "accountId": "ACoAACcLjr0BfxswHLPOieykd9xqC746rGPUTQQ",
  "keywords": "MERN Developer India",
  "limit": 5
}
```

**Note**: This is less efficient as it requires scanning all accounts, but it works.

## How to Get Your Account IDs

### Step 1: Get All Your LinkedIn Accounts

```bash
GET /api/v1/unipile/linkedin/accounts
Authorization: Bearer YOUR_JWT_TOKEN
```

### Step 2: Response Example

```json
{
  "success": true,
  "data": [
    {
      "id": "299c1566-5719-4b93-93d3-ed3e39d45dd1",  ← Database ID (RECOMMENDED)
      "unipileId": "w6RCf9xIQFapgm2DOLBwNA",          ← Unipile ID (ALTERNATIVE)
      "profileName": "Shubham K. Dutta",
      "accountType": "SALES_NAVIGATOR",
      "unipileDetails": {
        "connection_params": {
          "im": {
            "id": "ACoAACcLjr0BfxswHLPOieykd9xqC746rGPUTQQ"  ← LinkedIn ID (ALTERNATIVE)
          }
        }
      }
    }
  ]
}
```

### Step 3: Use Any of These IDs

All three formats now work! The API will automatically detect which format you're using.

## Example: Complete Scraping Flow

### 1. Get Account ID

```bash
curl -X GET http://localhost:8000/api/v1/unipile/linkedin/accounts \
  -H "Authorization: Bearer YOUR_TOKEN"
```

Response:
```json
{
  "data": [{
    "id": "299c1566-5719-4b93-93d3-ed3e39d45dd1",
    "profileName": "Shubham K. Dutta",
    "accountType": "SALES_NAVIGATOR"
  }]
}
```

### 2. Run Setup (First Time Only)

```bash
curl -X POST http://localhost:8000/api/v1/unipile/linkedin/sales/setup \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "accountId": "299c1566-5719-4b93-93d3-ed3e39d45dd1"
  }'
```

### 3. Scrape Prospects

```bash
curl -X POST http://localhost:8000/api/v1/unipile/linkedin/sales/scrape \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "accountId": "299c1566-5719-4b93-93d3-ed3e39d45dd1",
    "keywords": "MERN Developer India",
    "limit": 5
  }'
```

## Your Specific Case

Based on your data, you have these accounts:

1. **Account 1** (SALES_NAVIGATOR):
   - Database ID: `299c1566-5719-4b93-93d3-ed3e39d45dd1` ✅ **Use this!**
   - Unipile ID: `w6RCf9xIQFapgm2DOLBwNA`
   - LinkedIn ID: `ACoAACcLjr0BfxswHLPOieykd9xqC746rGPUTQQ`

2. **Account 2** (SALES_NAVIGATOR):
   - Database ID: `44711b42-82ca-4692-bf5e-defb854ae9d4` ✅ **Use this!**
   - Unipile ID: `X8aRsIgDR5uHWKjRyG3C4w`
   - LinkedIn ID: `ACoAACcLjr0BfxswHLPOieykd9xqC746rGPUTQQ` (same as account 1)

3. **Account 3** (BASIC - inactive):
   - Database ID: `0a377127-2894-4098-99d3-6a6a0939f826`
   - Account Type: BASIC (not suitable for Sales Navigator scraping)

## Corrected Request

Instead of:
```json
{
  "accountId": "ACoAACcLjr0BfxswHLPOieykd9xqC746rGPUTQQ",  ❌ LinkedIn ID
  "keywords": "MERN Developer India",
  "limit": 5
}
```

Use:
```json
{
  "accountId": "299c1566-5719-4b93-93d3-ed3e39d45dd1",  ✅ Database ID
  "keywords": "MERN Developer India",
  "limit": 5
}
```

**OR** (now also works after the fix):
```json
{
  "accountId": "ACoAACcLjr0BfxswHLPOieykd9xqC746rGPUTQQ",  ✅ Now supported!
  "keywords": "MERN Developer India",
  "limit": 5
}
```

## What Changed

The API now supports **all three ID formats**:
- ✅ Database UUID (fastest, recommended)
- ✅ Unipile ID (also fast)
- ✅ LinkedIn Internal ID (slower, but works)

The controller will automatically detect which format you're using and find the correct account.

## Performance Notes

- **Database ID**: Fastest (direct database lookup)
- **Unipile ID**: Fast (indexed lookup)
- **LinkedIn Internal ID**: Slower (requires scanning JSON fields)

For best performance, use the Database ID (UUID).

## Troubleshooting

### Error: "LinkedIn account not found"

**Possible causes**:
1. Wrong account ID format (now fixed - all formats work)
2. Account belongs to different tenant
3. Account doesn't exist

**Solution**: 
- Use the Database ID from `GET /api/v1/unipile/linkedin/accounts`
- Check that the account belongs to your tenant
- Verify the account exists in the database

### Error: "No active session found"

**Solution**: Run the setup endpoint first:
```bash
POST /api/v1/unipile/linkedin/sales/setup
```

---

**Last Updated**: 2026-01-06  
**Status**: ✅ Fixed - All ID formats now supported
