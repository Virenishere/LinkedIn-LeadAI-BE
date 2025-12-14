# Why EPERM Error Occurs

## Root Cause

The `EPERM: operation not permitted` error happens because **Windows locks files that are in use**.

### The Process:

1. **When Prisma Client is Used**: 
   - Any Node.js process that imports/uses Prisma loads `query_engine-windows.dll.node` into memory
   - Windows locks this file to prevent modification while it's in use

2. **When Prisma Tries to Regenerate**:
   - Creates a new temp file: `query_engine-windows.dll.node.tmp26112`
   - Tries to delete the old file: `query_engine-windows.dll.node` ❌ **FAILS - FILE IS LOCKED**
   - Tries to rename temp file to old filename ❌ **FAILS - CAN'T RENAME BECAUSE OLD FILE STILL EXISTS**

## What's Locking the File?

Common causes:

1. **Backend Server Running** (`npm run dev`)
   - Most common cause
   - Solution: Stop the server (`Ctrl+C` or `npm run stop-node`)

2. **Another Node Process**
   - Test scripts, build processes, etc.
   - Solution: Check with `npm run check-node` and stop them

3. **IDE/Editor**
   - VS Code, WebStorm, etc. may have the file open
   - Solution: Close and reopen your IDE

4. **Antivirus/Windows Defender**
   - Scanning the DLL file
   - Solution: Add exception or wait for scan to complete

5. **File Explorer**
   - Having the folder open in File Explorer
   - Solution: Close File Explorer windows

## Solutions (in order of preference)

### 1. Stop All Node Processes ⭐ RECOMMENDED
```bash
npm run stop-node
# Or manually:
taskkill /F /IM node.exe
```

Then delete the file manually and rebuild:
- Delete: `backend\src\generated\prisma\query_engine-windows.dll.node`
- Run: `npm run build`

### 2. Skip Prisma Generation (if client exists)
```bash
npm run build:skip-prisma
```
Only works if Prisma client is already generated and up-to-date.

### 3. Check What's Locking It
```bash
npm run force-unlock
```
This will show you which processes are running.

### 4. Restart Computer
If nothing else works, restart your computer to release all file locks.

## Prevention

- Always stop your dev server before running `npm run build`
- Use `npm run build:skip-prisma` if you haven't changed your Prisma schema
- Consider using a different output directory for Prisma in development
