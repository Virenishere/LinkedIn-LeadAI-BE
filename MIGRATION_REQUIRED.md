# ⚠️ Database Migration Required

## Error
The automation system requires database fields that haven't been migrated yet. You're seeing errors like:
- `Unknown argument 'pausedAutomation'`
- `Cannot read properties of undefined (reading 'findMany')`

## ✅ Quick Fix

Run these commands in order:

```bash
cd backend

# 1. Generate Prisma client with new fields
npm run prisma:generate

# 2. Create and apply migration
npm run prisma:migrate

# 3. Run data migration script (backfill existing prospects)
npx tsx scripts/migrate-prospect-automation-fields.ts

# 4. Restart your server
npm start
```

## What This Does

1. **`prisma:generate`** - Regenerates Prisma client with new automation fields
2. **`prisma:migrate`** - Creates and applies database migration for:
   - New fields on `Prospect` table
   - New `LeadAutomationEvent` table
   - New enums (`FollowUpStage`, `LeadStatus`, `AutomationEventType`)
3. **Data migration script** - Backfills existing prospects with default values
4. **Restart** - Server needs restart to use new Prisma client

## After Migration

The automation system will work fully:
- ✅ All API endpoints will function
- ✅ Automation dashboard will show data
- ✅ Workers can process automation jobs
- ✅ Cron jobs can monitor automation

## Verification

After migration, test with:

```bash
# Check if fields exist
curl -H "Authorization: Bearer YOUR_TOKEN" \
  http://localhost:8000/api/v1/prospects/automation/stats
```

Should return stats instead of migration error.

---

**Run the migration commands above to fix the errors!** 🚀
