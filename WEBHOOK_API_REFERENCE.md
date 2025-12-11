# 🪝 Webhook API Reference

## GET Endpoints for Webhook Events

### 1. Get All Unipile Webhooks (Recommended)

**Endpoint:** `GET /api/v1/webhooks/unipile`

Get all Unipile webhook events with filtering and pagination.

**Query Parameters:**
- `type` (optional): Filter by event type (e.g., `MESSAGE_RECEIVED`, `CONNECTION_ACCEPTED`)
- `processed` (optional): Filter by processed status (`true` or `false`)
- `limit` (optional): Number of results per page (default: 50, max: 100)
- `offset` (optional): Pagination offset (default: 0)

**Example Requests:**

```bash
# Get all Unipile webhooks (last 50)
curl http://localhost:8000/api/v1/webhooks/unipile

# Get only MESSAGE_RECEIVED events
curl "http://localhost:8000/api/v1/webhooks/unipile?type=MESSAGE_RECEIVED"

# Get unprocessed webhooks
curl "http://localhost:8000/api/v1/webhooks/unipile?processed=false"

# Get with pagination (page 2, 20 per page)
curl "http://localhost:8000/api/v1/webhooks/unipile?limit=20&offset=20"

# Combine filters
curl "http://localhost:8000/api/v1/webhooks/unipile?type=MESSAGE_RECEIVED&processed=true&limit=10"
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
      "limit": 50,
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
- `limit` (optional): Number of results (default: 50, max: 100)
- `offset` (optional): Pagination offset (default: 0)
- `startDate` (optional): Filter by start date (ISO 8601 format)
- `endDate` (optional): Filter by end date (ISO 8601 format)

**Example Requests:**

```bash
# Get all webhooks (all sources)
curl http://localhost:8000/api/v1/webhooks/events

# Get only Unipile webhooks
curl "http://localhost:8000/api/v1/webhooks/events?source=UNIPILE"

# Get webhooks from date range
curl "http://localhost:8000/api/v1/webhooks/events?startDate=2024-01-01T00:00:00Z&endDate=2024-01-31T23:59:59Z"

# Get failed webhooks (with errors)
curl "http://localhost:8000/api/v1/webhooks/events?processed=true&source=UNIPILE" | jq '.data.webhooks[] | select(.errorMessage != null)'
```

**Response:** Same format as `/webhooks/unipile` endpoint.

---

### 3. Debug Endpoint (Legacy)

**Endpoint:** `GET /api/v1/webhooks/debug`

Simple debug endpoint for quick testing (deprecated, use `/webhooks/events` or `/webhooks/unipile` instead).

**Query Parameters:**
- `source` (optional): Filter by source
- `limit` (optional): Number of results (default: 10)

```bash
curl "http://localhost:8000/api/v1/webhooks/debug?source=UNIPILE&limit=5"
```

---

## Common Use Cases

### Get All Unprocessed Unipile Webhooks

```bash
curl "http://localhost:8000/api/v1/webhooks/unipile?processed=false"
```

### Get Recent Message Received Events

```bash
curl "http://localhost:8000/api/v1/webhooks/unipile?type=MESSAGE_RECEIVED&limit=20"
```

### Get Webhooks from Last 24 Hours

```bash
# Calculate dates (example for bash)
START_DATE=$(date -u -d '24 hours ago' +%Y-%m-%dT%H:%M:%SZ)
END_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)

curl "http://localhost:8000/api/v1/webhooks/events?source=UNIPILE&startDate=${START_DATE}&endDate=${END_DATE}"
```

### Pagination Example

```bash
# Page 1 (first 50)
curl "http://localhost:8000/api/v1/webhooks/unipile?limit=50&offset=0"

# Page 2 (next 50)
curl "http://localhost:8000/api/v1/webhooks/unipile?limit=50&offset=50"

# Page 3 (next 50)
curl "http://localhost:8000/api/v1/webhooks/unipile?limit=50&offset=100"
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

### Stripe Event Types:
- `invoice.payment_succeeded`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`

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
- `500` - Server error

---

## Tips

1. **Use `/webhooks/unipile`** for Unipile-specific queries (simpler)
2. **Use `/webhooks/events`** for cross-source queries or date filtering
3. **Check `errorMessage`** field to find failed webhook processing
4. **Use pagination** for large datasets (limit + offset)
5. **Filter by `processed=false`** to find webhooks that need attention

---

## JavaScript/TypeScript Example

```typescript
// Fetch all Unipile webhooks
async function getUnipileWebhooks(filters = {}) {
  const params = new URLSearchParams({
    limit: filters.limit || '50',
    offset: filters.offset || '0',
    ...(filters.type && { type: filters.type }),
    ...(filters.processed !== undefined && { processed: String(filters.processed) }),
  });

  const response = await fetch(
    `http://localhost:8000/api/v1/webhooks/unipile?${params}`
  );
  
  const data = await response.json();
  return data;
}

// Usage
const webhooks = await getUnipileWebhooks({
  type: 'MESSAGE_RECEIVED',
  limit: 20,
});
```

---

## Python Example

```python
import requests

def get_unipile_webhooks(type=None, processed=None, limit=50, offset=0):
    url = "http://localhost:8000/api/v1/webhooks/unipile"
    params = {
        "limit": limit,
        "offset": offset,
    }
    
    if type:
        params["type"] = type
    if processed is not None:
        params["processed"] = str(processed).lower()
    
    response = requests.get(url, params=params)
    return response.json()

# Usage
webhooks = get_unipile_webhooks(type="MESSAGE_RECEIVED", limit=20)
```
