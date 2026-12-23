#!/usr/bin/env bash
# Birinchi marta o'rnatish (Linux). Talab: Node.js 20+ va PostgreSQL 13+.
set -e
cd "$(dirname "$0")"
npm install --omit=dev
npm run init-env
echo
echo ".env faylida DATABASE_URL ni PostgreSQL login/paroli bilan to'ldiring."
read -r -p "Tahrirlash uchun Enter bosing (bekor qilish: Ctrl+C)..." _
"${EDITOR:-nano}" .env
npm run migrate
echo "Administrator hisobini yarating:"
npm run create-admin
echo "Tayyor. Ishga tushirish: npm start"
