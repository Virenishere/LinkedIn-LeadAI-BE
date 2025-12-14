# Build Troubleshooting Guide

## Windows EPERM Error (Locked DLL File)

If you get this error:
```
EPERM: operation not permitted, rename '...query_engine-windows.dll.node.tmp...' -> '...query_engine-windows.dll.node'
```

This means a Node.js process is locking the Prisma query engine file.

### Quick Fix:

1. **Stop all Node.js processes:**
   ```bash
   npm run stop-node
   ```
   
   Or manually:
   - Press `Ctrl+C` in all terminals running `npm run dev` or `npm start`
   - Or open Task Manager (`Ctrl+Shift+Esc`) and end all `node.exe` processes
   - Or run in PowerShell/CMD: `taskkill /F /IM node.exe`

2. **Manually delete the locked file:**
   - Navigate to: `backend\src\generated\prisma\`
   - Delete: `query_engine-windows.dll.node`
   - Also delete any `.tmp` files

3. **Run build again:**
   ```bash
   npm run build
   ```

### Alternative: Skip Prisma Generation

If Prisma client is already generated and up-to-date, you can skip generation:

```bash
# Just compile TypeScript
npx tsc

# Then copy generated files
node scripts/postbuild.js
```

### Check Running Processes

To see what Node processes are running:

```bash
npm run check-node
```
