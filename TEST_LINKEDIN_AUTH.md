# 🧪 Testing LinkedIn Auth Endpoints

## ✅ Correct Request Format

### 1. Generate Auth Link (First Time)

**Endpoint:** `POST /api/v1/unipile/auth/linkedin`

**Headers:**
```
Authorization: Bearer <your-access-token>
Content-Type: application/json
```

**Request Body (CORRECT):**
```json
{
  "type": "create"
}
```

**OR with optional accountId:**
```json
{
  "type": "create",
  "accountId": "optional-uuid-for-reconnect"
}
```

**cURL Example:**
```bash
curl -X POST http://localhost:8000/api/v1/unipile/auth/linkedin \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"type":"create"}'
```

---

### 2. Reconnect Account

**Endpoint:** `POST /api/v1/unipile/auth/reconnect`

**Request Body (CORRECT):**
```json
{
  "accountId": "linkedin-account-uuid"
}
```

**cURL Example:**
```bash
curl -X POST http://localhost:8000/api/v1/unipile/auth/reconnect \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"accountId":"uuid-here"}'
```

---

## ❌ Common Mistakes (Will Cause JSON Parse Errors)

### ❌ WRONG - Trailing Comma
```json
{
  "type": "create",
}
```
**Error:** `Expected double-quoted property name in JSON`

### ❌ WRONG - Extra Fields
```json
{
  "type": "create",
  "api_url": "https://api22.unipile.com:15225",
  "expiresOn": "2024-12-22T12:00:00.701Z",
  "providers": "*"
}
```
**Error:** These fields are handled by the backend, don't send them

### ❌ WRONG - Missing Quotes
```json
{
  type: "create"
}
```
**Error:** JSON requires double quotes for keys

### ❌ WRONG - Single Quotes
```json
{
  'type': 'create'
}
```
**Error:** JSON requires double quotes

---

## ✅ Correct Frontend Examples

### JavaScript/Fetch
```javascript
// Generate auth link
const response = await fetch('http://localhost:8000/api/v1/unipile/auth/linkedin', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    type: 'create'
  })
});

const data = await response.json();
console.log(data.data.url); // Unipile auth URL
```

### Axios
```javascript
import axios from 'axios';

const response = await axios.post(
  'http://localhost:8000/api/v1/unipile/auth/linkedin',
  {
    type: 'create'
  },
  {
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    }
  }
);

console.log(response.data.data.url);
```

### React Example
```tsx
const handleConnect = async () => {
  try {
    const response = await fetch('http://localhost:8000/api/v1/unipile/auth/linkedin', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        type: 'create'
      })
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Failed to generate auth link');
    }

    const data = await response.json();
    const authUrl = data.data.url;
    
    // Open in popup
    window.open(authUrl, 'LinkedIn Auth', 'width=600,height=700');
  } catch (error) {
    console.error('Error:', error);
  }
};
```

---

## 🔍 Debugging Tips

### 1. Check Request Headers
Make sure `Content-Type: application/json` is set.

### 2. Validate JSON Before Sending
```javascript
const payload = { type: 'create' };
const jsonString = JSON.stringify(payload);
console.log('Sending:', jsonString); // Should be: {"type":"create"}
```

### 3. Check Network Tab
In browser DevTools → Network tab:
- Look at the Request Payload
- Should be: `{"type":"create"}`
- Should NOT have trailing commas
- Should NOT have extra fields

### 4. Test with cURL First
Before testing in frontend, test with cURL to ensure backend works:
```bash
curl -X POST http://localhost:8000/api/v1/unipile/auth/linkedin \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"type":"create"}'
```

---

## 📝 Expected Responses

### Success Response
```json
{
  "success": true,
  "data": {
    "url": "https://account.unipile.com/pqb%2Gz77l...",
    "expiresAt": "2024-12-22T12:05:00.701Z",
    "type": "create"
  }
}
```

### Error Response (Invalid JSON)
```json
{
  "expose": true,
  "statusCode": 400,
  "status": 400,
  "type": "entity.parse.failed"
}
```

### Error Response (Validation Error)
```json
{
  "success": false,
  "errors": {
    "type": ["Invalid enum value. Expected 'create' | 'reconnect', received 'invalid'"]
  }
}
```

---

## ✅ Quick Test Script

Save this as `test-auth.sh`:

```bash
#!/bin/bash

TOKEN="your-access-token-here"
BASE_URL="http://localhost:8000"

echo "Testing LinkedIn Auth Link Generation..."
echo ""

curl -X POST "${BASE_URL}/api/v1/unipile/auth/linkedin" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"type":"create"}' \
  | jq '.'

echo ""
echo "✅ Test complete!"
```

Make it executable:
```bash
chmod +x test-auth.sh
./test-auth.sh
```

---

## 🐛 If You Still Get Errors

1. **Check JSON syntax** - Use a JSON validator: https://jsonlint.com/
2. **Check Content-Type header** - Must be `application/json`
3. **Check token** - Make sure your access token is valid
4. **Check server logs** - Look for detailed error messages
5. **Test with Postman** - Use Postman to test the endpoint first

---

## 📚 Related Documentation

- Full implementation: `LINKEDIN_AUTH_README.md`
- Setup guide: `LINKEDIN_AUTH_SETUP.md`
- API reference: `API_QUICK_REFERENCE.md`
