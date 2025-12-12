# Backend Build Scripts

## Available Scripts

### `clean-prisma.js`
Removes Prisma generated files to reset the Prisma client generation.

**When to use:**
- If you're having issues with stale Prisma client
- Before regenerating Prisma client from scratch
- When switching between different database schemas

**Usage:**
```bash
npm run clean
```

### `postbuild.js`
Copies Prisma generated files from `src/generated` to `dist/generated` after TypeScript compilation.

**When it runs:**
- Automatically runs after `npm run build`
- Part of the build pipeline

**What it does:**
- Ensures Prisma client is available in the dist folder
- Required for the production build to work correctly

## Build Process

The build process follows these steps:

1. **Generate Prisma Client** (`npm run prisma:generate`)
   - Generates Prisma client to `src/generated/prisma`
   - Based on your schema at `src/db/prisma/schema.prisma`

2. **Compile TypeScript** (`tsc`)
   - Compiles all TypeScript files from `src/` to `dist/`
   - Uses configuration from `tsconfig.json`

3. **Copy Prisma Files** (`node scripts/postbuild.js`)
   - Copies generated Prisma client to `dist/generated/`
   - Ensures runtime has access to Prisma client

## NPM Scripts Reference

```json
{
  "dev": "tsx watch ./src/index.ts",           // Development mode with hot reload
  "build": "npm run prisma:generate && tsc && node scripts/postbuild.js",  // Full production build
  "start": "node dist/index.js",               // Start production server
  "prisma:generate": "prisma generate",        // Generate Prisma client only
  "prisma:migrate": "prisma migrate dev",      // Run database migrations
  "prisma:studio": "prisma studio",            // Open Prisma Studio GUI
  "prisma:push": "prisma db push",             // Push schema to database
  "clean": "node scripts/clean-prisma.js"      // Clean Prisma generated files
}
```

## Troubleshooting

### Build stops/hangs
- The previous build scripts were trying to kill Node processes which caused hangs in WSL
- **Fixed:** Removed complex pre-build scripts, simplified to basic Prisma generate + TypeScript compile

### Prisma client not found at runtime
- **Solution:** Run `npm run build` which includes the postbuild step
- The postbuild script copies Prisma client to dist folder

### EPERM or file locking errors (Windows)
- **Solution:** Run `npm run clean` to remove locked files
- Close any running dev servers or IDEs that might have files locked

## Notes

- All scripts use ES modules (`import`/`export`)
- Scripts are cross-platform (Windows/Linux/macOS)
- Build process is now simple and predictable
- No unnecessary complexity or process killing
