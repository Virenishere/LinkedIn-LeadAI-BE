# LinkedIn Lead Generation SaaS - Backend

> **Full Ownership MVP** — A complete, self-contained SaaS that runs all automation workflows natively (scrape → connect → enrich → message → reply listener).

## 📋 Table of Contents

- [Overview](#overview)
- [Tech Stack](#tech-stack)
- [5-Week Build Plan](#5-week-build-plan)
- [Project Structure](#project-structure)
- [Database Schema](#database-schema)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [API Routes](#api-routes)
- [Development Workflow](#development-workflow)
- [Deployment](#deployment)

---

## 🎯 Overview

This backend powers a LinkedIn automation SaaS that:
- ✅ Runs all automation workflows natively (no n8n dependency)
- ✅ Scrapes LinkedIn Sales Navigator
- ✅ Sends connection requests with rate limiting
- ✅ AI-powered profile analysis and message generation
- ✅ Automated follow-up sequences (Message 1-3)
- ✅ Reply detection via webhooks
- ✅ Multi-tenant authentication with RBAC
- ✅ Stripe billing integration

---

## 🛠️ Tech Stack

| Layer | Technology |
|-------|-----------|
| **Runtime** | Node.js v20+ |
| **Framework** | Express.js |
| **Database** | PostgreSQL (Neon/Supabase/Aiven) |
| **ORM** | Prisma |
| **Queue System** | BullMQ + Redis |
| **AI** | OpenAI / DeepSeek |
| **LinkedIn Integration** | Unipile API |
| **Payments** | Stripe |
| **WebSockets** | Socket.io |
| **Validation** | Zod |
| **Auth** | JWT (Access + Refresh Tokens) |

---

## 📅 5-Week Build Plan

| Week | Focus | Status |
|------|-------|--------|
| **Week 1** | Core Backend & DB Foundation | 🟡 In Progress |
| **Week 2** | Automation Engine I (Scraper, Connection, Sync) | ⬜ Pending |
| **Week 3** | Automation Engine II + AI (Messages, Sequencer, Webhook) | ⬜ Pending |
| **Week 4** | Frontend UI & Dashboards | ⬜ Pending |
| **Week 5** | Billing, Admin, Testing & Deployment | ⬜ Pending |

---

## 📁 Project Structure

```
backend/
├── src/
│   ├── config/                      # Configuration files
│   │   ├── unipile.ts              # Unipile SDK client
│   │   ├── openai.ts               # OpenAI client
│   │   ├── stripe.ts               # Stripe client
│   │   ├── redis.ts                # Redis/BullMQ config
│   │   └── socket.ts               # Socket.io config
│   │
│   ├── db/
│   │   └── prisma/
│   │       ├── schema.prisma       # Complete Prisma schema
│   │       ├── client.ts           # Prisma client instance
│   │       ├── seed.ts             # Database seeding
│   │       └── migrations/         # Database migrations
│   │
│   ├── middlewares/                 # Express middlewares
│   │   ├── auth.middleware.ts      # JWT verification
│   │   ├── rbac.middleware.ts      # Role-based access control
│   │   ├── validate.middleware.ts  # Zod validation
│   │   ├── rateLimit.middleware.ts # Rate limiting
│   │   ├── error.middleware.ts     # Global error handler
│   │   └── tenant.middleware.ts    # Multi-tenancy context
│   │
│   ├── modules/                     # Feature modules
│   │   │
│   │   ├── auth/                   # Authentication & User Management
│   │   │   ├── admin/
│   │   │   │   ├── admin.controller.ts
│   │   │   │   ├── admin.service.ts
│   │   │   │   ├── admin.routes.ts
│   │   │   │   └── admin.validation.ts
│   │   │   └── user/
│   │   │       ├── user.controller.ts
│   │   │       ├── user.service.ts
│   │   │       ├── user.routes.ts
│   │   │       └── user.validation.ts
│   │   │
│   │   ├── tenants/                # Multi-tenancy management
│   │   │   ├── tenant.controller.ts
│   │   │   ├── tenant.service.ts
│   │   │   ├── tenant.routes.ts
│   │   │   └── tenant.validation.ts
│   │   │
│   │   ├── prospects/              # Prospect management (Week 2)
│   │   │   ├── prospect.controller.ts
│   │   │   ├── prospect.service.ts
│   │   │   ├── prospect.routes.ts
│   │   │   └── prospect.validation.ts
│   │   │
│   │   ├── scraper/                # Sales Navigator scraper (Week 2)
│   │   │   ├── scraper.controller.ts
│   │   │   ├── scraper.service.ts
│   │   │   ├── scraper.routes.ts
│   │   │   ├── scraper.worker.ts   # BullMQ worker
│   │   │   └── scraper.validation.ts
│   │   │
│   │   ├── connections/            # Connection request workflow (Week 2)
│   │   │   ├── connection.controller.ts
│   │   │   ├── connection.service.ts
│   │   │   ├── connection.routes.ts
│   │   │   ├── connection.worker.ts # BullMQ worker
│   │   │   └── connection.validation.ts
│   │   │
│   │   ├── enrichment/             # Prospect enrichment (Week 2)
│   │   │   ├── enrichment.controller.ts
│   │   │   ├── enrichment.service.ts
│   │   │   ├── enrichment.routes.ts
│   │   │   └── enrichment.worker.ts
│   │   │
│   │   ├── ai/                     # AI services (Week 3)
│   │   │   ├── ai.controller.ts
│   │   │   ├── ai.service.ts
│   │   │   ├── ai.routes.ts
│   │   │   ├── prompts/            # Prompt templates
│   │   │   │   ├── profile-analysis.ts
│   │   │   │   ├── message-1.ts
│   │   │   │   ├── message-2.ts
│   │   │   │   └── message-3.ts
│   │   │   └── ai.validation.ts
│   │   │
│   │   ├── messages/               # Message management (Week 3)
│   │   │   ├── message.controller.ts
│   │   │   ├── message.service.ts
│   │   │   ├── message.routes.ts
│   │   │   └── message.validation.ts
│   │   │
│   │   ├── sequencer/              # Message sequencing (Week 3)
│   │   │   ├── sequencer.controller.ts
│   │   │   ├── sequencer.service.ts
│   │   │   ├── sequencer.routes.ts
│   │   │   ├── sequencer.worker.ts # Follow-up automation
│   │   │   └── sequencer.validation.ts
│   │   │
│   │   ├── conversations/          # Conversation threads (Week 3)
│   │   │   ├── conversation.controller.ts
│   │   │   ├── conversation.service.ts
│   │   │   ├── conversation.routes.ts
│   │   │   └── conversation.validation.ts
│   │   │
│   │   ├── webhooks/               # Webhook listeners (Week 3)
│   │   │   ├── unipile.controller.ts # Unipile webhook handler
│   │   │   ├── unipile.service.ts
│   │   │   ├── stripe.controller.ts  # Stripe webhook handler
│   │   │   ├── webhook.routes.ts
│   │   │   └── webhook.validation.ts
│   │   │
│   │   ├── linkedin/               # LinkedIn/Unipile integration
│   │   │   ├── linkedin.controller.ts
│   │   │   ├── linkedin.service.ts
│   │   │   ├── linkedin.routes.ts
│   │   │   └── linkedin.validation.ts
│   │   │
│   │   ├── analytics/              # Analytics & reporting (Week 4)
│   │   │   ├── analytics.controller.ts
│   │   │   ├── analytics.service.ts
│   │   │   ├── analytics.routes.ts
│   │   │   └── analytics.validation.ts
│   │   │
│   │   ├── billing/                # Stripe billing (Week 5)
│   │   │   ├── billing.controller.ts
│   │   │   ├── billing.service.ts
│   │   │   ├── billing.routes.ts
│   │   │   └── billing.validation.ts
│   │   │
│   │   └── admin/                  # Admin panel (Week 5)
│   │       ├── admin-panel.controller.ts
│   │       ├── admin-panel.service.ts
│   │       ├── admin-panel.routes.ts
│   │       └── admin-panel.validation.ts
│   │
│   ├── queues/                     # BullMQ queue definitions
│   │   ├── scraper.queue.ts       # Scraping queue
│   │   ├── connection.queue.ts    # Connection request queue
│   │   ├── enrichment.queue.ts    # Enrichment queue
│   │   ├── message.queue.ts       # Message sending queue
│   │   ├── sequencer.queue.ts     # Follow-up sequencer queue
│   │   └── index.ts               # Queue registry
│   │
│   ├── workers/                    # BullMQ workers (separate processes)
│   │   ├── scraper.worker.ts
│   │   ├── connection.worker.ts
│   │   ├── enrichment.worker.ts
│   │   ├── message.worker.ts
│   │   ├── sequencer.worker.ts
│   │   └── index.ts               # Worker registry
│   │
│   ├── crons/                      # Scheduled tasks
│   │   ├── sync-accepted-connections.ts
│   │   ├── cleanup-old-webhooks.ts
│   │   ├── update-usage-limits.ts
│   │   └── index.ts
│   │
│   ├── routes/                     # Route aggregation
│   │   ├── index.ts               # Main router (all routes)
│   │   ├── v1/                    # API versioning
│   │   │   ├── auth.routes.ts
│   │   │   ├── prospects.routes.ts
│   │   │   ├── messages.routes.ts
│   │   │   ├── analytics.routes.ts
│   │   │   └── index.ts
│   │   └── webhooks.routes.ts     # Webhook routes (no auth)
│   │
│   ├── services/                   # Shared business logic
│   │   ├── email.service.ts       # Email sending (SES)
│   │   ├── storage.service.ts     # File storage (S3)
│   │   ├── notification.service.ts # WebSocket notifications
│   │   └── cache.service.ts       # Redis caching
│   │
│   ├── utils/                      # Utility functions
│   │   ├── auth.ts                # JWT helpers
│   │   ├── crypto.ts              # Encryption/hashing
│   │   ├── date.ts                # Date utilities
│   │   ├── logger.ts              # Winston logger
│   │   ├── errors.ts              # Custom error classes
│   │   ├── constants.ts           # App constants
│   │   └── helpers.ts             # General helpers
│   │
│   ├── types/                      # TypeScript types
│   │   ├── express.d.ts           # Express type extensions
│   │   ├── prospect.types.ts
│   │   ├── message.types.ts
│   │   ├── webhook.types.ts
│   │   └── index.ts
│   │
│   ├── validators/                 # Zod schemas (shared)
│   │   ├── common.validator.ts
│   │   ├── prospect.validator.ts
│   │   ├── message.validator.ts
│   │   └── index.ts
│   │
│   ├── tests/                      # Test files
│   │   ├── unit/
│   │   ├── integration/
│   │   ├── e2e/
│   │   └── helpers/
│   │
│   └── index.ts                    # Entry point & Express app setup
│
├── certificates/                   # SSL certificates
│   └── ca-certificate.crt
│
├── docker-compose.yml             # Local dev setup (Redis, Postgres)
├── Dockerfile                     # Production container
├── .env                           # Environment variables
├── .env.example                   # Environment template
├── .gitignore
├── .prettierrc
├── .prettierignore
├── .eslintrc.js
├── tsconfig.json
├── package.json
└── README.md
```

---

## 🗄️ Database Schema

### Complete Prisma Schema Structure

```prisma
// Week 1: Core Auth & Multi-Tenancy
model Tenant {
  id                String   @id @default(uuid())
  name              String
  slug              String   @unique
  ownerId           String
  
  // Billing
  stripeCustomerId       String?  @unique
  stripeSubscriptionId   String?  @unique
  subscriptionStatus     SubscriptionStatus @default(TRIALING)
  subscriptionTier       String   @default("FREE")
  trialEndsAt           DateTime?
  
  // Limits
  monthlyConnectionLimit Int      @default(300)
  monthlyMessageLimit    Int      @default(1000)
  
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  
  users             User[]
  prospects         Prospect[]
  campaigns         Campaign[]
  linkedInAccounts  LinkedInAccount[]
  usageLogs         UsageLog[]
}

model User {
  id            String   @id @default(uuid())
  email         String   @unique
  password      String?
  phone         String?
  firstName     String?
  lastName      String?
  role          UserRole @default(OPERATOR)
  
  tenantId      String
  tenant        Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  
  isVerified         Boolean   @default(false)
  signupToken        String?
  signupTokenExpires DateTime?
  
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  
  refreshTokens RefreshToken[]
  
  @@index([tenantId])
  @@index([email])
}

model Admin {
  id        String   @id @default(uuid())
  email     String   @unique
  password  String
  name      String?
  role      String   @default("SUPER_ADMIN")
  
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}

model RefreshToken {
  id        String   @id @default(uuid())
  tokenHash String
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  userId    String
  expiresAt DateTime
  createdAt DateTime @default(now())
  
  @@index([userId])
  @@index([tokenHash])
}

// Week 1-2: LinkedIn Integration
model LinkedInAccount {
  id              String   @id @default(uuid())
  unipileId       String   @unique
  unipileToken    String?  // Encrypted
  profileName     String?
  profileUrl      String?
  avatarUrl       String?
  
  tenantId        String
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  
  isActive        Boolean  @default(true)
  lastSyncAt      DateTime?
  
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  prospects       Prospect[]
  messages        Message[]
  
  @@index([tenantId])
  @@index([unipileId])
}

// Week 2: Prospect Management
model Prospect {
  id                  String   @id @default(uuid())
  
  // LinkedIn Profile Data
  linkedInUrl         String   @unique
  linkedInId          String?  @unique
  firstName           String
  lastName            String
  fullName            String
  headline            String?
  location            String?
  company             String?
  position            String?
  avatarUrl           String?
  
  // Enrichment Data (AI-generated)
  profileSummary      String?  @db.Text
  painPoints          String[] // Array of pain points
  interests           String[]
  enrichedAt          DateTime?
  
  // Connection Status
  status              ProspectStatus @default(SCRAPED)
  connectionSentAt    DateTime?
  connectionAcceptedAt DateTime?
  lastMessageAt       DateTime?
  repliedAt           DateTime?
  
  // Campaign Association
  tenantId            String
  tenant              Tenant    @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  
  campaignId          String?
  campaign            Campaign? @relation(fields: [campaignId], references: [id])
  
  linkedInAccountId   String
  linkedInAccount     LinkedInAccount @relation(fields: [linkedInAccountId], references: [id])
  
  // Metadata
  source              String?   // "SALES_NAVIGATOR" | "MANUAL"
  tags                String[]
  notes               String?   @db.Text
  
  createdAt           DateTime  @default(now())
  updatedAt           DateTime  @updatedAt
  
  messages            Message[]
  conversations       Conversation[]
  
  @@index([tenantId])
  @@index([campaignId])
  @@index([status])
  @@index([linkedInAccountId])
}

// Week 2-3: Campaign Management
model Campaign {
  id                  String   @id @default(uuid())
  name                String
  description         String?  @db.Text
  
  tenantId            String
  tenant              Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  
  status              CampaignStatus @default(DRAFT)
  
  // Connection Settings
  dailyConnectionLimit    Int @default(15)
  connectionDelayMin      Int @default(180)  // 3 min
  connectionDelayMax      Int @default(300)  // 5 min
  
  // Message Settings
  messageSequenceEnabled  Boolean @default(true)
  message1DelayDays       Int @default(0)
  message2DelayDays       Int @default(3)
  message3DelayDays       Int @default(7)
  
  createdAt           DateTime  @default(now())
  updatedAt           DateTime  @updatedAt
  
  prospects           Prospect[]
  messageTemplates    MessageTemplate[]
  
  @@index([tenantId])
  @@index([status])
}

// Week 3: Message Templates (AI-generated)
model MessageTemplate {
  id          String   @id @default(uuid())
  
  campaignId  String
  campaign    Campaign @relation(fields: [campaignId], references: [id], onDelete: Cascade)
  
  sequence    Int      // 1, 2, 3
  subject     String?
  body        String   @db.Text
  
  // AI Prompt Settings
  tone        String   @default("PROFESSIONAL") // CASUAL, PROFESSIONAL, FRIENDLY
  useAI       Boolean  @default(true)
  
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  
  messages    Message[]
  
  @@index([campaignId])
  @@unique([campaignId, sequence])
}

// Week 3: Messages (sent/scheduled)
model Message {
  id                  String   @id @default(uuid())
  
  prospectId          String
  prospect            Prospect @relation(fields: [prospectId], references: [id], onDelete: Cascade)
  
  linkedInAccountId   String
  linkedInAccount     LinkedInAccount @relation(fields: [linkedInAccountId], references: [id])
  
  templateId          String?
  template            MessageTemplate? @relation(fields: [templateId], references: [id])
  
  conversationId      String?
  conversation        Conversation? @relation(fields: [conversationId], references: [id])
  
  // Message Content
  subject             String?
  body                String   @db.Text
  sequence            Int      // 1, 2, 3
  
  // Status
  status              MessageStatus @default(PENDING)
  scheduledFor        DateTime
  sentAt              DateTime?
  deliveredAt         DateTime?
  readAt              DateTime?
  errorMessage        String?
  
  // Unipile Reference
  unipileMessageId    String?  @unique
  
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  
  @@index([prospectId])
  @@index([linkedInAccountId])
  @@index([status])
  @@index([scheduledFor])
}

// Week 3: Conversations (thread tracking)
model Conversation {
  id                  String   @id @default(uuid())
  
  prospectId          String
  prospect            Prospect @relation(fields: [prospectId], references: [id], onDelete: Cascade)
  
  unipileThreadId     String   @unique
  
  status              ConversationStatus @default(ACTIVE)
  lastMessageAt       DateTime
  prospectRepliedAt   DateTime?
  
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  
  messages            Message[]
  
  @@index([prospectId])
  @@index([status])
}

// Week 3: Webhook Events
model WebhookEvent {
  id          String   @id @default(uuid())
  source      String   // "UNIPILE" | "STRIPE"
  type        String   // "message.received", "charge.succeeded"
  payload     Json
  processed   Boolean  @default(false)
  processedAt DateTime?
  errorMessage String?
  
  createdAt   DateTime @default(now())
  
  @@index([type])
  @@index([processed])
  @@index([source])
}

// Week 5: Usage Tracking
model UsageLog {
  id               String   @id @default(uuid())
  
  tenantId         String
  tenant           Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  
  resourceType     String   // "CONNECTION", "MESSAGE", "API_CALL"
  count            Int      @default(1)
  month            String   // "2025-01"
  
  createdAt        DateTime @default(now())
  
  @@index([tenantId, month])
  @@unique([tenantId, resourceType, month])
}

// Week 5: Audit Logs
model AuditLog {
  id          String   @id @default(uuid())
  userId      String?
  tenantId    String?
  action      String   // "USER_LOGIN", "PROSPECT_CREATED", "MESSAGE_SENT"
  resource    String?  // "User:123", "Prospect:456"
  metadata    Json?
  ipAddress   String?
  userAgent   String?
  
  createdAt   DateTime @default(now())
  
  @@index([userId])
  @@index([tenantId])
  @@index([action])
}

// Enums
enum UserRole {
  OWNER
  ADMIN
  OPERATOR
}

enum SubscriptionStatus {
  TRIALING
  ACTIVE
  PAST_DUE
  CANCELED
  UNPAID
}

enum ProspectStatus {
  SCRAPED
  ENRICHED
  CONNECTION_PENDING
  CONNECTED
  MESSAGE_1_SENT
  MESSAGE_2_SENT
  MESSAGE_3_SENT
  REPLIED
  NOT_INTERESTED
  BOUNCED
}

enum CampaignStatus {
  DRAFT
  ACTIVE
  PAUSED
  COMPLETED
  ARCHIVED
}

enum MessageStatus {
  PENDING
  SCHEDULED
  SENDING
  SENT
  DELIVERED
  READ
  FAILED
  CANCELLED
}

enum ConversationStatus {
  ACTIVE
  REPLIED
  CLOSED
}
```

---

## 🚀 Getting Started

### Prerequisites

- Node.js v20+ and npm/pnpm
- PostgreSQL database (local or cloud)
- Redis server (for BullMQ)
- Unipile API account
- OpenAI API key
- Stripe account (test mode)

### Installation

```bash
# Clone the repository
git clone <your-repo-url>
cd backend

# Install dependencies
npm install

# Setup environment variables
cp .env.example .env
# Edit .env with your credentials

# Generate Prisma client
npm run prisma:generate

# Run database migrations
npm run prisma:migrate

# (Optional) Seed the database
npm run prisma:seed

# Start development server
npm run dev
```

### Running with Docker Compose

```bash
# Start PostgreSQL + Redis locally
docker-compose up -d

# Run migrations
npm run prisma:migrate

# Start dev server
npm run dev
```

---

## 🔐 Environment Variables

Create a `.env` file in the root directory:

```bash
# Database
DATABASE_URL="postgresql://user:password@localhost:5432/linkedin_saas?schema=public"

# Redis (BullMQ)
REDIS_URL="redis://localhost:6379"

# JWT
JWT_ACCESS_TOKEN_SECRET="your-super-secret-access-key-change-this"
JWT_REFRESH_TOKEN_SECRET="your-super-secret-refresh-key-change-this"
ACCESS_TOKEN_EXPIRES_IN="15m"
REFRESH_TOKEN_EXPIRES_IN="7d"

# Server
PORT=8000
NODE_ENV="development"
API_BASE_URL="http://localhost:8000"

# Unipile (LinkedIn Integration)
UNIPILE_DSN="https://api.unipile.com:13756"
UNIPILE_ACCESS_TOKEN="your-unipile-access-token"

# OpenAI / DeepSeek
OPENAI_API_KEY="sk-..."
OPENAI_MODEL="gpt-4o-mini"
# OR for DeepSeek:
# DEEPSEEK_API_KEY="your-deepseek-key"
# DEEPSEEK_BASE_URL="https://api.deepseek.com"

# AWS SES (Email)
AWS_SES_ACCESS_KEY="AKIA..."
AWS_SES_SECRET_KEY="..."
AWS_SES_REGION="us-east-1"
EMAIL_FROM="noreply@yourdomain.com"

# Stripe
STRIPE_SECRET_KEY="sk_test_..."
STRIPE_WEBHOOK_SECRET="whsec_..."
STRIPE_PRICE_ID_FREE="price_..."
STRIPE_PRICE_ID_PRO="price_..."
STRIPE_PRICE_ID_ENTERPRISE="price_..."

# Ngrok (for local webhook testing)
NGROK_AUTH_TOKEN="your-ngrok-token"
```

---

## 🛣️ API Routes & Endpoints

### Base URL
```
Development: http://localhost:8000/api/v1
Production: https://your-domain.com/api/v1
```

---

## 📚 Complete API Documentation

### 🔐 Authentication

All protected routes require JWT token in Authorization header:
```bash
Authorization: Bearer <access_token>
```

#### **POST /auth/user/register**
Register a new user and tenant

**Request:**
```json
{
  "email": "user@example.com",
  "password": "SecurePass123!",
  "firstName": "John",
  "lastName": "Doe",
  "tenantName": "Acme Inc"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "user": { "id": "uuid", "email": "user@example.com" },
    "tenant": { "id": "uuid", "name": "Acme Inc" },
    "accessToken": "eyJ...",
    "refreshToken": "eyJ..."
  }
}
```

---

#### **POST /auth/user/login**
User login

**Request:**
```json
{
  "email": "user@example.com",
  "password": "SecurePass123!"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "user": { "id": "uuid", "email": "user@example.com", "role": "OWNER" },
    "accessToken": "eyJ...",
    "refreshToken": "eyJ..."
  }
}
```

---

#### **POST /auth/user/refresh**
Refresh access token

**Request:**
```json
{
  "refreshToken": "eyJ..."
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "accessToken": "eyJ...",
    "refreshToken": "eyJ..."
  }
}
```

---

#### **POST /auth/user/logout**
Logout user (invalidates refresh token)

**Headers:** `Authorization: Bearer <token>`

**Response:**
```json
{
  "success": true,
  "message": "Logged out successfully"
}
```

---

### 🔗 LinkedIn Integration (Unipile)

#### **POST /unipile/connect**
Connect LinkedIn account via Unipile

**Headers:** `Authorization: Bearer <token>`

**Request:**
```json
{
  "username": "linkedin@email.com",
  "password": "LinkedInPass123"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "accountId": "unipile_account_id",
    "linkedInAccount": {
      "id": "uuid",
      "unipileId": "unipile_account_id",
      "profileName": "linkedin@email.com",
      "isActive": true
    }
  }
}
```

**Purpose:** Connects a LinkedIn account through Unipile's API for automation. The account_id is stored securely and used for all LinkedIn operations.

---

#### **GET /unipile/accounts**
Get all LinkedIn accounts for tenant

**Headers:** `Authorization: Bearer <token>`

**Response:**
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "unipileId": "unipile_id",
      "profileName": "John Doe",
      "isActive": true,
      "status": "OK",
      "lastSyncAt": "2025-01-15T10:00:00Z"
    }
  ]
}
```

---

### 👤 Prospect Management

#### **GET /prospects**
List prospects with filters and pagination

**Headers:** `Authorization: Bearer <token>`

**Query Parameters:**
- `status` - Filter by status (SCRAPED, ENRICHED, CONNECTION_PENDING, CONNECTED, MESSAGE_1_SENT, MESSAGE_2_SENT, MESSAGE_3_SENT, REPLIED, NOT_INTERESTED, BOUNCED)
- `campaignId` - Filter by campaign
- `search` - Search by name, company, or position
- `page` - Page number (default: 1)
- `limit` - Items per page (default: 20)

**Example:** `GET /prospects?status=CONNECTED&page=1&limit=20`

**Response:**
```json
{
  "success": true,
  "data": {
    "prospects": [
      {
        "id": "uuid",
        "fullName": "Jane Smith",
        "company": "Tech Corp",
        "position": "VP of Sales",
        "status": "CONNECTED",
        "linkedInUrl": "https://linkedin.com/in/janesmith",
        "connectionAcceptedAt": "2025-01-14T15:30:00Z",
        "campaign": { "id": "uuid", "name": "Q1 Outreach" }
      }
    ],
    "pagination": {
      "page": 1,
      "limit": 20,
      "total": 150,
      "totalPages": 8
    }
  }
}
```

**Purpose:** Main CRM view showing all prospects with their current status in the automation funnel.

---

#### **GET /prospects/:id**
Get single prospect with full details

**Headers:** `Authorization: Bearer <token>`

**Response:**
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "fullName": "Jane Smith",
    "firstName": "Jane",
    "lastName": "Smith",
    "headline": "VP of Sales at Tech Corp",
    "company": "Tech Corp",
    "position": "VP of Sales",
    "location": "San Francisco, CA",
    "linkedInUrl": "https://linkedin.com/in/janesmith",
    "status": "MESSAGE_1_SENT",
    "profileSummary": "AI-generated summary...",
    "painPoints": ["Scaling challenges", "Lead generation"],
    "interests": ["SaaS growth", "Sales automation"],
    "enrichedAt": "2025-01-14T10:00:00Z",
    "messages": [
      {
        "id": "uuid",
        "sequence": 1,
        "body": "Hi Jane, thanks for connecting!",
        "status": "SENT",
        "sentAt": "2025-01-14T16:00:00Z"
      }
    ],
    "conversations": []
  }
}
```

---

#### **POST /prospects**
Create prospect manually

**Headers:** `Authorization: Bearer <token>`

**Request:**
```json
{
  "linkedInAccountId": "uuid",
  "firstName": "John",
  "lastName": "Doe",
  "linkedInUrl": "https://linkedin.com/in/johndoe",
  "company": "Startup Inc",
  "position": "CEO",
  "headline": "CEO & Founder at Startup Inc",
  "location": "New York, NY",
  "campaignId": "uuid" // optional
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "fullName": "John Doe",
    "status": "SCRAPED"
  }
}
```

---

#### **PATCH /prospects/:id**
Update prospect

**Headers:** `Authorization: Bearer <token>`

**Request:**
```json
{
  "notes": "Follow up next week",
  "tags": ["high-priority", "enterprise"],
  "status": "NOT_INTERESTED"
}
```

---

#### **DELETE /prospects/:id**
Delete prospect

**Headers:** `Authorization: Bearer <token>`

**Response:**
```json
{
  "success": true,
  "message": "Prospect deleted"
}
```

---

#### **POST /prospects/:id/enrich**
Trigger AI enrichment for prospect

**Headers:** `Authorization: Bearer <token>`

**Response:**
```json
{
  "success": true,
  "data": {
    "jobId": "job_uuid",
    "prospectId": "uuid",
    "status": "queued",
    "message": "Enrichment job queued"
  }
}
```

**Purpose:** Uses OpenAI to analyze the prospect's LinkedIn profile and generate pain points, interests, and a professional summary for personalized outreach.

---

#### **POST /prospects/bulk-import**
Bulk import prospects from CSV

**Headers:** `Authorization: Bearer <token>`

**Request:**
```json
{
  "linkedInAccountId": "uuid",
  "prospects": [
    {
      "firstName": "Alice",
      "lastName": "Johnson",
      "linkedInUrl": "https://linkedin.com/in/alice",
      "company": "Corp A",
      "position": "Director"
    }
  ]
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "created": 48,
    "failed": 2,
    "errors": [
      { "prospect": {...}, "error": "Duplicate LinkedIn URL" }
    ]
  }
}
```

---

### 🔍 Sales Navigator Scraper

#### **POST /scraper/start**
Start Sales Navigator scraping job

**Headers:** `Authorization: Bearer <token>`

**Request:**
```json
{
  "linkedInAccountId": "uuid",
  "keywords": "VP Sales SaaS",
  "location": "San Francisco Bay Area",
  "limit": 50,
  "campaignId": "uuid" // optional
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "jobId": "job_12345",
    "status": "queued",
    "message": "Scraping job started"
  }
}
```

**Purpose:** Initiates automated LinkedIn Sales Navigator search to find prospects matching criteria. Results are automatically deduplicated and stored in the database.

---

#### **GET /scraper/status/:jobId**
Get scraping job status

**Headers:** `Authorization: Bearer <token>`

**Response:**
```json
{
  "success": true,
  "data": {
    "jobId": "job_12345",
    "status": "completed",
    "progress": 100,
    "result": {
      "totalScraped": 50,
      "newProspects": 48,
      "duplicates": 2
    }
  }
}
```

---

#### **GET /scraper/history**
Get scraping history

**Headers:** `Authorization: Bearer <token>`

**Query:** `?limit=10`

**Response:**
```json
{
  "success": true,
  "data": [
    {
      "jobId": "job_12345",
      "status": "completed",
      "result": { "totalScraped": 50 },
      "timestamp": 1705320000000
    }
  ]
}
```

---

### 🤝 Connection Requests

#### **POST /connections/send**
Send connection request to a prospect

**Headers:** `Authorization: Bearer <token>`

**Request:**
```json
{
  "linkedInAccountId": "uuid",
  "prospectId": "uuid",
  "message": "Hi! I'd love to connect and learn about your work." // optional
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "jobId": "job_uuid",
    "status": "queued",
    "estimatedSendTime": "2025-01-15T10:05:00Z",
    "message": "Connection request queued"
  }
}
```

**Purpose:** Sends LinkedIn connection invites with intelligent rate limiting (13-15/hour) and random delays (3-5 min) to mimic human behavior and avoid LinkedIn restrictions.

---

#### **POST /connections/bulk-send**
Send bulk connection requests

**Headers:** `Authorization: Bearer <token>`

**Request:**
```json
{
  "linkedInAccountId": "uuid",
  "prospectIds": ["uuid1", "uuid2", "uuid3"],
  "message": "Optional connection message"
}
```

**Response:**
```json
{
  "success": true,
  "data": [
    { "prospectId": "uuid1", "success": true, "jobId": "job_1" },
    { "prospectId": "uuid2", "success": false, "error": "Daily limit reached" }
  ]
}
```

---

#### **GET /connections/status**
Get connection status and metrics

**Headers:** `Authorization: Bearer <token>`

**Response:**
```json
{
  "success": true,
  "data": {
    "sentToday": 12,
    "pending": 45,
    "totalSent": 234,
    "accepted": 87,
    "acceptanceRate": "37.18",
    "remainingToday": 3
  }
}
```

---

#### **POST /connections/sync-accepted**
Manually sync accepted connections

**Headers:** `Authorization: Bearer <token>`

**Request:**
```json
{
  "linkedInAccountId": "uuid"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "totalConnections": 150,
    "updatedProspects": 8
  }
}
```

**Purpose:** Checks LinkedIn for accepted connection requests and updates prospect statuses. Normally runs automatically every 6 hours via cron job.

---

### 🤖 AI Services

#### **POST /ai/analyze-profile**
Analyze prospect profile with AI

**Headers:** `Authorization: Bearer <token>`

**Request:**
```json
{
  "prospectId": "uuid"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "summary": "Experienced VP of Sales with 10+ years in SaaS...",
    "painPoints": [
      "Scaling outbound sales operations",
      "Lead quality and conversion challenges",
      "Team productivity and automation needs"
    ],
    "interests": [
      "Sales automation tools",
      "Revenue operations",
      "B2B SaaS growth strategies"
    ]
  }
}
```

**Purpose:** Uses OpenAI (GPT-4 or DeepSeek) to analyze LinkedIn profiles and generate insights for personalized messaging.

---

#### **POST /ai/generate-message**
Generate personalized AI message

**Headers:** `Authorization: Bearer <token>`

**Request:**
```json
{
  "prospectId": "uuid",
  "sequence": 1,
  "tone": "PROFESSIONAL" // CASUAL, PROFESSIONAL, FRIENDLY
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "message": "Hi Jane! Thanks for connecting. I noticed your work scaling sales at Tech Corp - I'd love to hear about the challenges you're tackling in outbound right now."
  }
}
```

---

### 📧 Message Sequencer

#### **POST /sequencer/start**
Start automated message sequence for a prospect

**Headers:** `Authorization: Bearer <token>`

**Request:**
```json
{
  "prospectId": "uuid",
  "campaignId": "uuid", // optional
  "useAI": true,
  "tone": "PROFESSIONAL"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "prospectId": "uuid",
    "messagesCreated": 3,
    "messages": [
      { "id": "uuid", "sequence": 1, "scheduledFor": "2025-01-15T10:00:00Z", "status": "SCHEDULED" },
      { "id": "uuid", "sequence": 2, "scheduledFor": "2025-01-18T10:00:00Z", "status": "SCHEDULED" },
      { "id": "uuid", "sequence": 3, "scheduledFor": "2025-01-22T10:00:00Z", "status": "SCHEDULED" }
    ]
  }
}
```

**Purpose:** Automatically generates and schedules 3 follow-up messages (typically at 0, 3, and 7 days). Sequence stops automatically if prospect replies.

---

#### **POST /sequencer/pause**
Pause message sequence

**Headers:** `Authorization: Bearer <token>`

**Request:**
```json
{
  "prospectId": "uuid"
}
```

---

#### **POST /sequencer/resume**
Resume paused sequence

**Headers:** `Authorization: Bearer <token>`

**Request:**
```json
{
  "prospectId": "uuid"
}
```

---

#### **GET /sequencer/status/:prospectId**
Get sequence status

**Headers:** `Authorization: Bearer <token>`

**Response:**
```json
{
  "success": true,
  "data": {
    "prospectId": "uuid",
    "totalMessages": 3,
    "messages": [
      { "sequence": 1, "status": "SENT", "sentAt": "2025-01-15T10:00:00Z" },
      { "sequence": 2, "status": "SCHEDULED", "scheduledFor": "2025-01-18T10:00:00Z" },
      { "sequence": 3, "status": "CANCELLED" }
    ]
  }
}
```

---

### 📊 Analytics & Reporting

#### **GET /analytics/dashboard**
Get KPI dashboard overview

**Headers:** `Authorization: Bearer <token>`

**Response:**
```json
{
  "success": true,
  "data": {
    "totalProspects": 500,
    "connectionsSent": 234,
    "connectionAccepted": 87,
    "acceptanceRate": 37.2,
    "messagesSent": 150,
    "repliesReceived": 23,
    "replyRate": 15.3,
    "pipelineByStatus": {
      "SCRAPED": 50,
      "ENRICHED": 30,
      "CONNECTION_PENDING": 45,
      "CONNECTED": 87,
      "MESSAGE_1_SENT": 60,
      "MESSAGE_2_SENT": 40,
      "MESSAGE_3_SENT": 25,
      "REPLIED": 23
    }
  }
}
```

---

### 🪝 Webhooks (No Authentication Required)

#### **POST /webhooks/unipile**
Unipile webhook endpoint for LinkedIn events

**Request (from Unipile):**
```json
{
  "type": "MESSAGE_RECEIVED",
  "account_id": "unipile_account_id",
  "provider": "linkedin",
  "object": {
    "message_id": "msg_123",
    "thread_id": "thread_abc",
    "sender": {
      "profile_url": "https://linkedin.com/in/prospect"
    },
    "text": "Thanks for reaching out! I'd love to learn more."
  }
}
```

**Purpose:** Receives real-time events from Unipile:
- `MESSAGE_RECEIVED` - Prospect replied (updates status to REPLIED, stops sequence)
- `CONNECTION_ACCEPTED` - Connection accepted (updates prospect status)
- `ACCOUNT_STATUS_CHANGED` - LinkedIn account status changed
- `MESSAGE_SENT` - Message delivery confirmation

**Webhook URL to configure in Unipile:** `https://yourdomain.com/api/v1/webhooks/unipile`

---

### 🔐 Security Features

1. **Multi-Tenant Isolation**: Every API request is filtered by `tenantId` from JWT token
2. **Rate Limiting**: Global and per-account rate limits to prevent abuse
3. **Token Encryption**: Unipile tokens stored encrypted in database
4. **RBAC**: Role-based access control (OWNER, ADMIN, OPERATOR)
5. **Webhook Signature Verification**: Validates Unipile/Stripe webhook authenticity

---

### ⏱️ Automated Background Jobs

| Job | Trigger | Purpose |
|-----|---------|---------|
| **Scraper Worker** | Queue | Scrapes LinkedIn Sales Navigator |
| **Connection Worker** | Queue + Delay | Sends connection requests with rate limiting |
| **Enrichment Worker** | Queue | AI profile analysis |
| **Message Worker** | Queue + Schedule | Sends scheduled messages |
| **Sequencer Worker** | Queue | Manages message sequences |
| **Connection Sync Cron** | Every 6 hours | Syncs accepted connections |
| **Webhook Cleanup Cron** | Daily 3 AM | Deletes old webhook events |
| **Usage Limits Cron** | Daily midnight | Checks tenant usage limits |

---

### 📈 Typical User Flow

1. **Onboarding**: User registers → Creates tenant → Connects LinkedIn via Unipile
2. **Prospecting**: User starts Sales Navigator scrape → System finds 50 prospects
3. **Enrichment**: AI analyzes all prospects (pain points, interests)
4. **Connection**: System sends connection requests (13-15/hour, random delays)
5. **Accepted Connections**: Webhook updates prospect status to CONNECTED
6. **Message Sequence**: System auto-starts 3-message sequence (Day 0, 3, 7)
7. **Reply Detection**: Prospect replies → Webhook updates status → Sequence stops
8. **Analytics**: User views dashboard to track conversion rates

---

### 🚀 Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Setup environment variables
cp .env.example .env
# Edit .env with your credentials

# 3. Run Prisma migrations
npm run prisma:migrate

# 4. Start server
npm run dev

# 5. Start workers (separate terminal)
node dist/workers/index.js

# Server running at http://localhost:8000
```

---

## 💻 Development Workflow

### Database Migrations

```bash
# Create new migration
npm run prisma:migrate

# Apply migrations
npm run prisma:migrate

# Reset database (⚠️ deletes all data)
npx prisma migrate reset --schema=src/db/prisma/schema.prisma

# Open Prisma Studio
npm run prisma:studio
```

### Queue Workers

```bash
# Start all workers (development)
npm run workers:dev

# Start specific worker
node dist/workers/scraper.worker.js
```

### Testing

```bash
# Run all tests
npm test

# Run unit tests
npm run test:unit

# Run integration tests
npm run test:integration

# Run E2E tests
npm run test:e2e

# Generate coverage
npm run test:coverage
```

### Code Quality

```bash
# Format code
npm run format

# Check formatting
npm run format:check

# Lint
npm run lint

# Type check
npm run type-check
```

### Local Webhook Testing with Ngrok

```bash
# Install ngrok
npm install -g ngrok

# Start ngrok tunnel
ngrok http 8000

# Copy the HTTPS URL (e.g., https://abc123.ngrok.io)
# Update UNIPILE_DSN in .env:
UNIPILE_DSN="https://abc123.ngrok.io/webhooks/unipile"

# Test webhook
curl -X POST https://abc123.ngrok.io/webhooks/unipile \
  -H "Content-Type: application/json" \
  -d '{"event": "test"}'
```

---

## 🏗️ Module Development Guidelines

### Creating a New Module

Each module should follow this structure:

```typescript
// Example: src/modules/prospects/

// 1. Routes (prospects.routes.ts)
import { Router } from 'express';
import { authenticateToken } from '../../middlewares/auth.middleware.js';
import { validateRequest } from '../../middlewares/validate.middleware.js';
import * as controller from './prospect.controller.js';
import * as validation from './prospect.validation.js';

const router = Router();

router.get('/', authenticateToken, controller.listProspects);
router.post('/', authenticateToken, validateRequest(validation.createProspectSchema), controller.createProspect);
router.get('/:id', authenticateToken, controller.getProspect);

export default router;

// 2. Controller (prospect.controller.ts)
import type { Request, Response } from 'express';
import * as service from './prospect.service.js';

export async function listProspects(req: Request, res: Response) {
  const prospects = await service.getProspects(req.user.tenantId, req.query);
  res.json({ data: prospects });
}

// 3. Service (prospect.service.ts)
import { prisma } from '../../db/prisma/client.js';

export async function getProspects(tenantId: string, filters: any) {
  return await prisma.prospect.findMany({
    where: { tenantId, ...filters },
  });
}

// 4. Validation (prospect.validation.ts)
import { z } from 'zod';

export const createProspectSchema = z.object({
  body: z.object({
    firstName: z.string().min(1),
    lastName: z.string().min(1),
    linkedInUrl: z.string().url(),
  }),
});
```

---

## 🚢 Deployment

### Production Checklist

- [ ] Set `NODE_ENV=production`
- [ ] Use strong JWT secrets
- [ ] Enable SSL/TLS
- [ ] Configure CORS properly
- [ ] Set up Redis for sessions
- [ ] Enable rate limiting
- [ ] Configure logging (Winston)
- [ ] Set up monitoring (Sentry/DataDog)
- [ ] Database backups
- [ ] CI/CD pipeline

### Deploy to Render/Railway/Fly.io

```bash
# Build
npm run build

# Start production server
npm start
```

### Docker Deployment

```bash
# Build image
docker build -t linkedin-saas-backend .

# Run container
docker run -p 8000:8000 --env-file .env linkedin-saas-backend
```

---

## 📚 Additional Resources

- [Prisma Documentation](https://www.prisma.io/docs)
- [BullMQ Documentation](https://docs.bullmq.io/)
- [Unipile API Docs](https://docs.unipile.com)
- [OpenAI API Docs](https://platform.openai.com/docs)
- [Stripe API Docs](https://stripe.com/docs/api)

---

## 🐛 Troubleshooting

### Common Issues

**Issue: Prisma client not found**
```bash
npm run prisma:generate
```

**Issue: Database connection failed**
- Check `DATABASE_URL` in `.env`
- Verify database is running
- Check SSL settings for cloud databases

**Issue: Redis connection failed**
- Ensure Redis is running: `redis-cli ping`
- Check `REDIS_URL` in `.env`

**Issue: Webhook not receiving events**
- Verify ngrok is running
- Check UNIPILE_DSN is correct
- Test webhook endpoint manually

---

## 📝 License

MIT License - See LICENSE file for details

---

## 👥 Contributors

- **Viren** - Initial work - [virenishere](https://github.com/virenishere)

---

## 📞 Support

For issues and questions:
- Create an issue on GitHub
- Email: support@yourdomain.com

---

**Last Updated:** December 6, 2025
**Version:** 1.0.0 (Week 1 - MVP in Progress)
