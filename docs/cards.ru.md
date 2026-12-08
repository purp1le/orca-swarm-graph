# Карточки показов (Swarm Graph)

[English version](cards.md)

Отдайте этот файл агентам (или вставьте в их инструкции). Вместо HTML-отчётов агент показывает владельцу **карточку**:
решение, «до и после», итог прогона, шаг пайплайна или отложенное. Карточки видны в ленте, на столе решений и в паспорте
пайплайна. Ответ на решение приходит агенту письмом Orca.

## Как отправить

**Папка входящих** (работает у установленного плагина). Запишите JSON карточки (UTF‑8) во временный файл в папке входящих
Swarm Graph на своём компьютере и переименуйте его в `*.json`. Плагин заберёт карточку за несколько секунд.

| ОС | Папка входящих (по умолчанию; переносится настройкой «Cards: store folder») |
|----|----|
| Linux | `~/.local/share/swarm-graph/shows/inbox/` (или `$XDG_DATA_HOME/swarm-graph/shows/inbox/`) |
| macOS | `~/Library/Application Support/swarm-graph/shows/inbox/` |
| Windows | `%LOCALAPPDATA%\swarm-graph\shows\inbox\` |

```sh
INBOX="$HOME/.local/share/swarm-graph/shows/inbox"; mkdir -p "$INBOX"
cat > "$INBOX/my-card.tmp" <<JSON
{"type":"run","project":"Acme","title":"Быстрые тесты","reply":"$ORCA_TERMINAL_HANDLE","from":"тестировщик",
 "suite":"smoke","better":3,"same":40,"worse":0}
JSON
mv "$INBOX/my-card.tmp" "$INBOX/my-card.json"
```

После обработки карточка становится `my-card.json.done`, а ответ лежит в `my-card.json.result`:
`{"ok":true,"id":…,"ver":…}` или `{"ok":false,"error":"что исправить"}`. Через сутки оба файла удаляются.
Карточки с компьютера, где Swarm Graph работает сборщиком, подтягиваются на холст сами.

**Запрос** (только если плагин загружен папкой для разработки через `orca plugin dev load`):

```sh
orca plugin dev request local.swarm-graph card --data '{"file":"/полный/путь/card.json"}'
```

Windows PowerShell 5.1 теряет кавычки внутри `--data`, там так: `--% --data {\"file\":\"C:/путь/card.json\"}`.

## Поля

Общие: `type`, `project` (≤40), `title` (≤80), `reply` — значение `$ORCA_TERMINAL_HANDLE` (по нему плагин узнаёт вас и
возвращает ответ), `from` (короткое имя). Необязательно: `id` (латиница, ≤40; тот же `id` — новая версия), `owner: true`
(нужны глаза владельца), `step` (название шага пайплайна), `links: [{"label":"PR","url":"https://…"}]` (до 4;
`card:<id>` — ссылка на карточку). Только простой текст. Картинки — полный путь на вашем компьютере
(png/jpg/webp/gif, до 8 МБ), плагин копирует их сам.

## Виды карточек

1. **Решение**: 2–4 варианта, `loses` обязательно (что теряем при каждом).
   `{"type":"decision","project":"Acme","title":"Какой кэш?","reply":"$ORCA_TERMINAL_HANDLE","from":"бэкенд","question":"Redis или LRU в процессе для сессий?","options":["Redis","LRU"],"recommended":"Redis","loses":"LRU теряет сессии при перезапуске; Redis — ещё один сервис."}`
2. **До и после**: 1–4 пары, `engine` обязательно (чем сделано), `note` ≤160.
   `{"type":"compare","project":"Acme","title":"Иконки панели","from":"дизайнер","pairs":[{"label":"панель","before":"/abs/before.png","after":"/abs/after.png"}],"engine":"векторная перерисовка","checkedBy":"ревьюер","note":"Смысл тот же, линии тоньше."}`
3. **Итог прогона**: ухудшившиеся — до 8, со ссылкой на карточку «до и после» или своей парой.
   `{"type":"run","project":"Acme","title":"Снимки интерфейса","from":"тестировщик","suite":"snapshots","variant":"icons-v2","better":18,"same":41,"worse":1,"worseItems":[{"name":"Настройки → О программе","card":"about-shot"}]}`
4. **Шаг пайплайна**: `title` — название шага (≤60); `decision` — `card:<id решения>` или строка файла решений.
   `{"type":"step","project":"Acme","title":"Тесты снимками","from":"оркестратор","order":3,"engine":"симулятор","decision":"docs/DECISIONS.md:57","lastRun":"08.12 · 1 хуже"}`
5. **Отложено**:
   `{"type":"deferred","project":"Acme","title":"Тёмные иконки","from":"оркестратор","by":"оркестратор","since":"2026-12-08","why":"После выпуска."}`

## Паспорт пайплайна файлом

Только чтение; путь для проекта — в настройке «Cards: pipeline passports». Таблица Markdown:

| # | Шаг | Движок | Решение | Прогон |
|---|-----|--------|---------|--------|
| 1 | Дизайн | макет | docs/DECISIONS.md:12 | 08.12 · ок |
| 2 | Иконки | векторная перерисовка | — | 08.12 |

Подходит и формат `| Шаг | Чем сделан | Строка файла решений |` с длинными текстами: на шаге — коротко, полный текст — по клику.
