# Automation API Setup

## Issue
If you're getting the error: "Cannot read properties of undefined (reading 'create')", it means the Prisma client needs to be regenerated after adding the new `ConnectionAutomation` model.

## Steps to Fix

### 1. Generate Prisma Client
Run this command to regenerate the Prisma client with the new model:

```bash
cd backend
npm run prisma:generate
```

### 2. Create and Run Database Migration
Create a migration for the new `ConnectionAutomation` table:

```bash
npm run prisma:migrate
```

When prompted, enter a migration name like: `add_connection_automation`

### 3. Restart the Server
After running the migration, restart your backend server:

```bash
npm run dev
```

## Verification

After running the migration, you should see:
- A new migration file in `src/db/prisma/migrations/`
- The `ConnectionAutomation` model available in the generated Prisma client
- The new table created in your database

## API Endpoints

Once set up, the following endpoints will be available:

- `POST /api/v1/automations` - Create automation
- `GET /api/v1/automations` - Get all automations
- `GET /api/v1/automations/:id` - Get single automation
- `PATCH /api/v1/automations/:id` - Update automation
- `POST /api/v1/automations/:id/stop` - Stop automation
- `DELETE /api/v1/automations/:id` - Delete automation
- `GET /api/v1/automations/stats` - Get statistics
