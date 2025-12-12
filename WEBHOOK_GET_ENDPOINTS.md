# 📋 Webhook GET Endpoints - Quick Reference

## Overview

These endpoints allow you to retrieve and inspect all webhook events from Unipile. All GET endpoints require authentication.

## Authentication

All GET endpoints require a Bearer token in the Authorization header:

```bash
Authorization: Bearer YOUR_ACCESS_TOKEN
```

## Endpoints

### 1. Get All Unipile Webhooks

**Endpoint:** `GET /api/v1/webhooks/unipile`

Get all Unipile webhook events with filtering and pagination.

**Query Parameters:**
- `type` (optional): Filter by event type (e.g., `MESSAGE_RECEIVED`, `CONNECTION_ACCEPTED`)
- `processed` (optional): Filter by processed status (`true` or `false`)
- `limit` (optional): Number of results per page (default: 100, max: 1000)
- `offset` (optional): Pagination offset (default: 0)

**Example Requests:**

```bash
# Get all Unipile webhooks (last 100)
curl -H "Authorization: Bearer YOUR_TOKEN" \
  http://localhost:8000/api/v1/webhooks/unipile

# Get only MESSAGE_RECEIVED events
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://localhost:8000/api/v1/webhooks/unipile?type=MESSAGE_RECEIVED"

# Get unprocessed webhooks
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://localhost:8000/api/v1/webhooks/unipile?processed=false"

# Get with pagination (page 2, 200 per page)
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://localhost:8000/api/v1/webhooks/unipile?limit=200&offset=200"

# Get all events (max 1000)
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://localhost:8000/api/v1/webhooks/unipile?limit=1000"
```

**Response:**
```json
{
  "success": true,
  "data": {
    "webhooks": [
      {
        "id": "uuid",
        "source": "UNIPILE",
        "type": "MESSAGE_RECEIVED",
        "payload": {
          "type": "MESSAGE_RECEIVED",
          "account_id": "unipile_account_123",
          "provider": "linkedin",
          "object": {
            "message_id": "msg_123",
            "thread_id": "thread_456",
            "sender": {
              "linkedin_id": "user_123",
              "profile_url": "https://linkedin.com/in/user"
            },
            "content": "Hello!",
            "timestamp": "2024-01-15T10:30:00Z"
          }
        },
        "processed": true,
        "processedAt": "2024-01-15T10:30:01Z",
        "errorMessage": null,
        "createdAt": "2024-01-15T10:30:00Z"
      }
    ],
    "pagination": {
      "total": 150,
      "limit": 100,
      "offset": 0,
      "hasMore": true
    }
  }
}
```

---

### 2. Get All Webhooks (All Sources)

**Endpoint:** `GET /api/v1/webhooks/events`

Get webhook events from all sources (UNIPILE, STRIPE) with advanced filtering.

**Query Parameters:**
- `source` (optional): Filter by source (`UNIPILE` or `STRIPE`)
- `type` (optional): Filter by event type
- `processed` (optional): Filter by processed status (`true` or `false`)
- `limit` (optional): Number of results (default: 100, max: 1000)
- `offset` (optional): Pagination offset (default: 0)
- `startDate` (optional): Filter by start date (ISO 8601 format)
- `endDate` (optional): Filter by end date (ISO 8601 format)

**Example Requests:**

```bash
# Get all webhooks (all sources)
curl -H "Authorization: Bearer YOUR_TOKEN" \
  http://localhost:8000/api/v1/webhooks/events

# Get only Unipile webhooks
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://localhost:8000/api/v1/webhooks/events?source=UNIPILE"

# Get webhooks from date range
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://localhost:8000/api/v1/webhooks/events?source=UNIPILE&startDate=2024-01-01T00:00:00Z&endDate=2024-01-31T23:59:59Z"

# Get all Unipile webhooks (max 1000)
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://localhost:8000/api/v1/webhooks/events?source=UNIPILE&limit=1000"
```

**Response:** Same format as `/webhooks/unipile` endpoint.

---

## Common Use Cases

### Get All Unipile Webhooks (No Pagination)

```bash
# Get first 1000 events
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://localhost:8000/api/v1/webhooks/unipile?limit=1000&offset=0"

# If you have more than 1000, use pagination
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://localhost:8000/api/v1/webhooks/unipile?limit=1000&offset=1000"
```

### Get Recent Message Received Events

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://localhost:8000/api/v1/webhooks/unipile?type=MESSAGE_RECEIVED&limit=200"
```

### Get Failed/Unprocessed Webhooks

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://localhost:8000/api/v1/webhooks/unipile?processed=false"
```

### Get Webhooks from Last 24 Hours

```bash
# Calculate dates (example for bash)
START_DATE=$(date -u -d '24 hours ago' +%Y-%m-%dT%H:%M:%SZ)
END_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)

curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://localhost:8000/api/v1/webhooks/events?source=UNIPILE&startDate=${START_DATE}&endDate=${END_DATE}"
```

---

## JavaScript/TypeScript Example

```typescript
// Fetch all Unipile webhooks
async function getUnipileWebhooks(accessToken: string, filters = {}) {
  const params = new URLSearchParams({
    limit: filters.limit || '1000',
    offset: filters.offset || '0',
    ...(filters.type && { type: filters.type }),
    ...(filters.processed !== undefined && { processed: String(filters.processed) }),
  });

  const response = await fetch(
    `${process.env.NEXT_PUBLIC_API_URL}/api/v1/webhooks/unipile?${params}`,
    {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    }
  );
  
  if (!response.ok) {
    throw new Error(`Failed to fetch webhooks: ${response.statusText}`);
  }
  
  const data = await response.json();
  return data;
}

// Usage
const webhooks = await getUnipileWebhooks(accessToken, {
  limit: 1000,
});
console.log(`Found ${webhooks.data.pagination.total} webhooks`);
```

---

## Python Example

```python
import requests
from datetime import datetime, timedelta

def get_unipile_webhooks(access_token, type=None, processed=None, limit=1000, offset=0):
    url = "http://localhost:8000/api/v1/webhooks/unipile"
    headers = {
        "Authorization": f"Bearer {access_token}",
        "Content-Type": "application/json",
    }
    params = {
        "limit": limit,
        "offset": offset,
    }
    
    if type:
        params["type"] = type
    if processed is not None:
        params["processed"] = str(processed).lower()
    
    response = requests.get(url, headers=headers, params=params)
    response.raise_for_status()
    return response.json()

# Usage
webhooks = get_unipile_webhooks(
    access_token="YOUR_TOKEN",
    limit=1000
)
print(f"Found {webhooks['data']['pagination']['total']} webhooks")
```

---

## Response Fields

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Unique webhook event ID |
| `source` | string | Source of webhook (`UNIPILE` or `STRIPE`) |
| `type` | string | Event type (e.g., `MESSAGE_RECEIVED`) |
| `payload` | object | Full webhook payload JSON |
| `processed` | boolean | Whether the webhook was processed |
| `processedAt` | string (ISO 8601) | When the webhook was processed |
| `errorMessage` | string \| null | Error message if processing failed |
| `createdAt` | string (ISO 8601) | When the webhook was received |

---

## Common Event Types

### Unipile Event Types:
- `MESSAGE_RECEIVED` - Prospect replied to your message
- `CONNECTION_ACCEPTED` - Prospect accepted connection request
- `ACCOUNT_STATUS_CHANGED` - LinkedIn account status changed
- `MESSAGE_SENT` - Message sent confirmation

---

## Error Handling

All endpoints return standard error responses:

```json
{
  "success": false,
  "error": "Error message here"
}
```

**Status Codes:**
- `200` - Success
- `401` - Unauthorized (missing or invalid token)
- `500` - Server error

---

## Notes

1. **Authentication Required**: All GET endpoints require a valid Bearer token
2. **POST Endpoints**: POST endpoints (`/webhooks/unipile` and `/webhooks/stripe`) remain public for webhook receivers
3. **Max Limit**: Maximum limit is 1000 events per request
4. **Pagination**: Use `limit` and `offset` for pagination when you have more than 1000 events
5. **Ordering**: Results are ordered by `createdAt` descending (newest first)
