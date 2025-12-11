# 🔐 LinkedIn Authentication with Unipile Hosted Auth Wizard

This guide explains how to implement LinkedIn authentication in your React frontend using Unipile's Hosted Auth Wizard.

---

## 📋 Table of Contents

1. [Overview](#overview)
2. [Backend Endpoints](#backend-endpoints)
3. [Frontend Implementation](#frontend-implementation)
4. [Complete Flow](#complete-flow)
5. [React Component Example](#react-component-example)
6. [Error Handling](#error-handling)
7. [Reconnecting Accounts](#reconnecting-accounts)
8. [Troubleshooting](#troubleshooting)

---

## 🎯 Overview

The Hosted Auth Wizard is a secure, pre-built authentication interface provided by Unipile. Instead of handling LinkedIn credentials directly, users authenticate through Unipile's hosted interface, which is more secure and handles OAuth, QR codes, and credential-based authentication automatically.

### Benefits:
- ✅ **Secure**: No need to handle LinkedIn credentials in your app
- ✅ **OAuth Support**: Automatically handles LinkedIn OAuth flow
- ✅ **QR Code Support**: Users can scan QR codes for mobile authentication
- ✅ **Simplified**: Pre-built UI reduces development time
- ✅ **Reliable**: Handles captchas and authentication challenges

---

## 🔌 Backend Endpoints

### 1. Generate Auth Link (First Time Connection)

**Endpoint:** `POST /api/v1/unipile/auth/linkedin`

**Headers:**
```
Authorization: Bearer <access_token>
Content-Type: application/json
```

**Request Body:**
```json
{
  "type": "create"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "url": "https://account.unipile.com/pqb%2Gz77l.o72WXNPdqWX45jxqP5xMMlQp02zho8GAXZq0HWsAGiQ%3D",
    "expiresAt": "2024-12-22T12:05:00.701Z",
    "type": "create"
  }
}
```

### 2. Reconnect Account

**Endpoint:** `POST /api/v1/unipile/auth/reconnect`

**Headers:**
```
Authorization: Bearer <access_token>
Content-Type: application/json
```

**Request Body:**
```json
{
  "accountId": "linkedin-account-uuid"
}
```

**Response:** Same format as create endpoint

### 3. Get User's LinkedIn Accounts

**Endpoint:** `GET /api/v1/unipile/linkedin/accounts`

**Headers:**
```
Authorization: Bearer <access_token>
```

**Response:**
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "unipileId": "e54m8LR22bA7G5qsAc8w",
      "profileName": "John Doe",
      "profileUrl": "https://linkedin.com/in/johndoe",
      "isActive": true,
      "status": "OK",
      "createdAt": "2024-01-15T10:00:00Z"
    }
  ]
}
```

### 4. Webhook Callback (Backend Only)

**Endpoint:** `POST /api/v1/unipile/auth/callback`

This endpoint is called by Unipile automatically after a user connects their account. You don't need to call this from the frontend.

---

## 💻 Frontend Implementation

### Step 1: Create Auth Service

Create a service file to handle API calls:

```typescript
// services/linkedinAuth.service.ts
const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:8000';

export interface AuthLinkResponse {
  success: boolean;
  data: {
    url: string;
    expiresAt: string;
    type: 'create' | 'reconnect';
  };
}

export interface LinkedInAccount {
  id: string;
  unipileId: string;
  profileName: string | null;
  profileUrl: string | null;
  isActive: boolean;
  status: string;
  createdAt: string;
}

class LinkedInAuthService {
  private getAuthHeaders() {
    const token = localStorage.getItem('accessToken'); // or your token storage method
    return {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  }

  /**
   * Generate Hosted Auth Wizard link for first-time connection
   */
  async generateAuthLink(): Promise<AuthLinkResponse> {
    const response = await fetch(`${API_BASE_URL}/api/v1/unipile/auth/linkedin`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
      body: JSON.stringify({ type: 'create' }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Failed to generate auth link');
    }

    return response.json();
  }

  /**
   * Generate reconnect link for existing account
   */
  async reconnectAccount(accountId: string): Promise<AuthLinkResponse> {
    const response = await fetch(`${API_BASE_URL}/api/v1/unipile/auth/reconnect`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
      body: JSON.stringify({ accountId }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Failed to generate reconnect link');
    }

    return response.json();
  }

  /**
   * Get user's connected LinkedIn accounts
   */
  async getAccounts(): Promise<{ success: boolean; data: LinkedInAccount[] }> {
    const response = await fetch(`${API_BASE_URL}/api/v1/unipile/linkedin/accounts`, {
      method: 'GET',
      headers: this.getAuthHeaders(),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Failed to fetch accounts');
    }

    return response.json();
  }
}

export const linkedInAuthService = new LinkedInAuthService();
```

### Step 2: Create React Component

```tsx
// components/LinkedInAuth.tsx
import React, { useState, useEffect } from 'react';
import { linkedInAuthService, LinkedInAccount } from '../services/linkedinAuth.service';

const LinkedInAuth: React.FC = () => {
  const [accounts, setAccounts] = useState<LinkedInAccount[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load existing accounts on mount
  useEffect(() => {
    loadAccounts();
  }, []);

  const loadAccounts = async () => {
    try {
      const response = await linkedInAuthService.getAccounts();
      setAccounts(response.data);
    } catch (err: any) {
      console.error('Failed to load accounts:', err);
      setError(err.message);
    }
  };

  /**
   * Handle "Connect LinkedIn" button click
   */
  const handleConnectLinkedIn = async () => {
    setLoading(true);
    setError(null);

    try {
      // Step 1: Get auth link from backend
      const response = await linkedInAuthService.generateAuthLink();
      const authUrl = response.data.url;

      // Step 2: Open Unipile's Hosted Auth Wizard in a new window
      // We use window.open to open in a popup for better UX
      const popup = window.open(
        authUrl,
        'LinkedIn Authentication',
        'width=600,height=700,scrollbars=yes,resizable=yes'
      );

      // Step 3: Listen for the popup to close or redirect
      // The user will be redirected to success/failure URLs after authentication
      const checkClosed = setInterval(() => {
        if (popup?.closed) {
          clearInterval(checkClosed);
          // Reload accounts after popup closes
          setTimeout(() => {
            loadAccounts();
            setLoading(false);
          }, 2000); // Wait 2 seconds for webhook to process
        }
      }, 1000);

      // Alternative: Listen for postMessage from popup (if you implement it)
      // window.addEventListener('message', handleAuthMessage);

    } catch (err: any) {
      console.error('Failed to connect LinkedIn:', err);
      setError(err.message || 'Failed to generate authentication link');
      setLoading(false);
    }
  };

  /**
   * Handle reconnecting an existing account
   */
  const handleReconnect = async (accountId: string) => {
    setLoading(true);
    setError(null);

    try {
      const response = await linkedInAuthService.reconnectAccount(accountId);
      const authUrl = response.data.url;

      // Open reconnect flow in popup
      const popup = window.open(
        authUrl,
        'Reconnect LinkedIn',
        'width=600,height=700,scrollbars=yes,resizable=yes'
      );

      const checkClosed = setInterval(() => {
        if (popup?.closed) {
          clearInterval(checkClosed);
          setTimeout(() => {
            loadAccounts();
            setLoading(false);
          }, 2000);
        }
      }, 1000);

    } catch (err: any) {
      console.error('Failed to reconnect:', err);
      setError(err.message || 'Failed to reconnect account');
      setLoading(false);
    }
  };

  return (
    <div className="linkedin-auth-container">
      <h2>LinkedIn Accounts</h2>

      {error && (
        <div className="error-message" style={{ color: 'red', marginBottom: '1rem' }}>
          {error}
        </div>
      )}

      {/* Connect Button - Show if no accounts or want to add more */}
      <button
        onClick={handleConnectLinkedIn}
        disabled={loading}
        className="connect-button"
        style={{
          padding: '12px 24px',
          backgroundColor: '#0077b5',
          color: 'white',
          border: 'none',
          borderRadius: '4px',
          cursor: loading ? 'not-allowed' : 'pointer',
          fontSize: '16px',
          fontWeight: 'bold',
          marginBottom: '2rem',
        }}
      >
        {loading ? 'Connecting...' : '🔗 Connect LinkedIn Account'}
      </button>

      {/* List of Connected Accounts */}
      {accounts.length > 0 && (
        <div className="accounts-list">
          <h3>Connected Accounts ({accounts.length})</h3>
          {accounts.map((account) => (
            <div
              key={account.id}
              className="account-card"
              style={{
                border: '1px solid #ddd',
                borderRadius: '8px',
                padding: '1rem',
                marginBottom: '1rem',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div>
                <h4>{account.profileName || 'LinkedIn Account'}</h4>
                <p style={{ color: '#666', fontSize: '14px' }}>
                  Status: <span style={{ 
                    color: account.isActive ? 'green' : 'orange',
                    fontWeight: 'bold'
                  }}>
                    {account.status}
                  </span>
                </p>
                {account.profileUrl && (
                  <a
                    href={account.profileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: '#0077b5', textDecoration: 'none' }}
                  >
                    View Profile →
                  </a>
                )}
              </div>
              <div>
                {account.status === 'CREDENTIALS' && (
                  <button
                    onClick={() => handleReconnect(account.id)}
                    disabled={loading}
                    style={{
                      padding: '8px 16px',
                      backgroundColor: '#ff9800',
                      color: 'white',
                      border: 'none',
                      borderRadius: '4px',
                      cursor: loading ? 'not-allowed' : 'pointer',
                    }}
                  >
                    Reconnect
                  </button>
                )}
                {account.isActive && (
                  <span style={{ color: 'green', fontWeight: 'bold' }}>✓ Active</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {accounts.length === 0 && !loading && (
        <p style={{ color: '#666', fontStyle: 'italic' }}>
          No LinkedIn accounts connected. Click the button above to connect your first account.
        </p>
      )}
    </div>
  );
};

export default LinkedInAuth;
```

### Step 3: Handle Success/Failure Redirects

Create pages to handle redirects from Unipile:

```tsx
// pages/LinkedInAuthSuccess.tsx
import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

const LinkedInAuthSuccess: React.FC = () => {
  const navigate = useNavigate();

  useEffect(() => {
    // Show success message
    alert('LinkedIn account connected successfully!');

    // Redirect to accounts page after 2 seconds
    setTimeout(() => {
      navigate('/linkedin/accounts');
    }, 2000);
  }, [navigate]);

  return (
    <div style={{ textAlign: 'center', padding: '2rem' }}>
      <h2>✅ Success!</h2>
      <p>Your LinkedIn account has been connected successfully.</p>
      <p>Redirecting...</p>
    </div>
  );
};

export default LinkedInAuthSuccess;
```

```tsx
// pages/LinkedInAuthFailure.tsx
import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

const LinkedInAuthFailure: React.FC = () => {
  const navigate = useNavigate();

  useEffect(() => {
    // Show error message
    alert('Failed to connect LinkedIn account. Please try again.');

    // Redirect back after 2 seconds
    setTimeout(() => {
      navigate('/linkedin/accounts');
    }, 2000);
  }, [navigate]);

  return (
    <div style={{ textAlign: 'center', padding: '2rem' }}>
      <h2>❌ Connection Failed</h2>
      <p>We couldn't connect your LinkedIn account. Please try again.</p>
      <p>Redirecting...</p>
    </div>
  );
};

export default LinkedInAuthFailure;
```

### Step 4: Add Routes

```tsx
// App.tsx or your router file
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import LinkedInAuth from './components/LinkedInAuth';
import LinkedInAuthSuccess from './pages/LinkedInAuthSuccess';
import LinkedInAuthFailure from './pages/LinkedInAuthFailure';

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/linkedin/accounts" element={<LinkedInAuth />} />
        <Route path="/linkedin/auth/success" element={<LinkedInAuthSuccess />} />
        <Route path="/linkedin/auth/failure" element={<LinkedInAuthFailure />} />
      </Routes>
    </BrowserRouter>
  );
}
```

---

## 🔄 Complete Flow

### First Time Connection:

```
1. User clicks "Connect LinkedIn" button
   ↓
2. Frontend calls: POST /api/v1/unipile/auth/linkedin
   ↓
3. Backend generates Hosted Auth Wizard link
   ↓
4. Frontend receives URL and opens it in popup
   ↓
5. User authenticates on Unipile's hosted page
   ↓
6. Unipile calls backend webhook: POST /api/v1/unipile/auth/callback
   ↓
7. Backend stores LinkedIn account in database
   ↓
8. User is redirected to success/failure URL
   ↓
9. Frontend reloads accounts list
```

### Reconnection Flow:

```
1. User sees account with "CREDENTIALS" status
   ↓
2. User clicks "Reconnect" button
   ↓
3. Frontend calls: POST /api/v1/unipile/auth/reconnect
   ↓
4. Backend generates reconnect link
   ↓
5. User authenticates again
   ↓
6. Account status updated to "OK"
```

---

## 🎨 Enhanced React Component (With Better UX)

```tsx
// components/LinkedInAuthEnhanced.tsx
import React, { useState, useEffect } from 'react';
import { linkedInAuthService, LinkedInAccount } from '../services/linkedinAuth.service';

const LinkedInAuthEnhanced: React.FC = () => {
  const [accounts, setAccounts] = useState<LinkedInAccount[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    loadAccounts();
    // Poll for account updates after connecting
    const interval = setInterval(loadAccounts, 5000);
    return () => clearInterval(interval);
  }, []);

  const loadAccounts = async () => {
    try {
      const response = await linkedInAuthService.getAccounts();
      setAccounts(response.data);
    } catch (err: any) {
      console.error('Failed to load accounts:', err);
    }
  };

  const handleConnectLinkedIn = async () => {
    setConnecting(true);
    setError(null);

    try {
      const response = await linkedInAuthService.generateAuthLink();
      const authUrl = response.data.url;

      // Open in popup
      const width = 600;
      const height = 700;
      const left = (window.screen.width - width) / 2;
      const top = (window.screen.height - height) / 2;

      const popup = window.open(
        authUrl,
        'LinkedIn Authentication',
        `width=${width},height=${height},left=${left},top=${top},scrollbars=yes,resizable=yes`
      );

      if (!popup) {
        throw new Error('Popup blocked. Please allow popups for this site.');
      }

      // Monitor popup
      const checkClosed = setInterval(() => {
        if (popup.closed) {
          clearInterval(checkClosed);
          setConnecting(false);
          // Wait a bit for webhook to process, then reload
          setTimeout(loadAccounts, 3000);
        }
      }, 1000);

    } catch (err: any) {
      setError(err.message);
      setConnecting(false);
    }
  };

  return (
    <div style={{ maxWidth: '800px', margin: '0 auto', padding: '2rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem' }}>
        <h1>LinkedIn Integration</h1>
        <button
          onClick={handleConnectLinkedIn}
          disabled={connecting || loading}
          style={{
            padding: '12px 24px',
            backgroundColor: connecting ? '#ccc' : '#0077b5',
            color: 'white',
            border: 'none',
            borderRadius: '6px',
            cursor: connecting ? 'not-allowed' : 'pointer',
            fontSize: '16px',
            fontWeight: 'bold',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          {connecting ? (
            <>
              <span className="spinner">⏳</span> Connecting...
            </>
          ) : (
            <>
              <span>🔗</span> Connect LinkedIn
            </>
          )}
        </button>
      </div>

      {error && (
        <div style={{
          padding: '1rem',
          backgroundColor: '#fee',
          border: '1px solid #fcc',
          borderRadius: '4px',
          color: '#c33',
          marginBottom: '1rem',
        }}>
          {error}
        </div>
      )}

      {connecting && (
        <div style={{
          padding: '1rem',
          backgroundColor: '#e3f2fd',
          border: '1px solid #2196f3',
          borderRadius: '4px',
          marginBottom: '1rem',
        }}>
          <p>🔐 Authentication window opened. Please complete the authentication process.</p>
          <p style={{ fontSize: '14px', color: '#666' }}>
            If the window didn't open, check your popup blocker settings.
          </p>
        </div>
      )}

      {accounts.length === 0 && !connecting && (
        <div style={{
          textAlign: 'center',
          padding: '3rem',
          backgroundColor: '#f5f5f5',
          borderRadius: '8px',
        }}>
          <p style={{ fontSize: '18px', color: '#666', marginBottom: '1rem' }}>
            No LinkedIn accounts connected yet
          </p>
          <p style={{ color: '#999' }}>
            Connect your LinkedIn account to start automating your outreach
          </p>
        </div>
      )}

      {accounts.length > 0 && (
        <div>
          <h2>Connected Accounts</h2>
          <div style={{ display: 'grid', gap: '1rem' }}>
            {accounts.map((account) => (
              <div
                key={account.id}
                style={{
                  border: '1px solid #ddd',
                  borderRadius: '8px',
                  padding: '1.5rem',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  backgroundColor: account.isActive ? '#fff' : '#fff9e6',
                }}
              >
                <div style={{ flex: 1 }}>
                  <h3 style={{ margin: 0, marginBottom: '0.5rem' }}>
                    {account.profileName || 'LinkedIn Account'}
                  </h3>
                  <div style={{ display: 'flex', gap: '1rem', fontSize: '14px', color: '#666' }}>
                    <span>
                      Status: <strong style={{
                        color: account.status === 'OK' ? 'green' : 'orange'
                      }}>
                        {account.status}
                      </strong>
                    </span>
                    <span>•</span>
                    <span>
                      Connected: {new Date(account.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  {account.profileUrl && (
                    <a
                      href={account.profileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        color: '#0077b5',
                        textDecoration: 'none',
                        fontSize: '14px',
                        marginTop: '0.5rem',
                        display: 'inline-block',
                      }}
                    >
                      View Profile →
                    </a>
                  )}
                </div>
                <div>
                  {account.status === 'CREDENTIALS' ? (
                    <button
                      onClick={() => {
                        setConnecting(true);
                        linkedInAuthService.reconnectAccount(account.id)
                          .then((response) => {
                            const popup = window.open(
                              response.data.url,
                              'Reconnect LinkedIn',
                              'width=600,height=700'
                            );
                            const checkClosed = setInterval(() => {
                              if (popup?.closed) {
                                clearInterval(checkClosed);
                                setConnecting(false);
                                setTimeout(loadAccounts, 3000);
                              }
                            }, 1000);
                          })
                          .catch((err) => {
                            setError(err.message);
                            setConnecting(false);
                          });
                      }}
                      disabled={connecting}
                      style={{
                        padding: '8px 16px',
                        backgroundColor: connecting ? '#ccc' : '#ff9800',
                        color: 'white',
                        border: 'none',
                        borderRadius: '4px',
                        cursor: connecting ? 'not-allowed' : 'pointer',
                        fontWeight: 'bold',
                      }}
                    >
                      {connecting ? 'Reconnecting...' : 'Reconnect'}
                    </button>
                  ) : (
                    <span style={{
                      color: 'green',
                      fontWeight: 'bold',
                      fontSize: '14px',
                    }}>
                      ✓ Active
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default LinkedInAuthEnhanced;
```

---

## ⚠️ Error Handling

### Common Errors:

1. **Popup Blocked**
   ```typescript
   if (!popup) {
     setError('Popup blocked. Please allow popups for this site.');
   }
   ```

2. **Authentication Failed**
   - User will be redirected to `/linkedin/auth/failure`
   - Show error message and allow retry

3. **Network Errors**
   ```typescript
   try {
     await linkedInAuthService.generateAuthLink();
   } catch (err) {
     if (err.message.includes('Network')) {
       setError('Network error. Please check your connection.');
     } else {
       setError(err.message);
     }
   }
   ```

---

## 🔄 Reconnecting Accounts

When an account status changes to `CREDENTIALS` (needs reconnection):

```tsx
const handleReconnect = async (accountId: string) => {
  try {
    const response = await linkedInAuthService.reconnectAccount(accountId);
    // Open reconnect flow (same as connect)
    window.open(response.data.url, 'Reconnect LinkedIn', 'width=600,height=700');
  } catch (err) {
    setError('Failed to reconnect account');
  }
};
```

---

## 🐛 Troubleshooting

### Issue: Popup doesn't open
**Solution:** Check browser popup blocker settings. Add your domain to allowed sites.

### Issue: Account not appearing after connection
**Solution:** 
- Wait a few seconds for webhook to process
- Check backend logs for webhook callback
- Manually refresh accounts list

### Issue: "Unauthorized" error
**Solution:** 
- Check if access token is valid
- Ensure token is included in Authorization header
- Token might be expired - refresh it

### Issue: Webhook callback not received
**Solution:**
- Check `UNIPILE_WEBHOOK_URL` in backend `.env`
- For local development, use ngrok
- Verify webhook endpoint is accessible

---

## 📝 Environment Variables

Make sure these are set in your backend `.env`:

```env
UNIPILE_DSN=https://apiXXX.unipile.com:XXX
UNIPILE_ACCESS_TOKEN=your-api-key
API_BASE_URL=http://localhost:8000
CLIENT_URL=http://localhost:3000
```

And in your frontend `.env`:

```env
REACT_APP_API_URL=http://localhost:8000
```

---

## ✅ Summary

1. **Backend** generates Hosted Auth Wizard link
2. **Frontend** opens link in popup
3. **User** authenticates on Unipile's page
4. **Unipile** calls backend webhook
5. **Backend** stores account
6. **User** redirected to success page
7. **Frontend** reloads accounts

This approach is secure, user-friendly, and handles all authentication complexities automatically!
