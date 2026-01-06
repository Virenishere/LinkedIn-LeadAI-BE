# 🔴 FIX THIS NOW - Step by Step

## The Problem
Prisma client doesn't recognize `linkedInAccountId` because:
1. Database column doesn't exist, OR
2. Prisma client wasn't regenerated after schema change

## Solution: Do BOTH Steps

### Step 1: Update Database (Choose ONE method)

#### Method A: Using Prisma DB Push (Easiest - Recommended)
```bash
npx prisma db push --schema=src/db/prisma/schema.prisma --accept-data-loss
```

This will:
- ✅ Add the `linkedInAccountId` column to your database
- ✅ Create the index
- ✅ Regenerate Prisma client automatically

#### Method B: Manual SQL (If Method A doesn't work)

Run this SQL in your database client:

```sql
-- Add column
ALTER TABLE "LinkedInCookies" 
ADD COLUMN IF NOT EXISTS "linkedInAccountId" TEXT NOT NULL DEFAULT '';

-- Create index
CREATE INDEX IF NOT EXISTS "LinkedInCookies_linkedInAccountId_idx" 
ON "LinkedInCookies"("linkedInAccountId");
```

### Step 2: Regenerate Prisma Client

**ONLY if you used Method B above**, run:

```bash
npm run prisma:generate
```

**If you used Method A**, skip this step - it's already done!

### Step 3: Restart Server

```bash
# Stop your current server (Ctrl+C)
# Then restart:
npm run dev
```

## Quick Fix Scripts

I've created helper scripts:

**Windows:**
```bash
fix-now.bat
```

**Linux/Mac/WSL:**
```bash
chmod +x fix-now.sh
./fix-now.sh
```

## Verify It Worked

After completing the steps, check:

1. **Database has the column:**
```sql
SELECT column_name 
FROM information_schema.columns 
WHERE table_name = 'LinkedInCookies' 
AND column_name = 'linkedInAccountId';
```
Should return: `linkedInAccountId`

2. **Prisma client recognizes it:**
The error should be gone when you try scraping again.

## Test

Try your scraping request again:
```json
POST /api/v1/unipile/linkedin/sales/scrape
{
  "accountId": "299c1566-5719-4b93-93d3-ed3e39d45dd1",
  "keywords": "MERN Developer India",
  "limit": 5
}
```

If you still get "No active session found", run setup first:
```json
POST /api/v1/unipile/linkedin/sales/setup
{
  "accountId": "299c1566-5719-4b93-93d3-ed3e39d45dd1"
}
```

---

## Why This Happened

1. ✅ Schema file was updated (`schema.prisma`)
2. ❌ Database migration wasn't applied
3. ❌ Prisma client wasn't regenerated

Both need to be done for it to work!
