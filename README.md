# NUR Beauty AI

Автономная платформа ИИ-фотосессий и виртуальной примерки образов для Узбекистана (RU/UZ/EN, UZS).

**Что внутри**

| Модуль | Где | Что делает |
|---|---|---|
| Сайт и кабинет | `src/app` | Лендинг, галерея образов, тарифы, мастер заказа (тариф → образы → селфи → согласие → Payme), личный кабинет, история заказов, удаление фото, политики |
| ИИ-фотограф | `src/lib/imagegen` | Nano Banana Pro через fal.ai; проверка исходников и каждого результата (Claude vision), до 3 попыток на фото, докат только недостающих, галерея и автодоставка |
| Консультант / поддержка | `src/lib/ai/assistant.ts` | Claude с инструментами: каталог, заказ, статус, перегенерация, возврат по политике, эскалация владельцу. Честно представляется ИИ |
| Telegram-бот | `src/lib/telegram` | Каталог, консультант, загрузка фото, согласие, оплата, статус, выдача результата, `/delete_my_photos` |
| Instagram | `src/app/api/meta/webhook`, `notifier.ts` | Ответы в Direct (в 24-часовом окне), ответы только на вопросы в комментариях |
| Payme | `src/lib/payments/payme.ts` | Merchant API: Check/Create/Perform/Cancel/CheckTransaction/GetStatement, Basic-auth, проверка суммы, защита от двойной оплаты, 12-часовой таймаут, песочница → боевой режим |
| Лимиты расходов | `src/lib/spend.ts` | Резервирование до любого платного вызова, лимиты день/месяц/всего по категориям, жёсткий потолок сервера, kill switch. По умолчанию всё = 0 |
| Таргетолог | `src/lib/meta/ads.ts` | Кампании/адсеты/объявления создаются только на паузе; включение — только при утверждённом бюджете, коммерческом режиме и запасе 1,75× |
| ИИ-директор | `src/lib/agents/director.ts` | Каждые 15 мин: синхронизация расходов Meta, остановка при лимите/устаревшей статистике/убыточности, восстановление зависших заказов, удаление фото по сроку, напоминание об оплате; ежедневный отчёт в Telegram в 21:00 (Ташкент) |
| Админ-панель | `/admin` | Пароль + TOTP 2FA; дашборд (выручка, маржа, CAC, ROAS, конверсия, воронка, креативы, здоровье), мастер подключения ключей, лимиты, цены, kill switch, заказы, возвраты, сверка Payme, журнал агентов |

Документация: [docs/DEPLOY.md](docs/DEPLOY.md) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/LAUNCH.md](docs/LAUNCH.md) · [docs/ECONOMICS.md](docs/ECONOMICS.md)

## Демо-сервер за 5 минут

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/elnurakramov1230123-art/Elnur/tree/claude/nur-beauty-platform)

Бесплатный тестовый сервер на Render, подробности в docs/DEPLOY.md.

## Локальная разработка

```bash
npm ci
cp .env.example .env.local   # задайте MASTER_KEY=$(openssl rand -base64 32), APP_URL=http://localhost:3000
npm run migrate
npm run create-admin -- you@example.com 'длинный-пароль-12+'
npm run dev        # сайт
npm run worker     # очередь генерации, уведомления, ИИ-директор
npm test           # нужны Postgres (база nur_test) и Redis
```
