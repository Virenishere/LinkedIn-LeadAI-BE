# LinkedIn InMail System - Quick Start Guide

Get your LinkedIn InMail automation system up and running in 15 minutes.

---

## ⚡ Prerequisites

- [ ] Node.js v18+ installed
- [ ] PostgreSQL database running
- [ ] Unipile account with API access
- [ ] LinkedIn Sales Navigator subscription
- [ ] OpenAI API key

---

## 🚀 Quick Setup (5 Steps)

### Step 1: Environment Configuration (2 min)

Create `.env` file:

```bash
# Copy example
cp .env.example .env

# Edit with your credentials
nano .env
```

Add these required variables:

```env
# Database
DATABASE_URL="postgresql://user:password@localhost:5432/linkedin_db"

# Unipile
UNIPILE_DSN="https://api.unipile.com"
UNIPILE_ACCESS_TOKEN="your_unipile_token_here"
UNIPILE_WEBHOOK_URL="https://your-domain.com/webhooks/unipile"

# OpenAI
OPENAI_API_KEY="sk-your_openai_key_here"
OPENAI_MODEL="gpt-4-turbo-preview"
```

### Step 2: Install Dependencies (2 min)

```bash
npm install
```

### Step 3: Database Migration (3 min)

```bash
# Generate Prisma client
npm run prisma:generate

# Run migration
npx prisma migrate dev --name add_inmail_workflow_system

# Verify migration
npm run prisma:studio
```

### Step 4: Build Application (2 min)

```bash
npm run build
```

### Step 5: Start Application (1 min)

```bash
# Development
npm run dev

# Production
npm start

# Or with PM2
pm2 start dist/index.js --name "linkedin-inmail"
pm2 save
```

---

## ✅ Verify Installation

### Check 1: Application Started

Look for these logs:

```
✅ Master InMail Automation cron started
   Schedule: Every 2 hours (9 AM, 11 AM, 1 PM, 3 PM, 5 PM, 7 PM)
   Features: Profile detection, connections, InMails, follow-ups

✅ InMail daily limits reset cron job started (runs hourly)
```

### Check 2: Database Tables

```bash
# Open Prisma Studio
npm run prisma:studio

# Or check via SQL
psql your_database -c "\dt"
```

Verify these tables exist:
- ✅ ConnectionRequest
- ✅ InMailMessage
- ✅ LinkedInAccount (with new fields)
- ✅ Prospect (with new fields)

### Check 3: API Endpoints

```bash
# Health check
curl http://localhost:8000/health

# Test workflow stats (requires auth token)
curl -X GET http://localhost:8000/api/v1/inmail/workflow-stats \
  -H "Authorization: Bearer YOUR_TOKEN"
```

---

## 🧪 Quick Test

### Test 1: Profile Detection (30 seconds)

```bash
# Get a prospect ID from your database
PROSPECT_ID="your_prospect_id_here"
TOKEN="your_jwt_token_here"

# Test profile detection
curl -X POST http://localhost:8000/api/v1/inmail/detect-profile/$PROSPECT_ID \
  -H "Authorization: Bearer $TOKEN"

# Expected: {"success": true, "data": {"isOpenProfile": true/false, ...}}
```

### Test 2: InMail Generation (30 seconds)

```bash
# Generate InMail content
curl -X POST http://localhost:8000/api/v1/inmail/generate/$PROSPECT_ID \
  -H "Authorization: Bearer $TOKEN"

# Expected: {"success": true, "data": {"subject": "...", "message": "..."}}
```

### Test 3: Check Daily Limit (10 seconds)

```bash
# Get LinkedIn account ID
ACCOUNT_ID="your_linkedin_account_id"

# Check limit
curl -X GET http://localhost:8000/api/v1/inmail/limit/$ACCOUNT_ID \
  -H "Authorization: Bearer $TOKEN"

# Expected: {"success": true, "data": {"canSend": true, "remaining": 10, "limit": 10}}
```

---

## 🎯 First Automation Run

### Option 1: Wait for Scheduled Run

The automation runs automatically every 2 hours:
- 9:00 AM
- 11:00 AM
- 1:00 PM
- 3:00 PM
- 5:00 PM
- 7:00 PM

### Option 2: Trigger Manually

```bash
# Trigger automation now
curl -X POST http://localhost:8000/api/v1/inmail/trigger-automation \
  -H "Authorization: Bearer $TOKEN"

# Check results
curl -X GET http://localhost:8000/api/v1/inmail/workflow-stats \
  -H "Authorization: Bearer $TOKEN"
```

---

## 📊 Monitor Progress

### View Logs

```bash
# If using PM2
pm2 logs linkedin-inmail

# Or tail application logs
tail -f logs/app.log
```

Look for:
```
[InMail Master] 🚀 Starting InMail automation cycle...
[InMail Master] STEP 1: Profile Detection
[InMail Master] ✅ John Doe: Open Profile
[InMail Master] STEP 2: Open Profile InMails
[InMail Master] ✅ InMail sent to John Doe
[InMail Master] 📊 Automation cycle complete
```

### Check Database

```sql
-- InMails sent today
SELECT COUNT(*) FROM "InMailMessage" 
WHERE DATE("sentAt") = CURRENT_DATE;

-- Connection requests sent today
SELECT COUNT(*) FROM "ConnectionRequest" 
WHERE DATE("sentAt") = CURRENT_DATE;

-- Daily limit status
SELECT 
  profileName,
  inmailsSentToday,
  dailyInmailLimit,
  lastInmailResetAt
FROM "LinkedInAccount"
WHERE isActive = true;
```

---

## 🔧 Common Issues & Fixes

### Issue: "Unipile not configured"

**Fix:**
```bash
# Check .env file
cat .env | grep UNIPILE

# Verify credentials
curl -X GET https://api.unipile.com/api/v1/accounts \
  -H "X-API-KEY: your_unipile_token"

# Restart application
pm2 restart linkedin-inmail
```

### Issue: "AI features not configured"

**Fix:**
```bash
# Check OpenAI key
cat .env | grep OPENAI

# Test OpenAI connection
curl https://api.openai.com/v1/models \
  -H "Authorization: Bearer your_openai_key"

# Restart application
pm2 restart linkedin-inmail
```

### Issue: "Daily limit reached"

**Fix:**
```bash
# Check current limit
curl -X GET http://localhost:8000/api/v1/inmail/limit/$ACCOUNT_ID \
  -H "Authorization: Bearer $TOKEN"

# Reset manually
curl -X POST http://localhost:8000/api/v1/inmail/reset-limits \
  -H "Authorization: Bearer $TOKEN"
```

### Issue: Cron jobs not running

**Fix:**
```bash
# Check if application is running
pm2 status

# Check logs for cron initialization
pm2 logs linkedin-inmail | grep "cron started"

# Restart if needed
pm2 restart linkedin-inmail
```

---

## 📈 First Week Goals

### Day 1
- [ ] System deployed and running
- [ ] 10+ profiles detected
- [ ] 5+ InMails sent
- [ ] 0 errors in logs

### Day 3
- [ ] 30+ profiles detected
- [ ] 15+ InMails sent
- [ ] 5+ connection requests sent
- [ ] Daily limits working correctly

### Day 7
- [ ] 100+ profiles detected
- [ ] 50+ InMails sent
- [ ] 20+ connection requests sent
- [ ] 5+ InMail replies
- [ ] 10+ connections accepted

---

## 🎓 Next Steps

After quick start, explore:

1. **Full Documentation**
   - Read `INMAIL_SYSTEM_DOCUMENTATION.md` for complete details
   - Review `INMAIL_API_REFERENCE.md` for all endpoints

2. **Customize Settings**
   - Adjust daily limits per account
   - Modify batch sizes
   - Tune delays

3. **Monitor Performance**
   - Track reply rates
   - Analyze connection acceptance
   - Optimize content

4. **Scale Up**
   - Add more LinkedIn accounts
   - Increase batch sizes
   - Optimize cron schedules

---

## 🆘 Need Help?

### Documentation
- `INMAIL_SYSTEM_DOCUMENTATION.md` - Complete system docs
- `INMAIL_MIGRATION_GUIDE.md` - Deployment guide
- `INMAIL_API_REFERENCE.md` - API reference

### Debugging
```bash
# Check logs
pm2 logs linkedin-inmail

# Check database
npm run prisma:studio

# Test API
curl http://localhost:8000/api/v1/inmail/workflow-stats \
  -H "Authorization: Bearer $TOKEN"
```

### Common Commands
```bash
# Restart application
pm2 restart linkedin-inmail

# View logs
pm2 logs linkedin-inmail

# Check status
pm2 status

# Trigger automation
curl -X POST http://localhost:8000/api/v1/inmail/trigger-automation \
  -H "Authorization: Bearer $TOKEN"
```

---

## ✨ Success!

If you see this in your logs, you're all set:

```
✅ Master InMail Automation cron started
✅ InMail daily limits reset cron job started
[InMail Master] 🚀 Starting InMail automation cycle...
[InMail Master] ✅ InMail sent to John Doe
[InMail Master] 📊 Automation cycle complete
```

**Congratulations! Your LinkedIn InMail automation system is now running.** 🎉

---

**Setup Time:** ~15 minutes  
**First Results:** Within 2 hours  
**Full Automation:** Active immediately  

**Ready to scale your LinkedIn outreach!** 🚀
