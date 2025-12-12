# Backend Quick Start Guide

## 🚀 Available Commands

### Development
```bash
npm run dev              # Start dev server with hot reload (port 8000)
```

### Build & Deploy
```bash
npm run build            # Build for production
npm start                # Start production server
```

### Database (Prisma)
```bash
npm run prisma:generate  # Generate Prisma client
npm run prisma:migrate   # Run database migrations (dev)
npm run prisma:push      # Push schema to database (no migrations)
npm run prisma:studio    # Open Prisma Studio (GUI)
```

### Maintenance
```bash
npm run clean            # Clean Prisma generated files
npm run format           # Format code with Prettier
npm run format:check     # Check code formatting
```

### Testing
```bash
node scripts/test-webhook.js              # Test Unipile webhooks
node scripts/test-webhook.js http://prod  # Test on production
```

## 📁 Project Structure

```
backend/
├── src/
│   ├── index.ts                    # Entry point
│   ├── config/                     # Configuration files
│   ├── db/
│   │   └── prisma/
│   │       ├── schema.prisma       # Database schema
│   │       └── client.ts           # Prisma client instance
│   ├── generated/
│   │   └── prisma/                 # Generated Prisma client (auto-generated)
│   ├── routes/                     # API routes
│   ├── modules/                    # Business logic
│   ├── middlewares/                # Express middlewares
│   ├── services/                   # External services (Stripe, Unipile, etc.)
│   └── utils/                      # Utility functions
│
├── dist/                           # Compiled JavaScript (production)
├── scripts/                        # Build & utility scripts
└── package.json                    # Dependencies & scripts
```

## 🔧 Environment Setup

1. **Copy environment file:**
   ```bash
   cp .env.example .env
   ```

2. **Configure required variables:**
   ```env
   DATABASE_URL=postgresql://user:pass@host:5432/dbname
   JWT_SECRET=your-secret-key
   STRIPE_SECRET_KEY=sk_...
   UNIPILE_API_KEY=your-api-key
   ```

3. **Install dependencies:**
   ```bash
   npm install
   ```

4. **Setup database:**
   ```bash
   npm run prisma:migrate
   ```

5. **Start development:**
   ```bash
   npm run dev
   ```

## 🏗️ Build Process

The build follows these steps:

1. **Generate Prisma Client**
   ```
   prisma generate → src/generated/prisma/
   ```

2. **Compile TypeScript**
   ```
   tsc → src/ to dist/
   ```

3. **Copy Prisma Files**
   ```
   copy src/generated/ → dist/generated/
   ```

## 🐛 Troubleshooting

### Build fails or hangs
```bash
npm run clean      # Clean Prisma files
npm run build      # Try build again
```

### Prisma client not found
```bash
npm run prisma:generate   # Regenerate Prisma client
```

### Database connection issues
- Check `DATABASE_URL` in `.env`
- Ensure PostgreSQL is running
- Test connection: `npm run prisma:studio`

### Port already in use
```bash
# Find process using port 8000
lsof -i :8000       # macOS/Linux
netstat -ano | findstr :8000   # Windows

# Kill the process or change PORT in .env
```

## 📊 Monitoring

### View logs in development
```bash
npm run dev
# Logs appear in console with timestamps
```

### View stored webhooks
```bash
curl http://localhost:8000/api/v1/webhooks/debug
```

### Check Prisma Studio
```bash
npm run prisma:studio
# Opens GUI at http://localhost:5555
```

## 🔐 Authentication

### Admin Routes
- POST `/api/v1/admin/auth/register` - Create admin account
- POST `/api/v1/admin/auth/login` - Admin login

### User Routes  
- POST `/api/v1/auth/signup` - User signup
- POST `/api/v1/auth/login` - User login
- POST `/api/v1/auth/refresh` - Refresh access token

### Protected Routes
Include JWT token in Authorization header:
```
Authorization: Bearer <your-jwt-token>
```

## 📚 API Documentation

See detailed API docs:
- `API_QUICK_REFERENCE.md` - Complete API reference
- `WEBHOOK_QUICK_START.md` - Webhook integration guide
- `LINKEDIN_AUTH_README.md` - LinkedIn integration guide

## 🎯 Common Tasks

### Add a new API route
1. Create route file in `src/routes/`
2. Add controller in `src/modules/`
3. Register route in `src/index.ts`

### Update database schema
1. Edit `src/db/prisma/schema.prisma`
2. Run `npm run prisma:migrate`
3. Prisma client auto-updates

### Add a new service
1. Create service in `src/services/`
2. Add configuration in `src/config/`
3. Use in controllers

## ⚡ Performance Tips

- Use Prisma's connection pooling
- Enable Redis for session management
- Use BullMQ for background jobs
- Implement rate limiting (already configured)

## 🔗 Key Files

| File | Purpose |
|------|---------|
| `src/index.ts` | Application entry point |
| `src/db/prisma/schema.prisma` | Database schema |
| `src/config/env.ts` | Environment configuration |
| `.env` | Environment variables |
| `package.json` | Dependencies & scripts |
| `tsconfig.json` | TypeScript configuration |

## 🆘 Need Help?

1. Check the docs in the project root
2. Review `BUILD_FIX_SUMMARY.md` for build issues
3. See `scripts/README.md` for script details
4. Check Prisma docs: https://www.prisma.io/docs

---

**Status:** ✅ Build system simplified and working  
**Last Updated:** Dec 12, 2025  
**Node Version:** v22.12.0  
**Prisma Version:** 6.19.0
