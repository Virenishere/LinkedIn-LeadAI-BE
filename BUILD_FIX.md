# Fixing Prisma Build Error on Windows

## Error: EPERM: operation not permitted

This error occurs when Prisma tries to replace the query engine DLL file, but it's locked by another process.

## Quick Fix Steps

### Option 1: Automatic Fix (Recommended - Now Built-in!)

The `prisma:generate` command now automatically cleans locked files before generating:

```bash
npm run prisma:generate
```

This will:
- Stop any running Node.js processes
- Wait for locked files to be released
- Clean the generated directory
- Generate Prisma client

### Option 2: Clean and Rebuild

1. **Stop all running Node.js processes:**
   - Close any running servers (`npm run dev`, `npm start`)
   - Close Prisma Studio if open
   - Close any IDEs/editors that might have files locked

2. **Clean Prisma generated files:**
   ```bash
   npm run clean:prisma
   ```

3. **Rebuild:**
   ```bash
   npm run build
   ```

### Option 2: Manual Cleanup

If the script doesn't work, manually delete these folders:

1. Delete `backend/src/generated/` folder
2. Delete `backend/node_modules/.prisma/` folder
3. Run `npm run prisma:generate`
4. Run `npm run build`

### Option 3: Use Clean Build Script

```bash
npm run build:clean
```

This will automatically clean Prisma files before building.

## Prevention Tips

1. **Always stop servers before building:**
   - Use `Ctrl+C` to stop running `npm run dev`
   - Close Prisma Studio before building

2. **If using VS Code:**
   - Close any open files in the `src/generated/` folder
   - Restart VS Code if files seem locked

3. **Check for locked files:**
   - Use Process Explorer or Task Manager to find processes using `.node` files
   - Kill any Node.js processes that might be holding the file

## Alternative: Build in WSL Terminal

If you're on Windows, try building in a WSL terminal instead:
```bash
wsl
cd /mnt/d/Codes/WebDevProjects/linkedin-lead-generation-saas/backend
npm run build
```

## Still Having Issues?

1. Restart your computer (this will release all file locks)
2. Run as Administrator (right-click terminal → Run as Administrator)
3. Check antivirus software isn't scanning the files
4. Temporarily disable antivirus during build
