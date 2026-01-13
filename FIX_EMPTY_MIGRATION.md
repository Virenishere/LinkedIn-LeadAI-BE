# 🔧 Fix Empty Migration Error

## Error
```
Error: P3015
Could not find the migration file at migration.sql. Please delete the directory or restore the migration file.
```

## 🔍 Problem Found

There's an **empty migration directory** `20260106000000_add_accountid_to_cookies` that doesn't have a `migration.sql` file.

## ✅ Quick Fix

### Option 1: Delete Empty Migration Directory (Recommended)

**On Windows (Git Bash or PowerShell):**
```bash
cd backend
rm -rf src/db/prisma/migrations/20260106000000_add_accountid_to_cookies
```

**Or on Windows CMD:**
```cmd
cd backend
rmdir /s /q src\db\prisma\migrations\20260106000000_add_accountid_to_cookies
```

**Then retry:**
```bash
npm run prisma:migrate
# When prompted, enter: add_automation_lifecycle
```

### Option 2: Mark Migration as Applied (If Changes Already in DB)

If the changes from that migration are already in your database:

```bash
cd backend
npx prisma migrate resolve --applied 20260106000000_add_accountid_to_cookies --schema=src/db/prisma/schema.prisma
npm run prisma:migrate
```

### Option 3: Create Placeholder Migration File

If you want to keep the migration but it's empty:

```bash
cd backend
echo "-- Empty migration" > src/db/prisma/migrations/20260106000000_add_accountid_to_cookies/migration.sql
npm run prisma:migrate
```

## 🎯 Recommended: Delete It

Since the migration is empty and causing issues, **just delete it**:

```bash
cd backend
rm -rf src/db/prisma/migrations/20260106000000_add_accountid_to_cookies
npm run prisma:migrate
```

## ✅ After Fix

Once the migration succeeds:

```bash
# Backfill existing prospects
npx tsx scripts/migrate-prospect-automation-fields.ts

# Restart server
npm start
```

---

**Delete the empty migration directory and retry!** ✅
