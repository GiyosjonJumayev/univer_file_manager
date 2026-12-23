@echo off
chcp 65001 >nul
REM Birinchi marta o'rnatish (Windows).
REM Talab: Node.js 20+ (https://nodejs.org) va PostgreSQL 13+ (https://www.postgresql.org/download/windows/)
cd /d %~dp0
call npm install --omit=dev || goto :err
call npm run init-env
echo.
echo .env fayli ochiladi: DATABASE_URL qatoriga PostgreSQL login va parolini yozing, saqlang va yoping.
notepad .env
call npm run migrate || goto :err
echo.
echo Administrator hisobini yarating:
call npm run create-admin
echo.
echo Tayyor. Ishga tushirish: start_windows.bat
pause
exit /b 0
:err
echo.
echo Xatolik yuz berdi. PostgreSQL ishlayotganini va .env dagi DATABASE_URL to'g'riligini tekshiring.
pause
exit /b 1
