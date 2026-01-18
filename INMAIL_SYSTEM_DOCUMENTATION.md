# LinkedIn InMail Automation System - Complete Documentation

## 📋 Table of Contents
1. [System Overview](#system-overview)
2. [Architecture](#architecture)
3. [Database Schema](#database-schema)
4. [Workflow Logic](#workflow-logic)
5. [API Endpoints](#api-endpoints)
6. [Cron Jobs](#cron-jobs)
7. [Safety & Anti-Ban Rules](#safety--anti-ban-rules)
8. [Testing & Deployment](#testing--deployment)

---

## 🎯 System Overview

A comprehensive LinkedIn InMail automation system that intelligently handles:

- **Profile Detection**: Automatically identifies Open vs Closed LinkedIn profiles
- **Smart Routing**: Different workflows for Open Profiles (free InMail) vs Closed Profiles (connection first)
- **Connection Management**: Sends connection requests and tracks status
- **7-Day Follow-ups**: Automatically sends InMails after 7 days if connection not accepted
- **Rejection Handling**: Still sends InMails even if connection rejected (Sales Navigator feature)
- **InMail Follow-ups**: Sends follow-up InMails after 7 days if no reply
- **Daily Limits**: Enforces strict 10 InMails/day per account limit
- **Safety Features**: Random delays, duplicate prevention, reply detection

---

## 🏗️ Architecture

### Tech Stack
- **Backend**: Node.js + TypeScript
- **ORM**: Prisma
- **Database**: PostgreSQL
- **LinkedIn API**: Unipile
- **Scheduler**: node-cron
- **AI**: OpenAI GPT-4

### Key Components

```
src/
├── services/
│   └── inmail-workflow.service.ts      # Core workflow logic
├── modules/
│   ├── inmail/
│   │   ├── inmail.service.ts           # Legacy InMail service
│   │   ├── inmail-workflow.controller.ts  # API controllers
│   │   └── inmail.routes.ts            # API routes
│   └── webhooks/
│       └── unipile.service.ts          # Webhook handlers
├── crons/
│   ├── inmail-automation-master.cron.ts  # Master automation
│   ├── reset-inmail-limits.ts          # Daily limit reset
│   ├── process-closed-profile-inmail.ts  # Closed profiles
│   └── process-rejected-connection-inmail.ts  # Rejections
└── db/
    └── prisma/
        └── schema.prisma               # Database schema
```

---

## 💾 Database Schema

### New Models

#### LinkedInAccount (Enhanced)
```prisma
model LinkedInAccount {
  // ... existing fields ...
  
  // InMail daily limit tracking
  hasSalesNavigator     Boolean   @default(true)
  dailyInmailLimit      Int       @default(10)
  inmailsSentToday      Int       @default(0)
  lastInmailResetAt     DateTime  @default(now())
  
  connectionRequests    ConnectionRequest[]
  inmailMessages        InMailMessage[]
}
```

#### Prospect (Enhanced)
```prisma
model Prospect {
  // ... existing fields ...
  
  // Enhanced InMail tracking
  connectionStatus      ConnectionStatus  @default(NOT_CONNECTED)
  profileAnalyzed       Boolean           @default(false)
  inmailFollowUpAt      DateTime?
  inmailReplied         Boolean           @default(false)
  
  connectionRequests    ConnectionRequest[]
  inmailMessages        InMailMessage[]
}
```

#### ConnectionRequest (New)
```prisma
model ConnectionRequest {
  id                String           @id @default(uuid())
  prospectId        String
  linkedInAccountId String
  tenantId          String
  sentAt            DateTime         @default(now())
  status            ConnectionStatus @default(REQUEST_SENT)
  acceptedAt        DateTime?
  rejectedAt        DateTime?
  message           String?
  unipileRequestId  String?
  errorMessage      String?
  
  linkedInAccount   LinkedInAccount  @relation(...)
  prospect          Prospect         @relation(...)
}
```

#### InMailMessage (New)
```prisma
model InMailMessage {
  id                String           @id @default(uuid())
  prospectId        String
  linkedInAccountId String
  tenantId          String
  subject           String
  message           String
  status            InMailStatus     @default(DRAFT)
  sentAt            DateTime?
  followUpAt        DateTime?
  repliedAt         DateTime?
  unipileMessageId  String?
  errorMessage      String?
  isFollowUp        Boolean          @default(false)
  
  linkedInAccount   LinkedInAccount  @relation(...)
  prospect          Prospect         @relation(...)
}
```

### Enums

```prisma
enum ConnectionStatus {
  NOT_CONNECTED
  REQUEST_SENT
  CONNECTED
  REJECTED
}

enum InMailStatus {
  DRAFT
  READY_TO_SEND
  SENT
  FOLLOW_UP
  REPLIED
  FAILED
}
```

---

## 🔄 Workflow Logic

### Complete Flow Diagram

```
┌─────────────────────────────────────────────────────────────┐
│                    NEW PROSPECT SCRAPED                     │
└─────────────────────────────────────────────────────────────┘
                            │
                            ▼
┌─────────────────────────────────────────────────────────────┐
│              STEP 1: PROFILE TYPE DETECTION                 │
│  - Call Unipile API to check profile metadata              │
│  - Determine: Open Profile or Closed Profile               │
│  - Update: profileAnalyzed = true, isOpenProfile = bool    │
└─────────────────────────────────────────────────────────────┘
                            │
                ┌───────────┴───────────┐
                │                       │
                ▼                       ▼
    ┌──────────────────┐    ┌──────────────────┐
    │  OPEN PROFILE    │    │ CLOSED PROFILE   │
    │  (Free InMail)   │    │ (Need Connection)│
    └──────────────────┘    └──────────────────┘
                │                       │
                ▼                       ▼
    ┌──────────────────┐    ┌──────────────────┐
    │ STEP 2A: Generate│    │ STEP 2B: Send    │
    │ InMail Content   │    │ Connection Req   │
    │ (AI-powered)     │    │ (via Unipile)    │
    └──────────────────┘    └──────────────────┘
                │                       │
                ▼                       │
    ┌──────────────────┐               │
    │ STEP 3: Check    │               │
    │ Daily Limit      │               │
    │ (Max 10/day)     │               │
    └──────────────────┘               │
                │                       │
                ▼                       │
    ┌──────────────────┐               │
    │ STEP 4: Send     │               │
    │ InMail           │               │
    │ (Random delay)   │               │
    └──────────────────┘               │
                │                       │
                ▼                       ▼
    ┌──────────────────┐    ┌──────────────────┐
    │ STEP 5: Set      │    │ WAIT 7 DAYS or   │
    │ Follow-up Date   │    │ Connection Status│
    │ (+7 days)        │    │ Update (Webhook) │
    └──────────────────┘    └──────────────────┘
                │                       │
                │           ┌───────────┴───────────┐
                │           │                       │
                │           ▼                       ▼
                │   ┌──────────────┐      ┌──────────────┐
                │   │  ACCEPTED    │      │  REJECTED    │
                │   │  (Connected) │      │  (Failed)    │
                │   └──────────────┘      └──────────────┘
                │           │                       │
                │           ▼                       ▼
                │   ┌──────────────┐      ┌──────────────┐
                │   │ Normal Msg   │      │ Generate     │
                │   │ Flow (Not    │      │ InMail       │
                │   │ InMail)      │      │ Content      │
                │   └──────────────┘      └──────────────┘
                │                                 │
                │                                 ▼
                │                         ┌──────────────┐
                │                         │ Send InMail  │
                │                         │ (Paid)       │
                │                         └──────────────┘
                │                                 │
                └─────────────────────────────────┘
                                  │
                                  ▼
                      ┌──────────────────┐
                      │ STEP 6: Wait for │
                      │ Reply (7 days)   │
                      └──────────────────┘
                                  │
                      ┌───────────┴───────────┐
                      │                       │
                      ▼                       ▼
              ┌──────────────┐      ┌──────────────┐
              │  REPLIED     │      │  NO REPLY    │
              │  (Stop)      │      │  (Follow-up) │
              └──────────────┘      └──────────────┘
                                            │
                                            ▼
                                    ┌──────────────┐
                                    │ Generate     │
                                    │ Follow-up    │
                                    │ InMail       │
                                    └──────────────┘
                                            │
                                            ▼
                                    ┌──────────────┐
                                    │ Send Follow  │
                                    │ -up InMail   │
                                    └──────────────┘
```

### Detailed Step-by-Step Logic

#### STEP 1: Profile Type Detection
```typescript
// Service: inmailWorkflowService.detectProfileType()
// Frequency: On-demand or automated

1. Fetch prospect from database
2. Check if already analyzed (profileAnalyzed = true)
3. If not analyzed:
   a. Call Unipile API: GET /api/v1/users/{account_id}/profile
   b. Check profile metadata for Open Profile indicators:
      - is_open_profile = true
      - premium = true
      - open_link = true
   c. Update prospect:
      - isOpenProfile = boolean
      - profileAnalyzed = true
      - status = 'OPEN_PROFILE' or 'SCRAPED'
```

#### STEP 2: InMail Content Generation
```typescript
// Service: inmailWorkflowService.generateInMailContent()
// Frequency: Automated via cron

1. Check if InMail already generated (inmailSubject exists)
2. If not:
   a. Build AI prompts with prospect data
   b. Generate subject (max 50 tokens)
   c. Generate message (max 500 tokens)
   d. Save to prospect:
      - inmailSubject
      - inmailMessage
      - inmailGeneratedAt
      - status = 'INMAIL_READY_TO_REVIEW'
   e. Create InMailMessage record
```

#### STEP 3: Daily Limit Check
```typescript
// Service: inmailWorkflowService.checkDailyLimit()
// Called before every InMail send

1. Get LinkedInAccount
2. Check if 24 hours passed since lastInmailResetAt
3. If yes:
   a. Reset inmailsSentToday = 0
   b. Update lastInmailResetAt = now
4. Calculate remaining = dailyInmailLimit - inmailsSentToday
5. Return { canSend: remaining > 0, remaining, limit }
```

#### STEP 4: Send InMail
```typescript
// Service: inmailWorkflowService.sendInMail()
// Frequency: Automated via cron

1. Check daily limit (STEP 3)
2. If limit reached → STOP
3. Random delay (30-120 seconds)
4. Call Unipile API:
   POST /api/v1/users/inmail
   {
     account_id: string,
     provider_id: string,
     subject: string,
     text: string
   }
5. Update prospect:
   - inmailSent = true
   - inmailSentAt = now
   - inmailFollowUpAt = now + 7 days
   - status = 'INMAIL_SENT'
6. Update InMailMessage:
   - status = 'SENT'
   - sentAt = now
   - followUpAt = now + 7 days
7. Increment inmailsSentToday
8. Update DailyAccountUsage
```

#### STEP 5: Connection Request (Closed Profiles)
```typescript
// Service: inmailWorkflowService.sendConnectionRequest()
// Frequency: Automated via cron

1. Check connectionStatus = 'NOT_CONNECTED'
2. Call Unipile API:
   POST /api/v1/linkedin/connection/send
   {
     account_id: string,
     profile_url: string,
     message?: string
   }
3. Update prospect:
   - connectionStatus = 'REQUEST_SENT'
   - connectionSentAt = now
   - status = 'CONNECTION_PENDING'
4. Create ConnectionRequest record:
   - status = 'REQUEST_SENT'
   - sentAt = now
```

#### STEP 6: Webhook Handling
```typescript
// Service: unipileWebhookService
// Triggered by Unipile webhooks

CONNECTION_ACCEPTED:
1. Find prospect by profile URL/ID
2. Update prospect:
   - connectionStatus = 'CONNECTED'
   - connectionAcceptedAt = now
   - status = 'ACCEPTED_REQUEST'
3. Update ConnectionRequest:
   - status = 'CONNECTED'
   - acceptedAt = now

CONNECTION_REJECTED:
1. Find prospect by profile URL/ID
2. Update prospect:
   - connectionStatus = 'REJECTED'
   - status = 'CONNECTION_REQUEST_FAILED'
3. Update ConnectionRequest:
   - status = 'REJECTED'
   - rejectedAt = now
4. Route to InMail flow (will be picked up by cron)

MESSAGE_RECEIVED:
1. Find prospect by chat_id or profile
2. Update prospect:
   - hasReplied = true
   - inmailReplied = true (if InMail was sent)
   - repliedAt = now
3. Update InMailMessage:
   - status = 'REPLIED'
   - repliedAt = now
4. Stop all automation for this prospect
```

#### STEP 7: 7-Day Follow-up InMails
```typescript
// Service: inmailWorkflowService.findProspectsNeedingFollowUpInMail()
// Frequency: Daily via cron

1. Find prospects where:
   - connectionStatus = 'REQUEST_SENT'
   - connectionSentAt <= 7 days ago
   - inmailSent = false
   - isOpenProfile = false
2. For each prospect:
   a. Generate InMail content
   b. Send InMail (counts toward daily limit)
   c. Update status
```

#### STEP 8: InMail Follow-ups (No Reply)
```typescript
// Service: inmailWorkflowService.findInMailsNeedingFollowUp()
// Frequency: Daily via cron

1. Find prospects where:
   - inmailSent = true
   - inmailReplied = false
   - inmailFollowUpAt <= now
   - status = 'INMAIL_SENT'
2. For each prospect:
   a. Generate follow-up InMail content
   b. Send follow-up InMail (counts toward daily limit)
   c. Update status
```

---

## 🔌 API Endpoints

### Workflow Endpoints

#### POST `/api/v1/inmail/detect-profile/:prospectId`
Detect if profile is Open or Closed

**Request:**
```json
{
  // No body required
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "isOpenProfile": true,
    "canSendInmail": true,
    "needsConnection": false,
    "providerId": "ACoAABCDEFG"
  }
}
```

#### POST `/api/v1/inmail/generate/:prospectId`
Generate InMail content (subject + message)

**Response:**
```json
{
  "success": true,
  "data": {
    "subject": "Quick question about [Company]",
    "message": "Hi [Name], I noticed your work at..."
  }
}
```

#### POST `/api/v1/inmail/send/:prospectId`
Send InMail to prospect

**Response:**
```json
{
  "success": true,
  "data": {
    "messageId": "msg_123456"
  },
  "message": "InMail sent successfully"
}
```

#### POST `/api/v1/inmail/connection/:prospectId`
Send connection request

**Request:**
```json
{
  "message": "Hi [Name], I'd like to connect..." // Optional
}
```

**Response:**
```json
{
  "success": true,
  "message": "Connection request sent successfully"
}
```

#### GET `/api/v1/inmail/workflow-stats`
Get comprehensive workflow statistics

**Response:**
```json
{
  "success": true,
  "data": {
    "openProfiles": 45,
    "closedProfiles": 120,
    "connectionsPending": 30,
    "connectionsAccepted": 50,
    "connectionsRejected": 10,
    "inmailsReady": 15,
    "inmailsSent": 80,
    "inmailsReplied": 12,
    "needingFollowUp": 8
  }
}
```

#### GET `/api/v1/inmail/limit/:linkedInAccountId`
Check daily InMail limit

**Response:**
```json
{
  "success": true,
  "data": {
    "canSend": true,
    "remaining": 7,
    "limit": 10
  }
}
```

#### POST `/api/v1/inmail/trigger-automation`
Manually trigger InMail automation cycle

**Response:**
```json
{
  "success": true,
  "message": "InMail automation cycle complete",
  "results": {
    "profilesDetected": 5,
    "openProfileInmails": 3,
    "connectionsSent": 4,
    "followUpInmails": 2,
    "rejectionInmails": 1,
    "inmailFollowUps": 1,
    "errors": []
  }
}
```

#### GET `/api/v1/inmail/follow-up-prospects`
Get prospects needing 7-day follow-up InMail

**Query Params:**
- `limit` (optional): Number of prospects to return (default: 50)

**Response:**
```json
{
  "success": true,
  "data": {
    "total": 12,
    "prospects": [...]
  }
}
```

---

## ⏰ Cron Jobs

### Master InMail Automation
**File:** `inmail-automation-master.cron.ts`  
**Schedule:** Every 2 hours (9 AM, 11 AM, 1 PM, 3 PM, 5 PM, 7 PM)  
**Function:** `runInmailAutomationCycle()`

**What it does:**
1. Profile Detection (5 prospects per run)
2. Open Profile InMails (up to daily limit)
3. Closed Profile Connections (5 per run)
4. 7-Day Follow-up InMails (up to daily limit)
5. Rejection InMails (up to daily limit)
6. InMail Follow-ups (up to daily limit)

**Configuration:**
```typescript
const BATCH_SIZE = 5; // Process 5 prospects per run
const MIN_DELAY_MS = 30000; // 30 seconds
const MAX_DELAY_MS = 120000; // 2 minutes
```

### InMail Limit Reset
**File:** `reset-inmail-limits.ts`  
**Schedule:** Every hour  
**Function:** `resetInmailLimits()`

**What it does:**
- Checks all LinkedIn accounts
- Resets `inmailsSentToday = 0` if 24 hours passed
- Updates `lastInmailResetAt = now`

### Closed Profile InMail
**File:** `process-closed-profile-inmail.ts`  
**Schedule:** 10:00 AM, 1:30 PM, 4:30 PM (Mon-Sat) + every 20 mins  
**Function:** `processClosedProfileInMails()`

**What it does:**
- Sends InMails to Closed Profiles (PAID credits)
- Hourly limit: 8-10 InMails
- Daily limit: 20-25 InMails
- Random delays: 3-5 minutes

### Rejected Connection InMail Router
**File:** `process-rejected-connection-inmail.ts`  
**Schedule:** Daily at 11:00 AM  
**Function:** `runRejectedConnectionInmailRouting()`

**What it does:**
- Finds prospects with rejected connections
- Generates InMail content
- Routes to InMail flow

---

## 🛡️ Safety & Anti-Ban Rules

### Daily Limits
```typescript
const DAILY_INMAIL_LIMIT = 10; // Per account per day
```

### Random Delays
```typescript
// Between InMail sends
const MIN_DELAY_MS = 30000; // 30 seconds
const MAX_DELAY_MS = 120000; // 2 minutes

// Between profile detections
const DETECTION_DELAY_MS = 5000-10000; // 5-10 seconds
```

### Duplicate Prevention
- Check `inmailSent` before sending
- Check `inmailSubject` exists before generating
- Check `connectionStatus` before sending connection

### Reply Detection
- Webhook automatically updates `inmailReplied = true`
- Stops all automation for replied prospects
- Updates InMailMessage status to 'REPLIED'

### Error Handling
- All API calls wrapped in try-catch
- Errors logged to database
- Failed sends don't count toward daily limit
- Automatic retry logic for transient errors

---

## 🧪 Testing & Deployment

### Database Migration

```bash
# Generate Prisma client
npm run prisma:generate

# Create migration
npx prisma migrate dev --name add_inmail_workflow_models

# Deploy to production
npm run prisma:migrate:deploy
```

### Manual Testing

```bash
# 1. Test profile detection
curl -X POST http://localhost:8000/api/v1/inmail/detect-profile/{prospectId} \
  -H "Authorization: Bearer YOUR_TOKEN"

# 2. Test InMail generation
curl -X POST http://localhost:8000/api/v1/inmail/generate/{prospectId} \
  -H "Authorization: Bearer YOUR_TOKEN"

# 3. Test daily limit check
curl -X GET http://localhost:8000/api/v1/inmail/limit/{linkedInAccountId} \
  -H "Authorization: Bearer YOUR_TOKEN"

# 4. Test automation trigger
curl -X POST http://localhost:8000/api/v1/inmail/trigger-automation \
  -H "Authorization: Bearer YOUR_TOKEN"

# 5. Get workflow stats
curl -X GET http://localhost:8000/api/v1/inmail/workflow-stats \
  -H "Authorization: Bearer YOUR_TOKEN"
```

### Monitoring

Check logs for:
```
[InMail Master] 🚀 Starting InMail automation cycle...
[InMail Master] STEP 1: Profile Detection
[InMail Master] ✅ John Doe: Open Profile
[InMail Master] STEP 2: Open Profile InMails
[InMail Master] ✅ InMail sent to John Doe
[InMail Master] 📊 Automation cycle complete
```

### Production Deployment

1. **Environment Variables**
```env
UNIPILE_DSN=your_unipile_dsn
UNIPILE_ACCESS_TOKEN=your_access_token
OPENAI_API_KEY=your_openai_key
DATABASE_URL=your_postgres_url
```

2. **Start Application**
```bash
npm run build
npm start
```

3. **Verify Cron Jobs**
```
✅ Master InMail Automation cron started
   Schedule: Every 2 hours (9 AM, 11 AM, 1 PM, 3 PM, 5 PM, 7 PM)
   Features: Profile detection, connections, InMails, follow-ups

✅ InMail daily limits reset cron job started (runs hourly)
```

---

## 📊 Key Metrics to Monitor

### Daily Metrics
- InMails sent per account
- Connection requests sent
- Connection acceptance rate
- InMail reply rate
- Daily limit utilization

### Weekly Metrics
- Open vs Closed profile distribution
- 7-day follow-up conversion rate
- Rejection InMail success rate
- InMail follow-up reply rate

### Monthly Metrics
- Total InMails sent
- Total connections made
- Overall reply rate
- Cost per InMail (PAID vs FREE)

---

## 🚨 Troubleshooting

### Issue: Daily limit not resetting
**Solution:** Check `lastInmailResetAt` timestamp, manually trigger reset:
```bash
curl -X POST http://localhost:8000/api/v1/inmail/reset-limits \
  -H "Authorization: Bearer YOUR_TOKEN"
```

### Issue: InMails not sending
**Check:**
1. Daily limit: `GET /api/v1/inmail/limit/:accountId`
2. Unipile connection: Check `unipileConfig.enabled`
3. Prospect status: Should be 'READY_TO_SEND_INMAIL'
4. InMail content: `inmailSubject` and `inmailMessage` must exist

### Issue: Webhooks not working
**Check:**
1. Webhook URL configured in Unipile dashboard
2. Webhook events in database: `SELECT * FROM WebhookEvent WHERE processed = false`
3. Unipile service logs for errors

---

## 📝 Notes

- **Open Profiles**: Can send InMail immediately (FREE with Sales Navigator)
- **Closed Profiles**: Need connection first, then InMail after 7 days or rejection (PAID)
- **Sales Navigator**: Required for InMail features
- **Daily Limit**: Conservative 10/day to avoid LinkedIn restrictions
- **Follow-ups**: Automatic after 7 days if no reply
- **Reply Detection**: Automatic via webhooks, stops all automation

---

## 🔗 Related Documentation

- [Unipile API Documentation](https://docs.unipile.com)
- [Prisma Documentation](https://www.prisma.io/docs)
- [LinkedIn InMail Best Practices](https://www.linkedin.com/help)

---

**Last Updated:** 2026-01-17  
**Version:** 1.0.0  
**Author:** Viren
