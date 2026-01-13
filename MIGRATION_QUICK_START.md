# ⚡ Quick Migration Guide

## You're seeing 503 errors because the migration hasn't been run yet.

## 🚀 Easiest Way: Run Automated Script

```bash
cd backend
npm run automation:migrate
```

This script will:
1. ✅ Generate Prisma client
2. ✅ Create and apply migration
3. ✅ Backfill existing data
4. ✅ Tell you when it's done

## 📋 Manual Way (if script doesn't work)

```bash
cd backend

# Step 1: Generate Prisma client
npm run prisma:generate

# Step 2: Create migration (when prompted, enter: add_automation_lifecycle)
npm run prisma:migrate

# Step 3: Backfill data
npx tsx scripts/migrate-prospect-automation-fields.ts

# Step 4: Restart server
npm start
```

## ✅ Verify It Worked

After migration, test:

```bash
curl http://localhost:8000/api/v1/prospects/automation/stats \
  -H "Authorization: Bearer YOUR_TOKEN"
```

**Should return stats, not 503 error!**

## 🔍 Troubleshooting

### "Command not found: npm"
Make sure you're in the `backend` directory and Node.js is installed.

### "Cannot find module 'tsx'"
```bash
npm install -D tsx
```

### "Migration already exists"
The migration was partially created. Run:
```bash
npm run prisma:migrate:deploy
```

### "Database connection failed"
Check your `.env` file has correct `DATABASE_URL`

---

**Run `npm run automation:migrate` and you're done!** 🎉
