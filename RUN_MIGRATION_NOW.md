# 🚀 Run Database Migration - Step by Step

## Current Status
You're seeing a 503 error because the automation fields don't exist in your database yet. This is expected - you just need to run the migration.

## ✅ Step-by-Step Instructions

### Step 1: Navigate to Backend Directory
```bash
cd backend
```

### Step 2: Generate Prisma Client
This regenerates the Prisma client with the new automation fields:
```bash
npm run prisma:generate
```

**Expected output:**
```
✔ Generated Prisma Client
```

### Step 3: Create and Apply Migration
This creates the database migration and applies it:
```bash
npm run prisma:migrate
```

**When prompted:**
- Enter migration name: `add_automation_lifecycle`
- Press Enter

**Expected output:**
```
✔ Migration created and applied
```

### Step 4: Run Data Migration Script
This backfills existing prospects with default automation values:
```bash
npx tsx scripts/migrate-prospect-automation-fields.ts
```

**Expected output:**
```
🔄 Migrating existing prospects to automation lifecycle...
Found X prospects to migrate
✅ Migration complete
```

### Step 5: Restart Your Server
```bash
# Stop current server (Ctrl+C)
# Then restart:
npm start
```

## ✅ Verification

After migration, test the API:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" \
  http://localhost:8000/api/v1/prospects/8a75a28d-7e5a-4d8c-af0d-d21b3b5800c7/automation-status
```

**Should return:**
```json
{
  "success": true,
  "data": {
    "automationState": {
      "isActive": true,
      "followUpStage": "NO_MESSAGE_SENT",
      ...
    }
  }
}
```

Instead of the 503 error.

## 🔍 Troubleshooting

### Error: "Migration already exists"
If you see this, the migration was partially created. Run:
```bash
npm run prisma:migrate:deploy
```

### Error: "Cannot find module 'tsx'"
Install it:
```bash
npm install -D tsx
```

### Error: "Prisma schema not found"
Make sure you're in the `backend` directory and the schema is at `src/db/prisma/schema.prisma`

### Error: "Database connection failed"
Check your `.env` file has correct `DATABASE_URL`

## 📋 What Gets Created

After migration, these are added to your database:

1. **New Fields on `Prospect` table:**
   - `pausedAutomation` (boolean)
   - `reviewRequired` (boolean)
   - `followUpStage` (enum)
   - `messageSequence` (integer)
   - `lastMessageSentAt` (timestamp)
   - `nextFollowUpAt` (timestamp)
   - `scheduledJobId` (string)
   - `failedAttempts` (integer)
   - `lastFailureReason` (text)
   - `leadStatus` (enum)
   - `leadStatusUpdatedAt` (timestamp)
   - `leadStatusUpdatedBy` (string)

2. **New Table: `LeadAutomationEvent`**
   - Complete audit log for all automation events

3. **New Enums:**
   - `FollowUpStage`
   - `LeadStatus`
   - `AutomationEventType`

## 🎯 Quick Command Summary

```bash
cd backend
npm run prisma:generate
npm run prisma:migrate
npx tsx scripts/migrate-prospect-automation-fields.ts
npm start
```

---

**After running these commands, the 503 error will be gone and automation will work!** ✅
