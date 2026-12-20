# Как подключить Instagram и рекламу Meta

Делается один раз, примерно 20 минут, с компьютера. Ключи вводите только в «Мастер подключения» на своём сайте, не в чат.

## Что нужно заранее
- Instagram — профессиональный аккаунт (Бизнес), привязанный к странице Facebook (у вас это уже есть).
- Доступ к Meta Business Suite (business.facebook.com), где есть эта страница.

## 1. Приложение Meta
1. Откройте developers.facebook.com → **My Apps → Create App**.
2. Тип: **Business**. Название, например «NUR Beauty AI». Привяжите к своему бизнес-портфолио.
3. В приложении добавьте продукты: **Instagram** (вариант «API setup with Facebook login»), **Messenger**, **Marketing API**.
4. **App settings → Basic**: скопируйте **App Secret** (пригодится в мастере).

## 2. Системный пользователь и ключ (токен)
1. business.facebook.com → **Настройки → Пользователи → Системные пользователи → Добавить**. Роль: Администратор.
2. **Добавить активы**: страница Facebook, аккаунт Instagram, рекламный аккаунт (в USD) — полный доступ.
3. **Создать маркер (Generate token)** → выберите своё приложение → срок «Никогда» → отметьте разрешения:
   `pages_show_list, pages_read_engagement, pages_manage_metadata, pages_messaging, instagram_basic, instagram_manage_messages, instagram_manage_comments, instagram_content_publish, ads_management, ads_read, business_management`.
4. Скопируйте маркер — он показывается один раз.

## 3. ID страницы, Instagram и рекламного аккаунта
- ID страницы: Facebook → ваша страница → «Информация» → «Прозрачность страницы» (или Business Suite → Настройки → Страницы).
- ID Instagram-аккаунта: Business Suite → Настройки → Аккаунты Instagram.
- ID рекламного аккаунта: Ads Manager, число в адресной строке после `act=`. В мастер вводите как `act_123456789`.

## 4. Ввод в мастере
Сайт → `/admin/setup` → раздел «Instagram Business и Meta Ads»: вставьте маркер, App Secret, ID страницы, ID Instagram, ID рекламного аккаунта. Придумайте любое слово для «verify token». Нажмите **Проверить**.

## 5. Вебхук (чтобы бот отвечал в Direct и в комментариях)
developers.facebook.com → ваше приложение → **Instagram → Webhooks** (и **Messenger → Webhooks** для страницы):
- Callback URL: `https://<ваш-сайт>/api/meta/webhook`
- Verify token: то же слово, что в мастере.
- Подпишитесь на поля: `messages`, `comments`.

## Что дальше происходит само
- Консультант отвечает на сообщения в Direct (только в течение 24 часов после сообщения клиента — правило Meta) и на вопросы в комментариях.
- Рекламный агент создаёт кампании **выключенными**. Тратить деньги он начнёт только после того, как вы зададите лимиты в мастере и включите коммерческий режим.
