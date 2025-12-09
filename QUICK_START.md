# 🚀 Quick Start Guide - LinkedIn Automation SaaS

## Prerequisites

Before you begin, ensure you have:
- ✅ Node.js v20+ and npm installed
- ✅ PostgreSQL database (local or cloud like Neon/Supabase)
- ✅ Redis server (local or cloud like Upstash)
- ✅ Unipile API account and access token
- ✅ OpenAI API key
- ✅ Stripe account (for billing, optional initially)

---

## Step 1: Clone and Install

```bash
# Clone the repository
cd /path/to/linkedin-lead-generation-saas/backend

# Install dependencies
npm install
```

---

## Step 2: Environment Setup

```bash
# Copy example environment file
cp .env.example .env

# Edit .env with your credentials
nano .env
```

**Required Environment Variables:**

```bash
# Database
DATABASE_URL="postgresql://user:password@localhost:5432/linkedin_saas"

# Redis
REDIS_URL="redis://localhost:6379"

# JWT Secrets (generate strong random strings)
JWT_ACCESS_TOKEN_SECRET="your-super-secret-access-key-min-32-chars"
JWT_REFRESH_TOKEN_SECRET="your-super-secret-refresh-key-min-32-chars"

# Unipile (Get from Unipile dashboard)
UNIPILE_DSN="https://api.unipile.com:13756"
UNIPILE_ACCESS_TOKEN="your-unipile-access-token"

# OpenAI
OPENAI_API_KEY="sk-your-openai-api-key"
OPENAI_MODEL="gpt-4o-mini"

# Server
PORT=8000
NODE_ENV="development"
API_BASE_URL="http://localhost:8000"
CLIENT_URL="http://localhost:3000"
```

---

## Step 3: Database Setup

```bash
# Generate Prisma client
npm run prisma:generate

# Run database migrations
npm run prisma:migrate

# (Optional) Open Prisma Studio to view your database
npm run prisma:studio
```

---

## Step 4: Start Development Server

```bash
# Start the API server
npm run dev

# Server will start at http://localhost:8000
```

Expected output:
```
✅ Database connected
✅ Redis connected
🚀 Server running at http://localhost:8000
🩺 Health: http://localhost:8000/health
```

---

## Step 5: Start Workers (Separate Terminal)

```bash
# Build the project first
npm run build

# Start all workers
node dist/workers/index.js
```

Expected output:
```
🚀 Starting all workers...
✅ Scraper Worker started
✅ Connection Worker started
✅ Enrichment Worker started
✅ Message Worker started
✅ Sequencer Worker started
```

---

## Step 6: Test the API

### Health Check

```bash
curl http://localhost:8000/health
```

Expected response:
```json
{
  "status": "healthy",
  "database": "connected",
  "timestamp": "2025-01-15T10:00:00.000Z"
}
```

### Register a User

```bash
curl -X POST http://localhost:8000/api/v1/auth/user/register \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user@example.com",
    "password": "SecurePass123!",
    "firstName": "John",
    "lastName": "Doe",
    "tenantName": "Acme Inc"
  }'
```

Expected response:
```json
{
  "success": true,
  "data": {
    "user": {
      "id": "uuid",
      "email": "user@example.com"
    },
    "tenant": {
      "id": "uuid",
      "name": "Acme Inc"
    },
    "accessToken": "eyJ...",
    "refreshToken": "eyJ..."
  }
}
```

**Save the `accessToken` for subsequent requests!**

### Connect LinkedIn Account

```bash
# Replace {YOUR_TOKEN} with the accessToken from registration
curl -X POST http://localhost:8000/api/v1/unipile/connect \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer {YOUR_TOKEN}" \
  -d '{
    "username": "your-linkedin@email.com",
    "password": "YourLinkedInPassword"
  }'
```

### Start a Scraping Job

```bash
curl -X POST http://localhost:8000/api/v1/scraper/start \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer {YOUR_TOKEN}" \
  -d '{
    "linkedInAccountId": "{LINKEDIN_ACCOUNT_ID}",
    "keywords": "VP Sales SaaS",
    "location": "San Francisco Bay Area",
    "limit": 10
  }'
```

### List Prospects

```bash
curl http://localhost:8000/api/v1/prospects \
  -H "Authorization: Bearer {YOUR_TOKEN}"
```

---

## Step 7: Setup Webhooks (For Production)

### For Local Development (Using Ngrok)

```bash
# Install ngrok
npm install -g ngrok

# Start ngrok tunnel
ngrok http 8000

# Copy the HTTPS URL (e.g., https://abc123.ngrok.io)
```

### Configure Unipile Webhook

1. Go to Unipile Dashboard
2. Navigate to Webhooks settings
3. Add webhook URL: `https://your-ngrok-url.ngrok.io/api/v1/webhooks/unipile`
4. Save

### Test Webhook

```bash
curl -X POST http://localhost:8000/api/v1/webhooks/unipile \
  -H "Content-Type: application/json" \
  -d '{
    "type": "MESSAGE_RECEIVED",
    "account_id": "test",
    "provider": "linkedin",
    "object": {
      "message_id": "test_123",
      "text": "Test message"
    }
  }'
```

---

## Common API Workflows

### 1. Scrape → Enrich → Connect → Message Flow

```bash
# Step 1: Scrape prospects
POST /api/v1/scraper/start
{
  "linkedInAccountId": "uuid",
  "keywords": "VP Sales",
  "limit": 50
}

# Step 2: Enrich a prospect
POST /api/v1/prospects/{prospectId}/enrich

# Step 3: Send connection request
POST /api/v1/connections/send
{
  "linkedInAccountId": "uuid",
  "prospectId": "uuid"
}

# Step 4: (Once connected) Start message sequence
POST /api/v1/sequencer/start
{
  "prospectId": "uuid",
  "useAI": true,
  "tone": "PROFESSIONAL"
}
```

### 2. Bulk Operations

```bash
# Bulk send connections
POST /api/v1/connections/bulk-send
{
  "linkedInAccountId": "uuid",
  "prospectIds": ["uuid1", "uuid2", "uuid3"]
}

# Bulk import prospects
POST /api/v1/prospects/bulk-import
{
  "linkedInAccountId": "uuid",
  "prospects": [
    {
      "firstName": "Alice",
      "lastName": "Johnson",
      "linkedInUrl": "https://linkedin.com/in/alice",
      "company": "Tech Corp"
    }
  ]
}
```

---

## Troubleshooting

### Issue: "Database connection failed"

**Solution:**
```bash
# Check DATABASE_URL in .env
echo $DATABASE_URL

# Test PostgreSQL connection
psql $DATABASE_URL -c "SELECT 1;"

# Verify database exists
npm run prisma:studio
```

---

### Issue: "Redis connection error"

**Solution:**
```bash
# Check if Redis is running
redis-cli ping
# Should return: PONG

# Or check Redis URL
echo $REDIS_URL

# For cloud Redis, ensure firewall allows connections
```

---

### Issue: "Prisma client not found"

**Solution:**
```bash
# Regenerate Prisma client
npm run prisma:generate

# Rebuild project
npm run build
```

---

### Issue: "Unipile API errors"

**Solution:**
```bash
# Verify Unipile credentials
echo $UNIPILE_ACCESS_TOKEN

# Test Unipile connection
curl -X GET https://api.unipile.com:13756/api/v1/accounts \
  -H "X-API-KEY: $UNIPILE_ACCESS_TOKEN"

# Check Unipile dashboard for account status
```

---

### Issue: "Workers not processing jobs"

**Solution:**
```bash
# Check if Redis is running
redis-cli ping

# View Redis keys
redis-cli KEYS "bull:*"

# Restart workers
pkill -f "node dist/workers"
node dist/workers/index.js

# Check worker logs for errors
```

---

### Issue: "OpenAI API rate limits"

**Solution:**
```bash
# Reduce concurrency in enrichment worker
# Edit src/workers/enrichment.worker.ts
# Change: concurrency: 3 -> concurrency: 1

# Add delay between requests in AI service
# Already implemented with 500ms delay

# Consider switching to DeepSeek (cheaper)
# Update .env:
DEEPSEEK_API_KEY="your-key"
DEEPSEEK_BASE_URL="https://api.deepseek.com"
```

---

## Production Deployment Checklist

Before deploying to production:

- [ ] Generate strong JWT secrets
- [ ] Use production PostgreSQL (Neon/Supabase/AWS RDS)
- [ ] Use production Redis (Upstash/Redis Cloud/AWS ElastiCache)
- [ ] Set `NODE_ENV=production`
- [ ] Configure CORS for your frontend domain
- [ ] Setup SSL/TLS certificates
- [ ] Configure Unipile webhook with production URL
- [ ] Setup Stripe webhook with production URL
- [ ] Enable rate limiting
- [ ] Configure logging (Winston/Sentry)
- [ ] Setup database backups
- [ ] Deploy workers separately or as separate containers
- [ ] Monitor queue health and worker status
- [ ] Setup health check monitoring (Uptime Robot, etc.)

---

## Development Tips

### Watch Mode for Auto-Reload

```bash
# Server auto-reloads on file changes
npm run dev
```

### View Database with Prisma Studio

```bash
npm run prisma:studio
# Opens at http://localhost:5555
```

### Format Code

```bash
npm run format
```

### View Queue Dashboard (Optional)

```bash
# Install Bull Board (optional)
npm install @bull-board/express

# Add to server.ts and access at /admin/queues
```

---

## Support & Resources

- **API Documentation**: See `readme.md` for complete API reference
- **Implementation Details**: See `IMPLEMENTATION_SUMMARY.md`
- **Prisma Docs**: https://www.prisma.io/docs
- **Unipile Docs**: https://developer.unipile.com/docs
- **BullMQ Docs**: https://docs.bullmq.io/

---

## What's Next?

Now that your backend is running:

1. ✅ Test all API endpoints with Postman/Insomnia
2. ✅ Connect your LinkedIn account via Unipile
3. ✅ Run a test scraping job
4. ✅ Trigger AI enrichment on prospects
5. ✅ Send test connection requests
6. ✅ Start a message sequence
7. ✅ Monitor webhooks for replies

Then proceed to:
- Build the frontend (React + Tailwind + shadcn/ui)
- Create analytics dashboard
- Implement admin panel
- Setup production deployment
- Add comprehensive testing

---

**Happy coding! 🚀**
