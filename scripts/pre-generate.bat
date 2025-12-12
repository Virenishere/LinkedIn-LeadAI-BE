@echo off
REM Pre-generate script for Windows
REM Ensures Prisma can generate files by cleaning locked files

echo 🚀 Pre-generate script for Windows
echo.

REM Kill Node.js processes
echo 🔄 Checking for running Node.js processes...
taskkill /F /IM node.exe >nul 2>&1
if %errorlevel% equ 0 (
    echo    ✅ Stopped Node.js processes
) else (
    echo    ℹ️  No Node.js processes found or already stopped
)

REM Wait a moment for processes to fully terminate
timeout /t 2 /nobreak >nul

REM Clean generated directory
echo 🧹 Cleaning Prisma generated files...
if exist "src\generated\prisma" (
    echo    ⏳ Removing generated/prisma directory...
    rmdir /s /q "src\generated\prisma" 2>nul
    if %errorlevel% equ 0 (
        echo    ✅ Cleaned generated/prisma directory
    ) else (
        echo    ⚠️  Could not fully clean directory
        echo    💡 Try closing all Node.js processes and IDEs, then run again
        echo    💡 Or manually delete: src\generated\prisma\query_engine-windows.dll.node
        exit /b 1
    )
) else (
    echo    ℹ️  Generated directory does not exist
)

echo.
echo ✅ Pre-generate cleanup complete!
echo ✅ Ready to generate Prisma client!
