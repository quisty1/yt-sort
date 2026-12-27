# yt-sort 1.0

[Download ZIP](https://github.com/quisty1/yt-sort/releases/latest) · [Changelog](CHANGELOG.md)

Unzip to a permanent folder. Open chrome://extensions, enable Developer mode, choose Load unpacked and select the folder containing manifest.json. To update, replace its contents at the same path and click Reload. Refresh open tabs.

Check the ZIP with `shasum -a 256 -c SHA256SUMS` from the folder containing both release files.

[English](#english) · [Русский](#русский)

## English

Sort editable YouTube playlists, including **Watch Later**, by duration. The extension runs in the playlist page. No separate account, analytics or external service.

![Playlist sorting controls](docs/playlist.png)

### Install

1. Open `chrome://extensions`, enable **Developer mode** and choose **Load unpacked**.
2. Select the **extension** directory. If updating a previous installation, reload the extension and the YouTube tab. It requests local storage for preferences and order history.
3. Open a playlist on www.youtube.com. In YouTube's order menu select **Manual**. The panel appears below playlist actions.

### Sort and restore

- Select shortest or longest first, then a preset or custom minute range. Limits are inclusive. By default, excluded entries go to the end in their previous relative order. Settings can pin out-of-range entries and untimed or unavailable entries separately. Ties retain their order.
- Click **Sort playlist**. Sorting starts immediately, without a preview. Opening a URL never starts a write. Leave the YouTube order on Manual.
- Before sorting or restoring, yt-sort saves the current order. Open **History** to review and restore it. New items keep their positions and missing entries are skipped. The last five snapshots per playlist are retained with a 30-day age limit checked on history access.
- **Stop** cancels pending work. Already sent changes can persist. Refresh to verify and resume an interrupted sort or restore a snapshot. An unconfirmed result is not proof of success.
- YouTube can reject changes or change its internal API or page layout. The extension blocks writes for detected incomplete lists and ambiguous entry IDs. If only the page can be read, the slower drag fallback requires a matching count and identifiable entries. Its result needs independent verification.

### Tools

- Open the chart for duration distribution, average, median, extrema and watch time at different speeds. Unknown durations and unavailable entries are excluded from these totals.
- Review unavailable entries and duplicates separately. Nothing is preselected. Duplicate detection uses video IDs. Keep at least one copy. **Removal is permanent for this playlist. Order history cannot restore removed entries.**
- Export the displayed snapshot in CSV, JSON, Markdown or TXT, or copy the list. Refresh first if another tab changed the playlist. JSON is a data export, not an automatic import format.
- Choose English, Russian or automatic language, save preferences globally or for the playlist, and open diagnostics in Settings.

### Privacy

The extension reads page metadata and uses the current YouTube session to request and edit the open playlist directly on YouTube. It keeps preferences and snapshot entry IDs in extension storage. The current tab's diagnostic log and short-lived reload summary use session storage. Settings includes an option to erase local data. The standalone userscript uses the site's local storage instead of extension storage.

## Русский

**yt-sort** сортирует редактируемые плейлисты YouTube по длительности, включая «Смотреть позже». Расширение работает на странице плейлиста без отдельной регистрации и аналитики.

### Установка

1. Откройте `chrome://extensions`, включите режим разработчика и нажмите «Загрузить распакованное расширение».
2. Выберите папку **extension**. При обновлении перезагрузите расширение и вкладку с YouTube. Для настроек и истории расширение запрашивает разрешение на локальное хранилище.
3. Откройте плейлист на www.youtube.com. Выберите в YouTube ручной порядок. Панель появится под действиями плейлиста.

### Сортировка и восстановление

- Выберите направление сортировки и длительность. Обе границы диапазона включаются. По умолчанию остальные видео перемещаются в конец с сохранением взаимного порядка. В настройках можно отдельно закрепить позиции видео вне диапазона и видео без длительности или доступа. Ролики одинаковой длительности сохраняют взаимный порядок.
- Нажмите «Сортировать». Сортировка начнётся сразу, без предпросмотра. Переход по ссылке не запускает запись. После сортировки оставьте ручной порядок YouTube.
- Перед сортировкой и восстановлением расширение сохраняет исходный порядок. В «Истории» доступны до пяти копий на плейлист. Копии старше 30 дней очищаются при обращении к истории. Новые записи остаются на своих местах, удалённые пропускаются.
- «Остановить» прекращает дальнейшую работу. Уже отправленные изменения могут сохраниться. Обновите данные для сверки, продолжите сортировку или верните порядок через историю.
- Расширение зависит от внутреннего API и разметки YouTube. При обнаружении неполного списка или неоднозначных идентификаторов запись блокируется. Для резервной сортировки перетаскиванием нужны точное количество видео и идентификаторы записей. Сохранение такого результата нужно проверить отдельно.

### Инструменты

- Значок диаграммы открывает распределение длительности, среднее, медиану, минимум, максимум и расчёт времени просмотра с учётом скорости. Недоступные видео и ролики без длительности в расчёт не входят.
- Проверьте недоступные видео и повторы отдельно. Изначально ничего не выбрано. Повторы определяются по ID видео. Минимум одна копия должна остаться. **Удаление из плейлиста необратимо. История порядка не возвращает удалённые записи.**
- Экспортируйте текущий снимок в CSV, JSON, Markdown, TXT или скопируйте список. Если плейлист редактировался в другой вкладке, сначала обновите данные. Импорта из JSON нет.
- В настройках можно выбрать язык, сохранить параметры для конкретного плейлиста, открыть диагностику и удалить локальные данные.

### Приватность

Расширение читает метаданные страницы и обращается напрямую к YouTube с текущей сессией. Настройки и идентификаторы записей для восстановления хранятся локально в хранилище расширения. Журнал и краткий итог операции сохраняются в сессии вкладки. Отдельный userscript использует локальное хранилище сайта.

## Development

Use Node.js 24 and npm. The checked-in extension works without a build step. Run the following checks locally before committing changes.

```sh
npm ci
npm run check
npm test
npm run build
npx playwright install chromium
npm run e2e
```

The browser suite loads the unpacked extension in a temporary Chromium profile. All network traffic is intercepted. It never uses a real account. Set `CHROME_BIN` to use an existing Chromium binary and `SHOTS` to save screenshots.

Edit `src/`, then build `extension/yt-sort.js`. The same bundle can run as a userscript. The Chrome package also needs `extension/context.js`, the read-only adapter for page metadata. The main extension runs in the isolated world.
