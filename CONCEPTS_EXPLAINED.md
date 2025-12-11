# 📚 Key Concepts Explained: Tenant, Prospect, and Enrichment

This document explains the three core concepts in your LinkedIn Lead Generation SaaS.

---

## 🏢 **TENANT** (Multi-Tenancy)

### What is a Tenant?

A **Tenant** represents a **customer organization** or **company** using your SaaS. It's the foundation of multi-tenancy - allowing multiple companies to use the same application while keeping their data completely separate.

### Real-World Example:
- **Company A** (Acme Corp) signs up → Creates Tenant A
- **Company B** (TechStart Inc) signs up → Creates Tenant B
- Both use the same SaaS, but see only their own data

### Key Features:

**1. Data Isolation**
- Each tenant has its own:
  - Prospects
  - LinkedIn accounts
  - Campaigns
  - Users
  - Messages
  - Usage logs

**2. Billing & Subscription**
```typescript
{
  id: "tenant-uuid",
  name: "Acme Corporation",
  slug: "acme-corp",
  ownerId: "user-uuid",
  
  // Billing
  stripeCustomerId: "cus_xxx",
  stripeSubscriptionId: "sub_xxx",
  subscriptionStatus: "ACTIVE", // TRIALING, ACTIVE, PAST_DUE, CANCELED
  subscriptionTier: "PRO", // FREE, BASIC, PRO, ENTERPRISE
  
  // Usage Limits (based on subscription tier)
  monthlyConnectionLimit: 300,
  monthlyMessageLimit: 1000,
  
  trialEndsAt: "2024-02-01T00:00:00Z"
}
```

**3. Usage Tracking**
- Tracks monthly usage:
  - Connections sent
  - Messages sent
  - AI requests
  - API calls
- Enforces limits based on subscription tier

### Database Schema:
```prisma
model Tenant {
  id       String @id @default(uuid())
  name     String
  slug     String @unique
  
  // Billing
  stripeCustomerId       String?
  subscriptionStatus     SubscriptionStatus @default(TRIALING)
  subscriptionTier       String @default("FREE")
  
  // Limits
  monthlyConnectionLimit Int @default(300)
  monthlyMessageLimit    Int @default(1000)
  
  // Relations
  users            User[]
  prospects        Prospect[]
  campaigns        Campaign[]
  linkedInAccounts LinkedInAccount[]
  usageLogs        UsageLog[]
}
```

### API Example:
```bash
# Get tenant info
GET /api/v1/tenants/me
Authorization: Bearer <token>

# Response
{
  "id": "tenant-123",
  "name": "Acme Corporation",
  "subscriptionTier": "PRO",
  "monthlyConnectionLimit": 500,
  "monthlyMessageLimit": 2000,
  "usage": {
    "connections": 45,
    "messages": 120
  }
}
```

---

## 👤 **PROSPECT** (Lead/Target Person)

### What is a Prospect?

A **Prospect** is a **LinkedIn person** you want to reach out to - your potential customer or lead. They go through a journey from being scraped to eventually replying to your messages.

### Prospect Journey (Status Flow):

```
SCRAPED
  ↓ (AI analyzes profile)
ENRICHED
  ↓ (Send connection request)
CONNECTION_PENDING
  ↓ (They accept)
CONNECTED
  ↓ (Send message 1)
MESSAGE_1_SENT
  ↓ (Wait 3 days, send message 2)
MESSAGE_2_SENT
  ↓ (Wait 7 days, send message 3)
MESSAGE_3_SENT
  ↓ (They reply!)
REPLIED ✅
```

### Prospect Data Structure:

**Basic LinkedIn Info:**
```typescript
{
  id: "prospect-uuid",
  
  // LinkedIn Profile
  linkedInUrl: "https://linkedin.com/in/john-doe",
  linkedInId: "john-doe-123",
  firstName: "John",
  lastName: "Doe",
  fullName: "John Doe",
  headline: "VP of Sales at TechCorp",
  location: "San Francisco, CA",
  company: "TechCorp Inc",
  position: "VP of Sales",
  avatarUrl: "https://...",
  
  // Status
  status: "ENRICHED", // Current stage in journey
  
  // Timestamps
  connectionSentAt: "2024-01-10T10:00:00Z",
  connectionAcceptedAt: "2024-01-12T14:30:00Z",
  lastMessageAt: "2024-01-15T09:00:00Z",
  repliedAt: "2024-01-16T11:00:00Z",
  
  // Associations
  tenantId: "tenant-123",
  campaignId: "campaign-456",
  linkedInAccountId: "linkedin-account-789"
}
```

**After Enrichment (AI-generated):**
```typescript
{
  // ... basic info above ...
  
  // AI Enrichment Data
  profileSummary: "John is a sales leader with 10+ years...",
  painPoints: [
    "Struggling with lead generation",
    "Low conversion rates",
    "Need better CRM integration"
  ],
  interests: [
    "Sales automation",
    "CRM tools",
    "Lead generation"
  ],
  enrichedAt: "2024-01-10T10:05:00Z"
}
```

### Where Prospects Come From:

1. **Sales Navigator Scraping** (Automated)
   - Scraper finds prospects based on filters
   - Creates prospects with status `SCRAPED`

2. **Manual Import** (CSV/Manual Entry)
   - User uploads CSV or manually adds
   - Creates prospects with status `SCRAPED`

3. **API Import**
   - External system sends prospect data
   - Creates prospects programmatically

### Database Schema:
```prisma
model Prospect {
  id String @id @default(uuid())
  
  // LinkedIn Profile
  linkedInUrl String @unique
  linkedInId  String? @unique
  firstName   String
  lastName    String
  fullName    String
  headline    String?
  company     String?
  position    String?
  avatarUrl   String?
  
  // AI Enrichment
  profileSummary String? @db.Text
  painPoints     String[]
  interests      String[]
  enrichedAt     DateTime?
  
  // Status
  status ProspectStatus @default(SCRAPED)
  
  // Relations
  tenantId String
  tenant   Tenant
  campaignId String?
  campaign Campaign?
  linkedInAccountId String
  linkedInAccount LinkedInAccount
  
  // Messages & Conversations
  messages      Message[]
  conversations Conversation[]
}
```

### API Examples:
```bash
# List all prospects
GET /api/v1/prospects?status=ENRICHED&page=1&limit=20

# Get single prospect
GET /api/v1/prospects/:id

# Create prospect manually
POST /api/v1/prospects
{
  "linkedInUrl": "https://linkedin.com/in/john-doe",
  "firstName": "John",
  "lastName": "Doe",
  "company": "TechCorp",
  "position": "VP of Sales"
}

# Get prospect statistics
GET /api/v1/prospects/stats
```

---

## 🤖 **ENRICHMENT** (AI-Powered Profile Analysis)

### What is Enrichment?

**Enrichment** is the process of using **AI (OpenAI/DeepSeek)** to analyze a prospect's LinkedIn profile and generate:
- A personalized profile summary
- Pain points (what challenges they might have)
- Interests (what they care about)

This data is then used to generate **personalized messages** that resonate with the prospect.

### Why Enrichment?

**Before Enrichment:**
```
Prospect: John Doe, VP of Sales at TechCorp
Status: SCRAPED (just basic LinkedIn data)
```

**After Enrichment:**
```
Prospect: John Doe, VP of Sales at TechCorp
Status: ENRICHED

Profile Summary: "John is a sales leader with 10+ years 
experience, focused on scaling sales teams and improving 
conversion rates..."

Pain Points:
- Struggling with lead generation
- Low conversion rates
- Need better CRM integration

Interests:
- Sales automation
- CRM tools
- Lead generation strategies
```

Now you can write personalized messages like:
> "Hi John, I noticed you're focused on scaling your sales team. 
> Many VPs of Sales struggle with lead generation - I'd love to 
> share how we've helped similar companies increase conversion 
> rates by 40%..."

### How Enrichment Works:

**1. Trigger Enrichment:**
```bash
POST /api/v1/enrichment/enrich
{
  "prospectId": "prospect-uuid"
}
```

**2. Process Flow:**
```
User Request
  ↓
Enrichment Queue (BullMQ)
  ↓
Enrichment Worker
  ↓
AI Service (OpenAI)
  ↓
Parse AI Response
  ↓
Update Prospect in Database
  ↓
Status: SCRAPED → ENRICHED
```

**3. AI Analysis:**
- Takes prospect's LinkedIn data:
  - Name, headline, company, position, location
- Sends to OpenAI with prompt:
  ```
  "Analyze this LinkedIn profile and identify:
  1. A brief professional summary
  2. Potential pain points (business challenges)
  3. Interests and priorities"
  ```

**4. Result Stored:**
```typescript
{
  profileSummary: "AI-generated summary...",
  painPoints: ["pain point 1", "pain point 2"],
  interests: ["interest 1", "interest 2"],
  enrichedAt: "2024-01-10T10:05:00Z",
  status: "ENRICHED" // Changed from SCRAPED
}
```

### Enrichment Service:

```typescript
// Enrichment Service wraps AI Service
class EnrichmentService {
  // Enrich single prospect
  async enrichProspect(prospectId: string, tenantId: string) {
    return await aiService.analyzeProfile(prospectId, tenantId);
  }
  
  // Batch enrich multiple prospects
  async batchEnrich(prospectIds: string[], tenantId: string) {
    return await aiService.batchAnalyzeProfiles(prospectIds, tenantId);
  }
}
```

### API Examples:

```bash
# Enrich a single prospect
POST /api/v1/enrichment/enrich
{
  "prospectId": "prospect-uuid"
}

# Response
{
  "success": true,
  "data": {
    "jobId": "job-123",
    "prospectId": "prospect-uuid",
    "status": "queued",
    "message": "Enrichment job queued"
  }
}

# Batch enrich multiple prospects
POST /api/v1/enrichment/batch
{
  "prospectIds": ["prospect-1", "prospect-2", "prospect-3"]
}
```

### When Enrichment Happens:

1. **Automatically** - After scraping (if enabled)
2. **Manually** - User clicks "Enrich" button
3. **Bulk** - User selects multiple prospects and enriches all

### Cost Consideration:

- Each enrichment = 1 AI API call
- Counts against tenant's `AI_REQUEST` usage limit
- Logged in `UsageLog` table

---

## 🔄 How They Work Together

### Complete Flow:

```
1. USER (belongs to TENANT)
   ↓
2. Connects LinkedIn Account (LinkedInAccount belongs to TENANT)
   ↓
3. Creates Campaign (Campaign belongs to TENANT)
   ↓
4. Scrapes Prospects (Prospect belongs to TENANT + Campaign)
   ↓
5. Enriches Prospects (AI analyzes, updates Prospect)
   ↓
6. Sends Connection Requests (via LinkedInAccount)
   ↓
7. Prospects Accept (webhook updates Prospect status)
   ↓
8. Sends Messages (Message belongs to Prospect)
   ↓
9. Prospect Replies (webhook updates Prospect to REPLIED)
```

### Example Scenario:

**Tenant:** "Acme Corporation"
- **Subscription:** PRO tier
- **Limits:** 500 connections/month, 2000 messages/month

**Campaign:** "Q1 Sales Outreach"
- **LinkedIn Account:** John's LinkedIn (connected via Unipile)
- **Target:** VPs of Sales in SaaS companies

**Prospects:**
1. **Jane Smith** (VP Sales at TechCorp)
   - Status: `SCRAPED` → `ENRICHED` → `CONNECTION_PENDING` → `CONNECTED` → `MESSAGE_1_SENT` → `REPLIED` ✅

2. **Bob Johnson** (VP Sales at StartupXYZ)
   - Status: `SCRAPED` → `ENRICHED` → `CONNECTION_PENDING` (waiting for acceptance)

**Enrichment:**
- Jane's profile analyzed → Pain points identified → Personalized message generated
- Bob's profile analyzed → Interests identified → Customized follow-up message

---

## 📊 Summary Table

| Concept | What It Is | Purpose | Key Fields |
|---------|-----------|---------|------------|
| **Tenant** | Customer organization | Multi-tenancy, billing, limits | `id`, `name`, `subscriptionTier`, `monthlyConnectionLimit` |
| **Prospect** | LinkedIn lead/person | Target for outreach | `linkedInUrl`, `status`, `profileSummary`, `painPoints` |
| **Enrichment** | AI analysis process | Generate insights for personalization | `profileSummary`, `painPoints`, `interests` |

---

## 🎯 Key Takeaways

1. **Tenant** = Your customer (company/organization)
2. **Prospect** = Their target (LinkedIn person to reach out to)
3. **Enrichment** = AI analysis to personalize messages

All three work together to create a complete LinkedIn lead generation workflow!
