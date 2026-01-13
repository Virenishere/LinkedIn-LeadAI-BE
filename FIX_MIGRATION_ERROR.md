# 🔧 Fix Migration Error: LinkedInCookies Table

## Error
```
Migration `20260106000000_add_accountid_to_cookies` failed to apply cleanly to the shadow database.
The underlying table for model `LinkedInCookies` does not exist.
```

## 🔍 What This Means

Prisma uses a "shadow database" to validate migrations. The shadow database doesn't have the `LinkedInCookies` table, but a previous migration expects it to exist.

## ✅ Solution Options

### Option 1: Mark Migration as Applied (If Table Already Exists)

If the `LinkedInCookies` table already exists in your actual database, mark the migration as applied:

```bash
cd backend
npx prisma migrate resolve --applied 20260106000000_add_accountid_to_cookies --schema=src/db/prisma/schema.prisma
```

Then retry:
```bash
npm run prisma:migrate
```

### Option 2: Reset Shadow Database

Reset the shadow database and retry:

```bash
cd backend
npx prisma migrate reset --schema=src/db/prisma/schema.prisma --skip-seed --force
npm run prisma:migrate
```

**⚠️ Warning:** This will reset your database if you're using the same database for shadow. Only use if you have a separate shadow database.

### Option 3: Use Migrate Deploy (Bypass Shadow Database)

Create the migration file first, then deploy it directly:

```bash
cd backend

# Step 1: Create migration file (doesn't apply it)
npx prisma migrate dev --schema=src/db/prisma/schema.prisma --name add_automation_lifecycle --create-only

# Step 2: Deploy directly (bypasses shadow database validation)
npx prisma migrate deploy --schema=src/db/prisma/schema.prisma
```

### Option 4: Check Database State

First, check if the `LinkedInCookies` table exists:

```bash
# Connect to your database and run:
SELECT EXISTS (
   SELECT FROM information_schema.tables 
   WHERE table_schema = 'public' 
   AND table_name = 'LinkedInCookies'
);
```

**If table EXISTS:**
- Use Option 1 (mark migration as applied)

**If table DOESN'T EXIST:**
- You need to create it first, or
- The migration that creates it hasn't been run yet

## 🎯 Recommended Approach

**Try Option 1 first** (mark as applied), then:

```bash
cd backend
npx prisma migrate resolve --applied 20260106000000_add_accountid_to_cookies --schema=src/db/prisma/schema.prisma
npm run prisma:migrate
# When prompted, enter: add_automation_lifecycle
```

## 📋 After Migration Succeeds

Once the migration completes successfully:

```bash
# Backfill existing prospects
npx tsx scripts/migrate-prospect-automation-fields.ts

# Restart server
npm start
```

## 🔍 Verify Migration

Check if migration was applied:

```bash
npx prisma migrate status --schema=src/db/prisma/schema.prisma
```

Should show all migrations as applied.

---

**Try Option 1 first - it's the safest!** ✅
