# LinkedIn InMail API Reference

Quick reference guide for all InMail workflow API endpoints.

---

## 🔐 Authentication

All endpoints require Bearer token authentication:

```bash
Authorization: Bearer YOUR_JWT_TOKEN
```

---

## 📡 Workflow Endpoints

### Profile Detection

#### Detect Profile Type
Determine if a LinkedIn profile is Open or Closed.

```http
POST /api/v1/inmail/detect-profile/:prospectId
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

**Example:**
```bash
curl -X POST http://localhost:8000/api/v1/inmail/detect-profile/123e4567-e89b-12d3-a456-426614174000 \
  -H "Authorization: Bearer YOUR_TOKEN"
```

---

### InMail Generation

#### Generate InMail Content
Generate AI-powered InMail subject and message.

```http
POST /api/v1/inmail/generate/:prospectId
```

**Response:**
```json
{
  "success": true,
  "data": {
    "subject": "Quick question about [Company]",
    "message": "Hi [Name], I noticed your work at [Company]..."
  }
}
```

**Example:**
```bash
curl -X POST http://localhost:8000/api/v1/inmail/generate/123e4567-e89b-12d3-a456-426614174000 \
  -H "Authorization: Bearer YOUR_TOKEN"
```

---

#### Generate Follow-up InMail
Generate follow-up InMail content for prospects who didn't reply.

```http
POST /api/v1/inmail/generate-follow-up/:prospectId
```

**Response:**
```json
{
  "success": true,
  "data": {
    "subject": "Following up on my previous message",
    "message": "Hi [Name], I wanted to follow up on my previous message..."
  }
}
```

---

### InMail Sending

#### Send InMail
Send InMail to a prospect.

```http
POST /api/v1/inmail/send/:prospectId
```

**Response:**
```json
{
  "success": true,
  "data": {
    "messageId": "msg_123456789"
  },
  "message": "InMail sent successfully"
}
```

**Example:**
```bash
curl -X POST http://localhost:8000/api/v1/inmail/send/123e4567-e89b-12d3-a456-426614174000 \
  -H "Authorization: Bearer YOUR_TOKEN"
```

---

### Connection Management

#### Send Connection Request
Send a connection request to a Closed Profile.

```http
POST /api/v1/inmail/connection/:prospectId
```

**Request Body (Optional):**
```json
{
  "message": "Hi [Name], I'd like to connect with you..."
}
```

**Response:**
```json
{
  "success": true,
  "message": "Connection request sent successfully"
}
```

**Example:**
```bash
curl -X POST http://localhost:8000/api/v1/inmail/connection/123e4567-e89b-12d3-a456-426614174000 \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"message": "Hi John, I would like to connect with you..."}'
```

---

### Statistics & Monitoring

#### Get Workflow Statistics
Get comprehensive workflow statistics.

```http
GET /api/v1/inmail/workflow-stats
```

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

**Example:**
```bash
curl -X GET http://localhost:8000/api/v1/inmail/workflow-stats \
  -H "Authorization: Bearer YOUR_TOKEN"
```

---

#### Check Daily Limit
Check daily InMail limit for a LinkedIn account.

```http
GET /api/v1/inmail/limit/:linkedInAccountId
```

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

**Example:**
```bash
curl -X GET http://localhost:8000/api/v1/inmail/limit/123e4567-e89b-12d3-a456-426614174000 \
  -H "Authorization: Bearer YOUR_TOKEN"
```

---

### Follow-up Management

#### Get Follow-up Prospects
Get prospects needing 7-day follow-up InMail (connection pending).

```http
GET /api/v1/inmail/follow-up-prospects?limit=50
```

**Query Parameters:**
- `limit` (optional): Number of prospects to return (default: 50)

**Response:**
```json
{
  "success": true,
  "data": {
    "total": 12,
    "prospects": [
      {
        "id": "123e4567-e89b-12d3-a456-426614174000",
        "fullName": "John Doe",
        "company": "Acme Corp",
        "connectionSentAt": "2026-01-10T10:00:00.000Z"
      }
    ]
  }
}
```

**Example:**
```bash
curl -X GET "http://localhost:8000/api/v1/inmail/follow-up-prospects?limit=20" \
  -H "Authorization: Bearer YOUR_TOKEN"
```

---

#### Get Rejected Prospects
Get prospects whose connection was rejected and need InMail.

```http
GET /api/v1/inmail/rejected-prospects?limit=50
```

**Response:**
```json
{
  "success": true,
  "data": {
    "total": 5,
    "prospects": [...]
  }
}
```

---

#### Get InMail Follow-ups
Get InMails needing follow-up (no reply after 7 days).

```http
GET /api/v1/inmail/inmail-follow-ups?limit=50
```

**Response:**
```json
{
  "success": true,
  "data": {
    "total": 8,
    "prospects": [...]
  }
}
```

---

### Manual Triggers

#### Trigger Automation
Manually trigger the InMail automation cycle.

```http
POST /api/v1/inmail/trigger-automation
```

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

**Example:**
```bash
curl -X POST http://localhost:8000/api/v1/inmail/trigger-automation \
  -H "Authorization: Bearer YOUR_TOKEN"
```

---

#### Reset Daily Limits
Manually reset daily InMail limits for all accounts.

```http
POST /api/v1/inmail/reset-limits
```

**Response:**
```json
{
  "success": true,
  "message": "Reset complete: 5 accounts reset out of 5 checked",
  "results": {
    "checked": 5,
    "reset": 5
  }
}
```

**Example:**
```bash
curl -X POST http://localhost:8000/api/v1/inmail/reset-limits \
  -H "Authorization: Bearer YOUR_TOKEN"
```

---

## 📊 Legacy Endpoints

These endpoints are from the original InMail system and are still supported:

### Get InMail Statistics
```http
GET /api/v1/inmail/stats
```

### Get Pending Generation
```http
GET /api/v1/inmail/pending-generation
```

### Get InMails to Review
```http
GET /api/v1/inmail/to-review
```

### Get Ready to Send
```http
GET /api/v1/inmail/ready-to-send
```

### Get Needing Follow-up
```http
GET /api/v1/inmail/needing-followup
```

### Approve InMail
```http
POST /api/v1/inmail/approve/:prospectId
```

### Update InMail Content
```http
PUT /api/v1/inmail/update/:prospectId
```

**Request Body:**
```json
{
  "subject": "Updated subject",
  "message": "Updated message content"
}
```

### Generate Batch
```http
POST /api/v1/inmail/generate-batch
```

### Send Batch
```http
POST /api/v1/inmail/send-batch
```

### Check Follow-ups
```http
POST /api/v1/inmail/followup-check
```

### Send Follow-up InMail
```http
POST /api/v1/inmail/send-followup/:prospectId
```

---

## 🚨 Error Responses

All endpoints may return these error responses:

### 401 Unauthorized
```json
{
  "success": false,
  "message": "Unauthorized"
}
```

### 400 Bad Request
```json
{
  "success": false,
  "message": "Prospect not found"
}
```

### 500 Internal Server Error
```json
{
  "success": false,
  "message": "Error message details"
}
```

---

## 📝 Common Use Cases

### Use Case 1: Process a New Prospect

```bash
# Step 1: Detect profile type
curl -X POST http://localhost:8000/api/v1/inmail/detect-profile/$PROSPECT_ID \
  -H "Authorization: Bearer $TOKEN"

# Step 2: Generate InMail (if Open Profile)
curl -X POST http://localhost:8000/api/v1/inmail/generate/$PROSPECT_ID \
  -H "Authorization: Bearer $TOKEN"

# Step 3: Send InMail
curl -X POST http://localhost:8000/api/v1/inmail/send/$PROSPECT_ID \
  -H "Authorization: Bearer $TOKEN"
```

### Use Case 2: Send Connection Request (Closed Profile)

```bash
# Step 1: Detect profile type (should be Closed)
curl -X POST http://localhost:8000/api/v1/inmail/detect-profile/$PROSPECT_ID \
  -H "Authorization: Bearer $TOKEN"

# Step 2: Send connection request
curl -X POST http://localhost:8000/api/v1/inmail/connection/$PROSPECT_ID \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"message": "Hi, I would like to connect..."}'
```

### Use Case 3: Monitor Daily Progress

```bash
# Check workflow stats
curl -X GET http://localhost:8000/api/v1/inmail/workflow-stats \
  -H "Authorization: Bearer $TOKEN"

# Check daily limit
curl -X GET http://localhost:8000/api/v1/inmail/limit/$ACCOUNT_ID \
  -H "Authorization: Bearer $TOKEN"

# Get prospects needing follow-up
curl -X GET http://localhost:8000/api/v1/inmail/follow-up-prospects \
  -H "Authorization: Bearer $TOKEN"
```

### Use Case 4: Manual Intervention

```bash
# Trigger automation manually
curl -X POST http://localhost:8000/api/v1/inmail/trigger-automation \
  -H "Authorization: Bearer $TOKEN"

# Reset daily limits
curl -X POST http://localhost:8000/api/v1/inmail/reset-limits \
  -H "Authorization: Bearer $TOKEN"
```

---

## 🔗 Related Documentation

- [Complete System Documentation](./INMAIL_SYSTEM_DOCUMENTATION.md)
- [Migration Guide](./INMAIL_MIGRATION_GUIDE.md)
- [Unipile API Docs](https://docs.unipile.com)

---

**Last Updated:** 2026-01-17  
**Version:** 1.0.0
