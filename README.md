# DarkChat — DarkLens

Статичный сайт в одном файле `index.html` (без сборки).

## 🌐 Сайт

**Адрес после включения GitHub Pages:**

```
https://dolzhenkopetr-a11y.github.io/darklens/
```

> Именно `/darklens/`, а не `/dark-chat/`, потому что репозиторий называется
> `darklens`. Адрес вида `https://<ник>.github.io/dark-chat/` получится,
> только если репозиторий будет называться `dark-chat`
> (Settings → General → Repository name → `dark-chat`, адрес станет
> `https://dolzhenkopetr-a11y.github.io/dark-chat/`).

## ✅ Как включить сайт (1 раз, 30 секунд)

GitHub не даёт включить Pages через API из песочницы Arena (403),
поэтому включение делается вручную в интерфейсе GitHub:

1. Открой репозиторий: https://github.com/dolzhenkopetr-a11y/darklens
2. **Settings → Pages** (в левом меню)
3. **Source:** `Deploy from a branch`
4. **Branch:** `main` / `/(root)` → **Save**
5. Подожди 1–2 минуты и открой
   https://dolzhenkopetr-a11y.github.io/darklens/

Альтернатива — GitHub Actions: в этом репозитории лежит
`.github/workflows/pages.yml`. После мержа PR в `main` и выбора
**Settings → Pages → Source: GitHub Actions** сайт будет
публиковаться автоматически при каждом пуше в `main`.

## 📁 Структура

```
index.html   — весь сайт (HTML + CSS + JS в одном файле)
.nojekyll    — отключает Jekyll, чтобы GitHub Pages отдавал файлы как есть
.github/workflows/pages.yml — автодеплой через Actions (опционально)
```

## 🔧 Локальный запуск

```bash
python3 -m http.server 8000
# http://localhost:8000
```

## ⚠️ Про бэкенд

В `index.html` зашит адрес API по умолчанию
(`https://scenic-shelf-serves-hdtv.trycloudflare.com`, строка ~1340)
и TURN-сервер `https://dark-chat.pages.dev/api/turn`.
TryCloudflare-адреса временные — если чат не подключается,
нужно обновить `DEFAULT_API_URL` на актуальный адрес своего сервера
(или ввести его вручную в поле «server-url» на экране входа).
