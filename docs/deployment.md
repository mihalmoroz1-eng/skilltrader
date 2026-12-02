# Развёртывание Skill Trader

Skill Trader — это SPA (React/Vite) + Express/tRPC + MySQL (через Drizzle). Харнесс приложения бесплатен; платится только за модель (см. README). Ниже — два пути: локальная разработка и Docker.

## 1. Локальная разработка (Windows, без Docker)

1. Установите зависимости: `pnpm install`.
2. Поднимите MySQL-совместимую базу. Портативную MariaDB без прав администратора можно запустить скриптом [`scripts/start-mariadb.ps1`](../scripts/start-mariadb.ps1) (он стартует `mariadbd` на `127.0.0.1:3306`).
3. Создайте базу и пользователя, если ещё не созданы:
   ```bash
   mysql -uroot -proot -e "CREATE DATABASE IF NOT EXISTS skilltrader CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
   ```
4. Скопируйте `.env.example` в `.env`, заполните `DATABASE_URL`, админ-креды и секрет сессии. Хеш пароля генерируется командой `node scripts/generate-admin-credentials.mjs`.
5. Примените миграции один раз:
   ```bash
   pnpm db:migrate
   ```
6. Запустите: `pnpm dev` → http://localhost:3000.

Проверка: `GET /api/ready` должен вернуть `{"status":"ready"}` (подтверждает доступность базы), `GET /api/health` — `{"status":"ok"}`.

## 2. Docker Compose

```bash
# Требуются переменные администратора (см. .env.example).
export SKILL_TRADER_ADMIN_EMAIL=admin@example.com
export SKILL_TRADER_ADMIN_PASSWORD_HASH='scrypt$...'
export AUTH_SESSION_SECRET='...'

docker compose up --build
```

Образ `app` запускает production-сборку на порту 3000 и ждёт готовности базы. Миграции примените один раз с хост-машины (база проброшена на `127.0.0.1:3306`):

```bash
DATABASE_URL=mysql://root:root@127.0.0.1:3306/skilltrader pnpm db:migrate
```

## 3. Переменные окружения

Полный список с комментариями — в [`.env.example`](../.env.example). Критичные для запуска: `DATABASE_URL`, `SKILL_TRADER_ADMIN_EMAIL`, `SKILL_TRADER_ADMIN_PASSWORD_HASH`, `AUTH_SESSION_SECRET`. Для ИИ дополнительно нужен настроенный серверный провайдер модели (`MANUS_*` или `OLLAMA_*`).

## 4. Production-границы

- Без `DATABASE_URL` в `NODE_ENV=production` администраторская аутентификация **падает закрыто** (503): сессии, лимиты и MFA не подменяются in-memory.
- Лимитер ИИ (6 запросов/мин, 80/UTC-день на пользователя) — в памяти одного инстанса. Для публичного multi-instance запуска нужен распределённый лимитер (Redis или платформенный gateway), см. гейты G4b/G6 в `TODO.md`.
- `VITE_TRPC_API_URL` задаётся только в онлайн-сборке; пустой или не-HTTPS URL блокирует такую сборку. `android-demo` остаётся offline.
