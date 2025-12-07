# Configuration Files

This directory contains all configuration modules for the LinkedIn Lead Generation SaaS backend.

## Files Overview

### Core Configuration

- **`app.ts`** - Main application configuration (server, JWT, security, database, etc.)
- **`index.ts`** - Centralized export for all config modules

### Service Integrations

- **`unipile.ts`** - Unipile API client for LinkedIn integration
- **`openai.ts`** - OpenAI/DeepSeek client for AI services
- **`stripe.ts`** - Stripe client for payment processing (optional - install with `npm install stripe`)
- **`email.ts`** - AWS SES client for email sending
- **`redis.ts`** - Redis connection for BullMQ queues (ioredis optional - install with `npm install ioredis @types/ioredis`)
- **`socket.ts`** - Socket.io configuration for WebSocket connections

## Usage

### Import all configs
```typescript
import { appConfig, unipile, openai, redisConnection, getStripe } from '@/config';
```

### Import specific configs
```typescript
import { appConfig } from '@/config/app.js';
import { unipile } from '@/config/unipile.js';
import { redisConnection } from '@/config/redis.js';
```

### Optional Dependencies

Some configs use optional dependencies that need to be installed:

```bash
# For Stripe (Week 5)
npm install stripe

# For direct Redis operations (optional - BullMQ works without it)
npm install ioredis @types/ioredis
```

## Configuration Validation

Configuration is automatically validated on import. Missing required environment variables will throw errors in production.

## Environment Variables

See the main `README.md` for a complete list of required environment variables.
