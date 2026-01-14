# Message Automation Frontend Integration Guide

## Overview

The backend now includes a complete automatic message automation system that:
1. **Automatically sends messages** when connections are accepted
2. **Handles responses** with AI-generated replies
3. **Manages follow-up sequences** (Message 1 → 2 → 3 → LTFU)
4. **Tracks all activity** in a message tracking panel

## Backend API Endpoints

### 1. Message Tracking Panel

#### GET `/api/v1/messages/tracking`
Get all prospects with message automation status.

**Query Parameters:**
- `status` - Filter by prospect status
- `leadStatus` - Filter by lead status (HOT_LEAD, QUALIFIED, LTFU, etc.)
- `followUpStage` - Filter by follow-up stage
- `limit` - Number of results (default: 100)
- `offset` - Pagination offset
- `search` - Search by name, company

**Response:**
```json
{
  "success": true,
  "total": 150,
  "stats": {
    "total": 150,
    "withMessages": 120,
    "replied": 45,
    "pendingFollowUp": 25,
    "inAutomation": 80,
    "paused": 5,
    "needsReview": 10,
    "byStage": {
      "MESSAGE_1_SENT": 30,
      "MESSAGE_2_SENT": 25,
      "MESSAGE_3_SENT": 15,
      "LTFU_ACTIVE": 10
    },
    "byLeadStatus": {
      "HOT_LEAD": 20,
      "QUALIFIED": 40,
      "LTFU": 15,
      "UNQUALIFIED": 60
    }
  },
  "data": [
    {
      "id": "prospect-id",
      "fullName": "John Doe",
      "company": "Acme Corp",
      "position": "CEO",
      "status": "ACCEPTED_REQUEST",
      "leadStatus": "QUALIFIED",
      "followUpStage": "MESSAGE_2_SENT",
      "messagesSentCount": 2,
      "messagesReceivedCount": 0,
      "hasReplied": false,
      "lastMessageSentAt": "2024-01-15T10:00:00Z",
      "nextFollowUpAt": "2024-01-19T09:00:00Z",
      "connectionAcceptedAt": "2024-01-12T14:30:00Z",
      "pausedAutomation": false,
      "reviewRequired": false,
      "messageStage": 2,
      "automationStatus": "ACTIVE",
      "nextAction": "Next follow-up in 4 days"
    }
  ]
}
```

#### GET `/api/v1/messages/tracking/:prospectId`
Get detailed message tracking for a specific prospect.

**Response:**
```json
{
  "success": true,
  "data": {
    "prospect": {
      "id": "prospect-id",
      "fullName": "John Doe",
      "messageStage": 2,
      "automationStatus": "ACTIVE",
      "nextAction": "Next follow-up in 4 days",
      ...
    },
    "messageHistory": [...],
    "timeline": [
      {
        "type": "CONNECTION_ACCEPTED",
        "timestamp": "2024-01-12T14:30:00Z",
        "message": "Connection request accepted"
      },
      {
        "type": "MESSAGE_SENT",
        "timestamp": "2024-01-13T09:00:00Z",
        "message": "Message 1 sent",
        "stage": 1
      },
      ...
    ]
  }
}
```

## Automation Flow

### 1. Connection Accepted → Message 1
- When a connection is accepted (via webhook from `/api/v1/automations`)
- System automatically:
  1. Analyzes profile with AI
  2. Generates personalized message
  3. Sends Message 1
  4. Schedules Message 2 (after 3 days)

### 2. Message 1 → Message 2 (3 days)
- If no response after 3 days
- System automatically sends Message 2
- Schedules Message 3 (after 4 days)

### 3. Message 2 → Message 3 (4 days)
- If no response after 4 days
- System automatically sends Message 3
- Then applies LTFU logic

### 4. After Message 3 → LTFU
- System checks lead status:
  - **HOT_LEAD** → Follow-up in 1 day
  - **QUALIFIED** → Follow-up in 2 days
  - **LTFU** → Follow-up in 35 days
  - **UNQUALIFIED** → Flag for Review (no automation)

### 5. Response Handling
- When prospect replies:
  - System generates AI response
  - Sends prompt-based message
  - Marks as "REPLIED"
  - Stops automation sequence

## Frontend Implementation

### Message Tracking Panel Component

```tsx
// Example React component
import { useState, useEffect } from 'react';

function MessageTrackingPanel() {
  const [prospects, setProspects] = useState([]);
  const [stats, setStats] = useState(null);
  const [filters, setFilters] = useState({
    status: '',
    leadStatus: '',
    followUpStage: '',
    search: '',
  });

  useEffect(() => {
    fetchTrackingData();
  }, [filters]);

  const fetchTrackingData = async () => {
    const params = new URLSearchParams(filters);
    const response = await fetch(`/api/v1/messages/tracking?${params}`);
    const data = await response.json();
    
    setProspects(data.data);
    setStats(data.stats);
  };

  return (
    <div className="message-tracking-panel">
      {/* Statistics Cards */}
      <div className="stats-grid">
        <StatCard label="Total Prospects" value={stats?.total} />
        <StatCard label="In Automation" value={stats?.inAutomation} />
        <StatCard label="Replied" value={stats?.replied} />
        <StatCard label="Pending Follow-up" value={stats?.pendingFollowUp} />
        <StatCard label="Needs Review" value={stats?.needsReview} />
      </div>

      {/* Filters */}
      <div className="filters">
        <select onChange={(e) => setFilters({...filters, leadStatus: e.target.value})}>
          <option value="">All Lead Statuses</option>
          <option value="HOT_LEAD">Hot Lead</option>
          <option value="QUALIFIED">Qualified</option>
          <option value="LTFU">LTFU</option>
          <option value="UNQUALIFIED">Unqualified</option>
        </select>
        
        <select onChange={(e) => setFilters({...filters, followUpStage: e.target.value})}>
          <option value="">All Stages</option>
          <option value="MESSAGE_1_SENT">Message 1 Sent</option>
          <option value="MESSAGE_2_SENT">Message 2 Sent</option>
          <option value="MESSAGE_3_SENT">Message 3 Sent</option>
          <option value="LTFU_ACTIVE">LTFU Active</option>
          <option value="REPLIED">Replied</option>
        </select>

        <input
          type="text"
          placeholder="Search by name or company..."
          onChange={(e) => setFilters({...filters, search: e.target.value})}
        />
      </div>

      {/* Prospects Table */}
      <table className="prospects-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Company</th>
            <th>Message Stage</th>
            <th>Lead Status</th>
            <th>Messages Sent</th>
            <th>Replied</th>
            <th>Next Follow-up</th>
            <th>Status</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {prospects.map((prospect) => (
            <tr key={prospect.id}>
              <td>{prospect.fullName}</td>
              <td>{prospect.company}</td>
              <td>
                {prospect.messageStage === 1 && 'Message 1'}
                {prospect.messageStage === 2 && 'Message 2'}
                {prospect.messageStage === 3 && 'Message 3'}
                {prospect.messageStage === 'LTFU' && 'LTFU'}
                {prospect.messageStage === 'REPLIED' && 'Replied'}
              </td>
              <td>
                <Badge status={prospect.leadStatus}>
                  {prospect.leadStatus}
                </Badge>
              </td>
              <td>{prospect.messagesSentCount}</td>
              <td>
                {prospect.hasReplied ? (
                  <span className="badge success">Yes</span>
                ) : (
                  <span className="badge">No</span>
                )}
              </td>
              <td>
                {prospect.nextFollowUpAt ? (
                  formatDate(prospect.nextFollowUpAt)
                ) : (
                  'N/A'
                )}
              </td>
              <td>
                <Badge status={prospect.automationStatus}>
                  {prospect.automationStatus}
                </Badge>
              </td>
              <td>
                <button onClick={() => viewDetails(prospect.id)}>
                  View Details
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
```

### Prospect Details Modal

```tsx
function ProspectDetailsModal({ prospectId }) {
  const [details, setDetails] = useState(null);

  useEffect(() => {
    fetch(`/api/v1/messages/tracking/${prospectId}`)
      .then(res => res.json())
      .then(data => setDetails(data.data));
  }, [prospectId]);

  return (
    <Modal>
      <h2>{details?.prospect.fullName}</h2>
      
      {/* Timeline */}
      <div className="timeline">
        {details?.timeline.map((event, i) => (
          <div key={i} className="timeline-item">
            <div className="timeline-date">{formatDate(event.timestamp)}</div>
            <div className="timeline-content">
              <strong>{event.type}</strong>
              <p>{event.message}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Message History */}
      <div className="message-history">
        {details?.messageHistory.map((msg, i) => (
          <div key={i} className="message-item">
            <div className="message-type">{msg.type}</div>
            <div className="message-time">{formatDate(msg.timestamp)}</div>
            <div className="message-content">
              {JSON.stringify(msg.payload, null, 2)}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
```

## Automation Status Indicators

- **ACTIVE** - Automation is running, next follow-up scheduled
- **REPLIED** - Prospect replied, automation stopped
- **PAUSED** - Automation manually paused
- **REVIEW_REQUIRED** - Needs manual review (UNQUALIFIED status)
- **LTFU_ACTIVE** - In long-term follow-up cycle
- **PENDING** - Connection accepted, waiting for Message 1

## Lead Status Colors

- **HOT_LEAD** - Red/Orange (urgent)
- **QUALIFIED** - Green (good)
- **LTFU** - Blue (long-term)
- **UNQUALIFIED** - Gray (needs qualification)
- **REVIEW** - Yellow (needs attention)
- **DISQUALIFIED** - Red (stopped)

## Features to Display

1. **Real-time Updates** - Poll every 30 seconds or use WebSocket
2. **Filtering** - By status, lead status, stage, search
3. **Sorting** - By next follow-up date, last message sent, etc.
4. **Bulk Actions** - Pause/resume automation for multiple prospects
5. **Export** - Export tracking data to CSV
6. **Notifications** - Alert when follow-ups are due or replies received

## Cron Job Schedule

The automation runs automatically via cron:
- **Every 30 minutes** - Processes new connections and due follow-ups
- **Background processing** - Doesn't block API requests
- **Automatic retries** - Failed messages are retried

## Testing

1. Accept a connection request
2. Check message tracking panel - should show "Message 1 sent"
3. Wait 3 days (or manually trigger) - should show "Message 2 sent"
4. Wait 4 more days - should show "Message 3 sent"
5. Check LTFU status - should show next follow-up date based on lead status
