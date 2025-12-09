# 📚 API Quick Reference

> Quick reference for all API endpoints with examples

## Base URL
```
http://localhost:8000/api/v1
```

---

## 🔐 Authentication

### Register User
```bash
POST /auth/user/register
{
  "email": "user@example.com",
  "password": "SecurePass123!",
  "firstName": "John",
  "lastName": "Doe",
  "tenantName": "Acme Inc"
}
```

### Login
```bash
POST /auth/user/login
{
  "email": "user@example.com",
  "password": "SecurePass123!"
}
```

### Refresh Token
```bash
POST /auth/user/refresh
{
  "refreshToken": "eyJ..."
}
```

### Logout
```bash
POST /auth/user/logout
Headers: Authorization: Bearer {token}
```

---

## 🔗 LinkedIn/Unipile

### Connect LinkedIn Account
```bash
POST /unipile/connect
Headers: Authorization: Bearer {token}
{
  "username": "linkedin@email.com",
  "password": "LinkedInPass"
}
```

### List LinkedIn Accounts
```bash
GET /unipile/accounts
Headers: Authorization: Bearer {token}
```

---

## 👤 Prospects

### List Prospects
```bash
GET /prospects?status=CONNECTED&page=1&limit=20
Headers: Authorization: Bearer {token}
```

### Get Single Prospect
```bash
GET /prospects/:id
Headers: Authorization: Bearer {token}
```

### Create Prospect
```bash
POST /prospects
Headers: Authorization: Bearer {token}
{
  "linkedInAccountId": "uuid",
  "firstName": "Jane",
  "lastName": "Smith",
  "linkedInUrl": "https://linkedin.com/in/jane",
  "company": "Tech Corp",
  "position": "VP Sales"
}
```

### Update Prospect
```bash
PATCH /prospects/:id
Headers: Authorization: Bearer {token}
{
  "notes": "High priority lead",
  "tags": ["enterprise", "hot-lead"]
}
```

### Delete Prospect
```bash
DELETE /prospects/:id
Headers: Authorization: Bearer {token}
```

### Enrich Prospect (AI)
```bash
POST /prospects/:id/enrich
Headers: Authorization: Bearer {token}
```

### Bulk Import
```bash
POST /prospects/bulk-import
Headers: Authorization: Bearer {token}
{
  "linkedInAccountId": "uuid",
  "prospects": [...]
}
```

---

## 🔍 Sales Navigator Scraper

### Start Scraping
```bash
POST /scraper/start
Headers: Authorization: Bearer {token}
{
  "linkedInAccountId": "uuid",
  "keywords": "VP Sales SaaS",
  "location": "San Francisco Bay Area",
  "limit": 50
}
```

### Get Job Status
```bash
GET /scraper/status/:jobId
Headers: Authorization: Bearer {token}
```

### Get Scraping History
```bash
GET /scraper/history?limit=10
Headers: Authorization: Bearer {token}
```

### Stop Job
```bash
POST /scraper/stop/:jobId
Headers: Authorization: Bearer {token}
```

---

## 🤝 Connection Requests

### Send Connection
```bash
POST /connections/send
Headers: Authorization: Bearer {token}
{
  "linkedInAccountId": "uuid",
  "prospectId": "uuid",
  "message": "Hi! I'd love to connect."
}
```

### Bulk Send
```bash
POST /connections/bulk-send
Headers: Authorization: Bearer {token}
{
  "linkedInAccountId": "uuid",
  "prospectIds": ["uuid1", "uuid2"],
  "message": "Optional message"
}
```

### Get Status
```bash
GET /connections/status
Headers: Authorization: Bearer {token}
```

### Sync Accepted
```bash
POST /connections/sync-accepted
Headers: Authorization: Bearer {token}
{
  "linkedInAccountId": "uuid"
}
```

---

## 🤖 AI Services

### Analyze Profile
```bash
POST /ai/analyze-profile
Headers: Authorization: Bearer {token}
{
  "prospectId": "uuid"
}
```

### Generate Message
```bash
POST /ai/generate-message
Headers: Authorization: Bearer {token}
{
  "prospectId": "uuid",
  "sequence": 1,
  "tone": "PROFESSIONAL"
}
```

### Analyze Reply
```bash
POST /ai/analyze-reply
Headers: Authorization: Bearer {token}
{
  "replyText": "Thanks! I'm interested."
}
```

---

## 📧 Message Sequencer

### Start Sequence
```bash
POST /sequencer/start
Headers: Authorization: Bearer {token}
{
  "prospectId": "uuid",
  "useAI": true,
  "tone": "PROFESSIONAL"
}
```

### Pause Sequence
```bash
POST /sequencer/pause
Headers: Authorization: Bearer {token}
{
  "prospectId": "uuid"
}
```

### Resume Sequence
```bash
POST /sequencer/resume
Headers: Authorization: Bearer {token}
{
  "prospectId": "uuid"
}
```

### Get Status
```bash
GET /sequencer/status/:prospectId
Headers: Authorization: Bearer {token}
```

---

## 📊 Analytics

### Dashboard Overview
```bash
GET /analytics/dashboard
Headers: Authorization: Bearer {token}
```

### Pipeline Metrics
```bash
GET /analytics/pipeline?campaignId=uuid
Headers: Authorization: Bearer {token}
```

### Message Performance
```bash
GET /analytics/messages
Headers: Authorization: Bearer {token}
```

---

## 💳 Billing

### List Plans
```bash
GET /billing/plans
Headers: Authorization: Bearer {token}
```

### Get Subscription
```bash
GET /billing/subscription
Headers: Authorization: Bearer {token}
```

### Get Usage
```bash
GET /billing/usage
Headers: Authorization: Bearer {token}
```

---

## 🪝 Webhooks (No Auth)

### Unipile Webhook
```bash
POST /webhooks/unipile
{
  "type": "MESSAGE_RECEIVED",
  "account_id": "unipile_id",
  "provider": "linkedin",
  "object": {...}
}
```

### Stripe Webhook
```bash
POST /webhooks/stripe
Headers: Stripe-Signature: ...
{
  "type": "invoice.payment_succeeded",
  "data": {...}
}
```

---

## Status Codes

| Code | Meaning |
|------|---------|
| 200 | Success |
| 201 | Created |
| 202 | Accepted (async job queued) |
| 400 | Bad Request |
| 401 | Unauthorized |
| 403 | Forbidden |
| 404 | Not Found |
| 429 | Too Many Requests |
| 500 | Internal Server Error |

---

## Prospect Status Flow

```
SCRAPED
  ↓ (AI enrichment)
ENRICHED
  ↓ (send connection)
CONNECTION_PENDING
  ↓ (accepted)
CONNECTED
  ↓ (start sequence)
MESSAGE_1_SENT
  ↓ (day 3)
MESSAGE_2_SENT
  ↓ (day 7)
MESSAGE_3_SENT
  ↓ (prospect replies)
REPLIED
```

---

## Rate Limits

| Resource | Limit |
|----------|-------|
| Connection Requests | 13-15/hour per account |
| Messages | 30/hour per account |
| Scraping Jobs | 5/minute |
| AI Requests | 20/minute |
| API Calls | 100 per 15 min |

---

## Common Headers

```bash
Authorization: Bearer {accessToken}
Content-Type: application/json
```

---

## Example Complete Flow

```bash
# 1. Register and get token
TOKEN=$(curl -X POST http://localhost:8000/api/v1/auth/user/register \
  -H "Content-Type: application/json" \
  -d '{"email":"user@test.com","password":"Pass123!","firstName":"John","lastName":"Doe","tenantName":"Acme"}' \
  | jq -r '.data.accessToken')

# 2. Connect LinkedIn
LINKEDIN_ID=$(curl -X POST http://localhost:8000/api/v1/unipile/connect \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"username":"linkedin@email.com","password":"LinkedInPass"}' \
  | jq -r '.data.linkedInAccount.id')

# 3. Start scraping
JOB_ID=$(curl -X POST http://localhost:8000/api/v1/scraper/start \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"linkedInAccountId\":\"$LINKEDIN_ID\",\"keywords\":\"VP Sales\",\"limit\":10}" \
  | jq -r '.data.jobId')

# 4. Check job status
curl http://localhost:8000/api/v1/scraper/status/$JOB_ID \
  -H "Authorization: Bearer $TOKEN"

# 5. List prospects
curl "http://localhost:8000/api/v1/prospects?status=SCRAPED" \
  -H "Authorization: Bearer $TOKEN"

# 6. Get first prospect ID
PROSPECT_ID=$(curl "http://localhost:8000/api/v1/prospects?limit=1" \
  -H "Authorization: Bearer $TOKEN" \
  | jq -r '.data.prospects[0].id')

# 7. Enrich prospect
curl -X POST http://localhost:8000/api/v1/prospects/$PROSPECT_ID/enrich \
  -H "Authorization: Bearer $TOKEN"

# 8. Send connection request
curl -X POST http://localhost:8000/api/v1/connections/send \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"linkedInAccountId\":\"$LINKEDIN_ID\",\"prospectId\":\"$PROSPECT_ID\"}"

# 9. (After connection accepted) Start message sequence
curl -X POST http://localhost:8000/api/v1/sequencer/start \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"prospectId\":\"$PROSPECT_ID\",\"useAI\":true,\"tone\":\"PROFESSIONAL\"}"

# 10. Check connection status
curl http://localhost:8000/api/v1/connections/status \
  -H "Authorization: Bearer $TOKEN"
```

---

**For full documentation, see `readme.md`**
