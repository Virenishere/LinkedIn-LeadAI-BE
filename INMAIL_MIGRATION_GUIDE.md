# LinkedIn InMail System - Migration & Deployment Guide

## 📋 Pre-Migration Checklist

Before deploying the InMail system, ensure you have:

- [ ] Unipile account with active API access
- [ ] LinkedIn Sales Navigator subscription (required for InMail features)
- [ ] OpenAI API key for content generation
- [ ] PostgreSQL database (v12+)
- [ ] Node.js v18+ installed
- [ ] Backup of existing database

---

## 🗄️ Database Migration

### Step 1: Review Schema Changes

The following changes will be made to your database:

**New Fields in `LinkedInAccount`:**
```sql
ALTER TABLE "LinkedInAccount" 
  ADD COLUMN "hasSalesNavigator" BOOLEAN DEFAULT true,
  ADD COLUMN "dailyInmailLimit" INTEGER DEFAULT 10,
  ADD COLUMN "inmailsSentToday" INTEGER DEFAULT 0,
  ADD COLUMN "lastInmailResetAt" TIMESTAMP DEFAULT NOW();
```

**New Fields in `Prospect`:**
```sql
ALTER TABLE "Prospect"
  ADD COLUMN "connectionStatus" TEXT DEFAULT 'NOT_CONNECTED',
  ADD COLUMN "profileAnalyzed" BOOLEAN DEFAULT false,
  ADD COLUMN "inmailFollowUpAt" TIMESTAMP,
  ADD COLUMN "inmailReplied" BOOLEAN DEFAULT false;
```

**New Tables:**
- `ConnectionRequest` - Tracks connection request status
- `InMailMessage` - Tracks InMail messages and follow-ups

**New Enums:**
- `ConnectionStatus` - NOT_CONNECTED, REQUEST_SENT, CONNECTED, REJECTED
- `InMailStatus` - DRAFT, READY_TO_SEND, SENT, FOLLOW_UP, REPLIED, FAILED

### Step 2: Generate Migration

```bash
# Navigate to backend directory
cd backend

# Generate Prisma client with new schema
npm run prisma:generate

# Create migration (development)
npx prisma migrate dev --name add_inmail_workflow_system

# Review migration files
cat prisma/migrations/*/migration.sql
```

### Step 3: Test Migration (Staging)

```bash
# Apply migration to staging database
DATABASE_URL="your_staging_db_url" npx prisma migrate deploy

# Verify tables created
psql your_staging_db -c "\dt"

# Check new columns
psql your_staging_db -c "\d \"LinkedInAccount\""
psql your_staging_db -c "\d \"Prospect\""
```

### Step 4: Deploy to Production

```bash
# Backup production database first!
pg_dump your_production_db > backup_$(date +%Y%m%d_%H%M%S).sql

# Apply migration
DATABASE_URL="your_production_db_url" npm run prisma:migrate:deploy

# Verify migration success
npm run prisma:studio
```

---

## 🔧 Configuration

### Step 1: Environment Variables

Add these to your `.env` file:

```env
# Unipile Configuration (Required)
UNIPILE_DSN=https://api.unipile.com
UNIPILE_ACCESS_TOKEN=your_unipile_access_token
UNIPILE_WEBHOOK_URL=https://your-domain.com/webhooks/unipile

# OpenAI Configuration (Required for InMail generation)
OPENAI_API_KEY=your_openai_api_key
OPENAI_MODEL=gpt-4-turbo-preview

# InMail Configuration (Optional - defaults shown)
INMAIL_DAILY_LIMIT=10
INMAIL_MIN_DELAY_MS=30000
INMAIL_MAX_DELAY_MS=120000
```

### Step 2: Unipile Webhook Setup

1. Log in to Unipile Dashboard
2. Navigate to Settings → Webhooks
3. Add webhook URL: `https://your-domain.com/webhooks/unipile`
4. Enable events:
   - `CONNECTION_ACCEPTED`
   - `CONNECTION_REJECTED`
   - `MESSAGE_RECEIVED`
   - `MESSAGE_SENT`

### Step 3: Verify Unipile Connection

```bash
# Test Unipile connection
curl -X GET https://api.unipile.com/api/v1/accounts \
  -H "X-API-KEY: your_unipile_access_token"

# Should return list of connected LinkedIn accounts
```

---

## 🚀 Deployment Steps

### Step 1: Install Dependencies

```bash
cd backend
npm install
```

### Step 2: Build Application

```bash
npm run build
```

### Step 3: Start Application

```bash
# Production mode
npm start

# Or with PM2 (recommended)
pm2 start dist/index.js --name "linkedin-inmail-backend"
pm2 save
```

### Step 4: Verify Cron Jobs Started

Check logs for:
```
✅ Master InMail Automation cron started
   Schedule: Every 2 hours (9 AM, 11 AM, 1 PM, 3 PM, 5 PM, 7 PM)
   Features: Profile detection, connections, InMails, follow-ups

✅ InMail daily limits reset cron job started (runs hourly)

✅ Step 9D: Closed Profile InMail cron started
   Target: Closed Profiles (isOpenProfile = false) using PAID credits
   Schedule: 10:00 AM, 1:30 PM, 4:30 PM (Mon-Sat)

✅ Step 9E: Rejected Connection → PAID InMail Router cron started
   Schedule: Daily at 11:00 AM
```

---

## 🧪 Post-Deployment Testing

### Test 1: Profile Detection

```bash
# Get a prospect ID from your database
PROSPECT_ID="your_prospect_id"

# Test profile detection
curl -X POST http://localhost:8000/api/v1/inmail/detect-profile/$PROSPECT_ID \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json"

# Expected response:
# {
#   "success": true,
#   "data": {
#     "isOpenProfile": true,
#     "canSendInmail": true,
#     "needsConnection": false,
#     "providerId": "ACoAABCDEFG"
#   }
# }
```

### Test 2: InMail Generation

```bash
# Generate InMail content
curl -X POST http://localhost:8000/api/v1/inmail/generate/$PROSPECT_ID \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json"

# Expected response:
# {
#   "success": true,
#   "data": {
#     "subject": "Quick question about [Company]",
#     "message": "Hi [Name], I noticed your work at..."
#   }
# }
```

### Test 3: Daily Limit Check

```bash
# Get LinkedIn account ID
ACCOUNT_ID="your_linkedin_account_id"

# Check daily limit
curl -X GET http://localhost:8000/api/v1/inmail/limit/$ACCOUNT_ID \
  -H "Authorization: Bearer YOUR_TOKEN"

# Expected response:
# {
#   "success": true,
#   "data": {
#     "canSend": true,
#     "remaining": 10,
#     "limit": 10
#   }
# }
```

### Test 4: Workflow Statistics

```bash
# Get workflow stats
curl -X GET http://localhost:8000/api/v1/inmail/workflow-stats \
  -H "Authorization: Bearer YOUR_TOKEN"

# Expected response:
# {
#   "success": true,
#   "data": {
#     "openProfiles": 45,
#     "closedProfiles": 120,
#     "connectionsPending": 30,
#     ...
#   }
# }
```

### Test 5: Manual Automation Trigger

```bash
# Trigger automation manually
curl -X POST http://localhost:8000/api/v1/inmail/trigger-automation \
  -H "Authorization: Bearer YOUR_TOKEN"

# Expected response:
# {
#   "success": true,
#   "message": "InMail automation cycle complete",
#   "results": {
#     "profilesDetected": 5,
#     "openProfileInmails": 3,
#     ...
#   }
# }
```

---

## 📊 Monitoring & Maintenance

### Daily Checks

1. **Check Daily Limits**
```sql
SELECT 
  id,
  profileName,
  inmailsSentToday,
  dailyInmailLimit,
  lastInmailResetAt
FROM "LinkedInAccount"
WHERE isActive = true;
```

2. **Check InMail Status**
```sql
SELECT 
  status,
  COUNT(*) as count
FROM "InMailMessage"
WHERE DATE(createdAt) = CURRENT_DATE
GROUP BY status;
```

3. **Check Connection Requests**
```sql
SELECT 
  status,
  COUNT(*) as count
FROM "ConnectionRequest"
WHERE DATE(sentAt) = CURRENT_DATE
GROUP BY status;
```

### Weekly Checks

1. **InMail Performance**
```sql
SELECT 
  COUNT(*) as total_sent,
  COUNT(CASE WHEN "inmailReplied" = true THEN 1 END) as replied,
  ROUND(COUNT(CASE WHEN "inmailReplied" = true THEN 1 END)::numeric / COUNT(*)::numeric * 100, 2) as reply_rate
FROM "Prospect"
WHERE "inmailSent" = true
  AND "inmailSentAt" >= NOW() - INTERVAL '7 days';
```

2. **Connection Acceptance Rate**
```sql
SELECT 
  COUNT(*) as total_sent,
  COUNT(CASE WHEN status = 'CONNECTED' THEN 1 END) as accepted,
  COUNT(CASE WHEN status = 'REJECTED' THEN 1 END) as rejected,
  ROUND(COUNT(CASE WHEN status = 'CONNECTED' THEN 1 END)::numeric / COUNT(*)::numeric * 100, 2) as acceptance_rate
FROM "ConnectionRequest"
WHERE "sentAt" >= NOW() - INTERVAL '7 days';
```

### Log Monitoring

Monitor these log patterns:

**Success Indicators:**
```
[InMail Master] ✅ InMail sent to John Doe
[InMail Master] ✅ Connection sent to Jane Smith
[InMail Limits] ✅ Reset complete: 5/5 accounts reset
```

**Warning Indicators:**
```
[InMail Master] Daily InMail limit reached
[InMail Master] No active LinkedIn account
[InMail Workflow] Daily limit reached
```

**Error Indicators:**
```
[InMail Master] ❌ Automation cycle failed
[InMail Workflow] Error sending InMail
[Webhook] Connection rejected event received
```

---

## 🔄 Rollback Procedure

If issues occur, follow this rollback procedure:

### Step 1: Stop Application

```bash
# If using PM2
pm2 stop linkedin-inmail-backend

# Or kill process
pkill -f "node dist/index.js"
```

### Step 2: Restore Database

```bash
# Restore from backup
psql your_production_db < backup_YYYYMMDD_HHMMSS.sql
```

### Step 3: Revert Code

```bash
# Checkout previous version
git checkout previous_stable_tag

# Rebuild
npm run build

# Restart
npm start
```

---

## 🆘 Troubleshooting

### Issue: Cron jobs not running

**Check:**
```bash
# View PM2 logs
pm2 logs linkedin-inmail-backend

# Check for cron initialization messages
grep "cron" logs/app.log
```

**Solution:**
- Ensure application started successfully
- Check timezone settings in cron schedule
- Verify no syntax errors in cron files

### Issue: InMails not sending

**Check:**
1. Daily limit: `SELECT * FROM "LinkedInAccount" WHERE inmailsSentToday >= dailyInmailLimit`
2. Unipile connection: Test API endpoint
3. Prospect status: `SELECT status FROM "Prospect" WHERE id = 'prospect_id'`

**Solution:**
- Reset daily limits manually: `POST /api/v1/inmail/reset-limits`
- Verify Unipile credentials in `.env`
- Update prospect status to `READY_TO_SEND_INMAIL`

### Issue: Webhooks not processing

**Check:**
```sql
SELECT * FROM "WebhookEvent" 
WHERE processed = false 
ORDER BY createdAt DESC 
LIMIT 10;
```

**Solution:**
- Verify webhook URL in Unipile dashboard
- Check webhook endpoint is accessible: `curl https://your-domain.com/webhooks/unipile`
- Review webhook processing errors in logs

---

## 📈 Performance Optimization

### Database Indexes

Ensure these indexes exist for optimal performance:

```sql
-- LinkedInAccount indexes
CREATE INDEX IF NOT EXISTS idx_linkedin_account_inmail_sent 
  ON "LinkedInAccount"(inmailsSentToday);
CREATE INDEX IF NOT EXISTS idx_linkedin_account_reset_at 
  ON "LinkedInAccount"(lastInmailResetAt);

-- Prospect indexes
CREATE INDEX IF NOT EXISTS idx_prospect_connection_status 
  ON "Prospect"(connectionStatus);
CREATE INDEX IF NOT EXISTS idx_prospect_profile_analyzed 
  ON "Prospect"(profileAnalyzed);
CREATE INDEX IF NOT EXISTS idx_prospect_inmail_followup 
  ON "Prospect"(inmailFollowUpAt);

-- InMailMessage indexes
CREATE INDEX IF NOT EXISTS idx_inmail_message_status 
  ON "InMailMessage"(status);
CREATE INDEX IF NOT EXISTS idx_inmail_message_followup 
  ON "InMailMessage"(followUpAt);

-- ConnectionRequest indexes
CREATE INDEX IF NOT EXISTS idx_connection_request_status 
  ON "ConnectionRequest"(status);
CREATE INDEX IF NOT EXISTS idx_connection_request_sent 
  ON "ConnectionRequest"(sentAt);
```

### Cron Job Optimization

Adjust batch sizes based on your volume:

```typescript
// In inmail-automation-master.cron.ts
const BATCH_SIZE = 5; // Increase to 10-20 for high volume

// In reset-inmail-limits.ts
// Run every 4 hours instead of hourly for lower volume
cron.schedule('0 */4 * * *', ...);
```

---

## 🎯 Success Metrics

After deployment, track these metrics:

### Week 1 Targets
- [ ] 50+ profiles detected
- [ ] 20+ InMails sent
- [ ] 10+ connection requests sent
- [ ] 0 errors in logs
- [ ] Daily limits working correctly

### Week 2 Targets
- [ ] 100+ profiles detected
- [ ] 50+ InMails sent
- [ ] 5+ InMail replies
- [ ] 10+ connections accepted
- [ ] 5+ follow-up InMails sent

### Month 1 Targets
- [ ] 500+ profiles detected
- [ ] 200+ InMails sent
- [ ] 20+ InMail replies (10% reply rate)
- [ ] 50+ connections accepted
- [ ] 20+ follow-up InMails sent

---

## 📞 Support

If you encounter issues:

1. Check logs: `pm2 logs linkedin-inmail-backend`
2. Review documentation: `INMAIL_SYSTEM_DOCUMENTATION.md`
3. Check database state: Use queries in Monitoring section
4. Test API endpoints: Use curl commands in Testing section

---

**Last Updated:** 2026-01-17  
**Version:** 1.0.0  
**Author:** Viren
