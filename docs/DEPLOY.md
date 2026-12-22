# Развёртывание (VPS + Docker)

Нужен сервер с Docker (2 vCPU / 4 ГБ RAM достаточно для старта) и домен.

> Закон РУз «О персональных данных» может требовать хранить данные граждан Узбекистана на серверах в Узбекистане. Если это применимо к вам, разместите сервер (и том с фото) у местного провайдера. Уточните у юриста.

1. DNS: A-запись домена → IP сервера.
2. На сервере:
   ```bash
   git clone https://github.com/elnurakramov1230123-art/Elnur.git nur && cd nur
   cp .env.example .env
   # заполните: APP_URL=https://ваш-домен, DOMAIN=ваш-домен, POSTGRES_PASSWORD, DATABASE_URL (тот же пароль),
   # MASTER_KEY=$(openssl rand -base64 32)  ← сохраните в надёжном месте: без него фото и ключи не расшифровать
   # HARD_SPEND_CAP_USD=<абсолютный потолок расходов на категорию, например 300>
   docker compose up -d --build
   docker compose run --rm migrate npx tsx scripts/create-admin.ts you@example.com 'длинный-пароль'
   ```
3. Откройте `https://ваш-домен/admin/login`, войдите, подключите 2FA, пройдите «Мастер подключения».

HTTPS выдаёт Caddy автоматически (Let's Encrypt). Резервные копии БД — ежедневно в `./backups` (14 дней); копируйте их на внешнее хранилище. Мониторинг: `/api/health` (используйте любой uptime-монитор, например UptimeRobot), Docker healthcheck, раздел «Состояние системы» в админке и оповещения в Telegram от ИИ-директора.

CI (GitHub Actions): типы, тесты на Postgres+Redis, сборка; при пуше в `main` — образы в GHCR.

## Быстрый бесплатный демо-сервер (Render)

Для знакомства с системой без затрат. Не для реальных клиентов: бесплатный сервер засыпает после 15 минут простоя, файлы теряются при перезапуске, бесплатная база удаляется через 30 дней, а данные хранятся во Франкфурте.

1. Войдите на [render.com](https://render.com) через GitHub и разрешите Render доступ к репозиторию Elnur.
2. Откройте https://render.com/deploy?repo=https://github.com/elnurakramov1230123-art/Elnur/tree/claude/nur-beauty-platform (после слияния PR — без `/tree/...`) и нажмите **Deploy Blueprint**. Render создаст сайт, базу и Redis на бесплатных тарифах по файлу `render.yaml`.
3. Когда статус станет **Live**, откройте сервис → **Environment** → скопируйте значение `ADMIN_BOOTSTRAP_TOKEN`.
4. Откройте `https://<адрес-сервиса>.onrender.com/admin/first`, вставьте код, задайте email и пароль. Страница срабатывает один раз.
5. Войдите на `/admin/login`, добавьте ключ в Google Authenticator и введите код.

Расходы на демо-сервере заблокированы: `HARD_SPEND_CAP_USD=0`.
