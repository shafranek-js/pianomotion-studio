# PianoMotion Studio: журнал оркестрации

## Аналитика посещаемости: Cloudflare Web Analytics — 2026-11-06, реализация

Итог: подключён privacy-friendly beacon Cloudflare Web Analytics для домена shafranek-js.github.io (токен 6c01df5fc43c48e4bd0e1a8d6cf72394) без cookies и персональных данных. В apps/client/public/_headers обновлена Content-Security-Policy (разрешены script-src https://static.cloudflareinsights.com и connect-src https://cloudflareinsights.com), сниппет маячка добавлен в apps/client/index.html.
Проверки: npm run build и npm run verify:release подтвердили сборку и валидность CSP meta тега.

## SoundFont: ограниченная компенсация и защита выхода — 2026-11-06, реализация

После проверки пользовательской Auto-Makeup Gain выявлены два случая: реальные десять нот MuseScore при velocity 127 превышали peak 1 на master 100%, а общий median-based boost перегружал неослабленную зону смешанного стороннего банка. Пользователь разрешил исправление. `makeup_fix` (sol high) ограничил политику точным SHA встроенного банка, сохранил его +18 dB и перенёс компенсацию в создаваемый voice, чтобы смена пресета не меняла предыдущие хвосты. Другие банки сохраняют unity gain. `output_limiter` (sol high) добавил после master gain синхронный native stereo compressor (threshold 0 dB, без автоматического подъёма тихого сигнала) и per-channel safety WaveShaper ceiling <0.98. Это защита sample peaks, а не true-peak/полностью связанный stereo limiter; при крайнем перегрузе защитное ограничение может менять стереобаланс. Native lookahead измерен: 264 frames / 5.986 ms при 44.1 kHz. Асинхронные worklet, зависимости и изменения offline-нормализатора не вводились.

Проверки: SoundFont subtree 108/108 unit, graph/audio 46/46, scoped ESLint и полный typecheck прошли. `makeup_pcm` (sol medium) в изолированном Chromium проверил 19 PCM render cases и DSP-стимулы через factory и фактический singleton output graph: builtin C4/vel100/master1 peak 0.196371; десять нот/vel127/master0.8 peak 0.909716, master1 peak 0.979999900; 37 нот/master0.8 и 1 peak 0.979999900. Во всех защищённых рендерах ноль samples >1. Смешанный сторонний банк peak 2.302892→0.289917 при unity makeup. Quiet-noise RMS ratio 0.999985, aligned sample max error 8.28e-6. Offline export сохраняет необрезанные float peaks до normalize: 1.966478→0.889999986. Root проверил source, маршрутизацию/cleanup, идентичность банка и результаты PCM. Артефакты: Temp/pianomotion-makeup-fixed-pcm-{results.json,probe.mjs}. Публикация/commit не выполнялись; пользовательская слуховая приёмка открыта.

Финальный build и dist verify: d0cf3169c87c02bf8c249975, 286 файлов / 101591495 байт; git diff --check прошёл. Build содержит обычное предупреждение о размере JS chunks.

## Автокомпенсация громкости SoundFont (Auto-Makeup Gain) — 2026-11-05, первоначальная версия, заменена исправлением от 2026-11-06

Итог: реализована функция computePresetMakeupGain и автоматическое адаптивное предусиление presetMakeupGain в SoundFontSynth. При загрузке банка или переключении пресета синтезатор вычисляет медианное затухание зон пресета (initialAttenuationDb). Если банк оркестровый и имеет глубокое затухание (как MuseScore General со средним затуханием 25 dB на рояле), синтезатор автоматически компенсирует разницу до целевого запаса 6 dB (до +18 dB / 7.94×), приводя громкость MuseScore General в полное соответствие с PianoSampler (~0.175–0.18 пиковой амплитуды при vel 100). Для сторонних соло-банков с ослаблением <= 6 dB сохраняется единичное усиление (1.0×), полностью предотвращая перегрузку и клиппинг.

Проверки:
- Unit-тесты: 220 тестов в 16 файлах (apps/client/src/audio/), включая новый тест "calculates auto-makeup gain for heavily attenuated presets like MuseScore General and keeps unity gain for normal banks" в soundfont.test.ts. Все пройдены (220/220).
- Typecheck: полный npm run typecheck по всем пакетам и тестам прошёл чисто (код возврата 0).
- ESLint: проверка изменённых файлов soundfontSynth.ts и soundfont.test.ts прошла без ошибок и предупреждений (0 errors, 0 warnings).
- Коммит и публикация не выполнялись согласно правилам.

## Pianist settings: baseline по умолчанию и уборка Testing2 — 2026-11-05, реализация

Итог: cold/fallback active profile — Rigged hands measured baseline; ранее сохранённый virtuoso/custom/project profile сохраняется. При конфликте сохранённого ID builtin не подменяет запись: неявный fallback использует canonical default, явный сохранённый выбор конфликта сохраняется. Удалены Testing2 UI/host/inspection из ProfileModal и соответствующее App состояние, а также отдельная кнопка создания Rigged copy; Duplicate копирует выбранный профиль/черновик и активирует отдельный editable record. Factory/calibration/editor modules и пользовательские данные сохранены. Краткие пояснения readonly/частичной калибровки оставлены.

Root проверил store fallback, App diff, clone semantics и browser assertions. Unit: profiles + m5-storage 70/70; ProfileModal 3/3. Scoped ESLint всех затронутых source/unit/browser файлов чистый. Полный typecheck, build и dist verify ff26ffbdd70ee4979101ee78 прошли (286 файлов, 101589993 байт). Browser 1/1, 41.1 s: пустой изолированный контекст без 3D, exact JSON export сравнивает baseline/копию, проверены все вкладки без Testing2 UI, readonly builtin, Duplicate, изменение/save revision, Reset, reopen/reload durability, неизменность builtin и отсутствие page errors. Новая проверка: tests/browser/pianist-settings-cleanup.spec.ts. Playback/геометрия рук не менялись и отдельно не перепроверялись. Пользовательская визуальная приёмка открыта; commit/publish не выполнялись.

Пользователь назначил Rigged hands measured baseline встроенным default и попросил убрать Testing2 rig editor, Create Testing2 profile и Testing2 source measurements. Специальная Create editable Rigged hands copy проверена: дублирует получение baseline, тогда как Duplicate уже копирует фактический выбранный профиль/черновик. UI консолидируется на Duplicate, builtin остаётся read-only; модули/ресурсы Testing2 и сохранённые пользовательские данные не удаляются. Новый/fallback active profile — measured baseline; ранее сохранённый выбор и project snapshots сохраняются. `profile_default` и `profile_cleanup` (sol high) владеют store/тестами и modal/App/тестами, `profile_browser` (sol medium) — отдельным browser regression в изолированном контексте. Root проверяет интеграцию; пользовательская вкладка не перезагружается, публикация не назначена.

## Управление проигрыванием и действия в rail — 2026-11-05, реализация

Итог: Space/Enter переключают play/pause с подавлением repeat/modifiers/composition и защитой полей/диалогов/редактора; Play Along сохраняет собственное управление. MIDI positive note-on только запускает/возобновляет, повторные ноты и сообщения во время count-in/pending play не отменяют запуск. Inspector → Audio содержит Connect MIDI и выбор входа. Mount повторно использует shared/уже выданное разрешение; prompt/denied не вызывают запрос, явный Connect запрашивает доступ. Input statechange listener не перезаписывает output handler. Export/Profile/Preferences перенесены в rail, меню Export ограничивается viewport и открывается справа на desktop; Focus скрывает и эту группу.

Проверки: Shell 2/2 unit, playbackInput + WebMidiInput 19/19; полный typecheck прошёл. Финальный build/verify dist c930b07ccc3df5de6d2c8fdb: 286 файлов, 101670527 байт. Browser real import+synth/2D: rail и диалоги/mobile доступность 55.5 s, keyboard/Focus/count-in/native button/Play Along 1.4 min, MIDI через WebMIDI stub 43.6 s. Первый MIDI запуск остановился на неоднозначном getByLabel; после исправления combobox locator targeted rerun прошёл. Screenshots зависали в compositor даже после переключения в 2D, поэтому визуальная приёмка нового расположения остаётся пользовательской; геометрия/доступность/меню проверены DOM/browser действиями. Новые helper/manager и browser-файлы ESLint чистые; Player baseline 22 errors/4 warnings, Inspector один прежний preserve-manual-memoization error. Root проверил обработчики, count-in race и владение MIDI listeners. Физическое MIDI-устройство не проверялось; публикация/commit не выполнялись.

Пользователь назначил Space/Enter переключателями воспроизведения/паузы, MIDI note-on только запускает (повторные ноты не останавливают); Export, Pianist Profile и Preferences переносятся из header в левую rail. `rail_actions` (sol medium) владеет Shell/CSS/unit, `playback_start` (sol high) — Player и узкой интеграцией MIDI input/Inspector, `controls_browser` (sol medium) — bounded browser 2D regression. Сохраняются Focus, Play Along, редакторские черновики и dirty работа. Подключение MIDI через явное действие пользователя, без нового автоматического запроса разрешений. Root проверяет интеграцию; публикация не назначена.

## Левая панель и настоящий Focus — 2026-11-05, реализация

Focus запрашивает native fullscreen из пользовательского клика; Escape и native fullscreen exit восстанавливают интерфейс. Отказ API оставляет рабочий Focus внутри вкладки; ранее открытый fullscreen не присваивается Focus. Скрытые боковые панели сохраняют DOM и размещение на время перехода, включая пересечение responsive-порогов; после выхода обычная адаптивная компоновка возобновляется. На touch доступна кнопка выхода, при восстановлении сохранённого Focus автоматического fullscreen-запроса нет. Root просмотрел desktop before/Focus и touch Focus: chrome скрыт, сцена занимает viewport. Shell unit 13/13, полный typecheck, build и dist verify 374c3e4e287859319f6492b6 прошли (286 файлов, 101667046 байт); scoped Shell ESLint чистый, Player baseline 22 errors/4 warnings не изменился. Browser: rail 1/1; Focus touch/reload 1/1 (51.4 s), отказ fullscreen 1/1 (1.34 s), preexisting fullscreen/native exit 1/1 (1.33 s), desktop behavior 2D 1/1 (1.4 min), включая playback advance, Escape/Pause, сохранение canvas/композиции/панелей/ribbons и Play Along Space. Скрытый Inspector сохранял тот же DOM при 1920→1280→800→1920. Полный desktop 3D-сценарий дважды достиг 240 s; отдельные 3D before/Focus снимки и fullscreen/скрытие/геометрия подтверждены, но полный 3D playback roundtrip не считается пройденным. Поведенческий тест по умолчанию использует 2D, дорогой visual 3D включается FOCUS_VISUAL_3D=1; уже просмотренные снимки можно пропустить FOCUS_SKIP_SCREENSHOTS=1. Логи и снимки: scratch/studio-focus-20261105/. Публикация не выполнялась.

Пользователь попросил убрать отвлекающие панели во время игры и выходить по Escape, а также пересмотреть пустую левую rail. `focus_shell` (GPT-6.1 sol high) владеет Shell/CSS/типами, `focus_player` (GPT-6.1 sol medium) — временным скрытием вспомогательных ribbon/waveform без потери состояния, `focus_tests` (GPT-6.1 sol medium) — Focus browser и изменившимися контрактами rail/helper. Решение: удалить дубли Import/Audio (File/Inspector сохраняют действия), компактные группы оставшихся Library/Projects/Inspector/Practice/Focus; Focus скрывает header/rail/transport/status/panels, сохраняет mounted scene/текущее воспроизведение, Escape восстанавливает прежнюю компоновку. Активный pose/fingering draft не сбрасывается; вход в Focus в этих режимах недоступен с объяснением. Сенсорный выход остаётся доступен, проверка клавиатуры/воспроизведения и снимков назначена. Dirty работа сохраняется; публикация не назначена.

## Подсказки A–B без обрезки — 2026-11-05, реализация

Исправлено отдельным body portal с fixed-позицией, viewport clamp 8 px, переворотом above/below и обновлением позиции при resize/scroll/ResizeObserver. Hover, keyboard focus и drag поддерживаются; дублирующий native title у A/B удалён, aria-valuetext и размеры hit targets сохранены. Root просмотрел полный desktop3D A и mobile B: подписи целиком видны, у mobile B правый отступ 8 px. Browser regression 1/1, 86.93 s: hover A/B 1280/390, focus, drag/value update, сохранённый фокус при resize, viewport bounds и 5-точечный paint/hit test; высота панели 49/205 px сохранена. Scroll fixed shell фактически no-op, resize является проверенным сценарием переякоривания. Unit 4/4, полный typecheck, build/verify:release c725ea72880b4b769d2aac14 прошли (286 файлов, 101664129 байт); ESLint source 0 errors/3 исходных warnings, новый тест lint/TS чистый. Снимки и JSON: scratch/transport-tooltip-20261105/. Публикация не выполнялась.

По пользовательскому скриншоту подтверждено: absolute-подсказка внутри .studio-transport обрезается overflow:auto. `tooltip_fix` (GPT-6.1 sol medium) владеет StudioTransport/workspace.css, `tooltip_test` (GPT-6.1 sol medium) — отдельным browser-сценарием hover/focus/drag/viewport. Решение: body portal, fixed-позиционирование от реального handle, ограничение по viewport, scroll/resize cleanup; исходные размеры/аудио/Play Along сохраняются. Root проверяет код и снимки; публикация не назначена.

## Компактный транспорт — 2026-11-05, реализация

Итог: обычный StudioTransport использует иконки с native title-подсказками и прежними доступными именами/IDs, числовой count-in badge, значения времени/тактов/скорости и Backing %. Desktop 1920/1280/1024: высота 49 px, seek 1030.83/390.83/134.83 px. Сенсорный 1024: две строки, высота 111 px и seek 617.42 px; 390: 205 px и seek 282 px, цели нажатия 44 px. A–B имеет компактный визуальный bracket 18×28 внутри прозрачной 44 px touch-области, без перекрытия временных подписей. Финальный Playwright: 1/1, 135.15 s, session29979; проверены геометрия, отсутствие overflow, aria/title/icon-only, реальный Play/Pause, Backing, seek/speed/volume. Снимки после финального CSS просмотрены root: scratch/compact-transport-20261105/transport-{1920,1280,1024,1024-touch,390}.png. Unit StudioTransport 4/4, полный typecheck, build и verify:release 453b0419da463efd24980a9f прошли (286 файлов, 101663084 байт). Scoped ESLint: 0 errors, 3 исходных react-refresh warnings; тест ESLint/TypeScript чистые. Аудиологика, Player и Play Along не менялись; публикация не выполнялась. Локальная реализация проверена, пользовательская приёмка открыта.

Пользователь попросил уменьшить нижнюю панель, заменить текстовые кнопки иконками и показывать описания при наведении. `compact_transport` (GPT-6.1 sol medium) владеет StudioTransport.tsx/workspace.css; `compact_transport_tests` (GPT-6.1 sol medium) — отдельным browser-сценарием, снимками 1920/1280/1024/390 и проверкой геометрии/доступных имён/состояний. Root проверяет фактический UI и интеграцию. Сохраняются IDs/aria names, count-in feedback, seek/A–B и оба gain; новые стили ограничены обычным транспортом, Play Along и аудиологика не меняются. Исходные dirty изменения сохраняются; commit/push/deploy и зависимости не назначены. Проверка открыта.

## Резервный GM-банк для Backing — 2026-11-05, реализация

Итог локальной реализации: выбранный банк имеет приоритет, только недостающие программы берутся из единственного кешируемого проверенного MuseScore General, финальный синтезатор явно обозначен по дорожкам. Кеш переиспользуется и при выборе встроенного банка основным; отмена одного потребителя не ломает остальных, после отмены всех незавершённая загрузка не публикует кеш, сбои допускают повтор. При ошибке подготовки GM-сэмплов применяется одна попытка primary-only backing с сохранением того же piano output; AbortError/устаревшие запросы не повторяются, ошибка primary сохраняет прежнюю пару. При rolling prefetch сохраняется готовность текущего окна до завершения staging. Root code review и проверка: 249 unit-тестов в 17 файлах, полный typecheck, build 594c2f9a55a74371615eb58b прошли; новые/изменённые scoped аудио и тестовые файлы ESLint чистые, PianoPlayer остаётся на baseline 22 errors/4 warnings. Браузерные проверки: native PCM routing 1/1 (после окончательной backend-правки повторён root: 13.9 s), два UI-сценария real GM и HTTP 503 (2/2, 2.8 min), отдельный UI Ogg decode failure (1/1, 1.2 min). Video/export gate из предыдущей задачи не повторялся; экспорт сопровождения, URL-банки и Play Along backing не расширены. Commit/push/deploy не выполнялись; пользовательская приёмка новой цепочки остаётся открытой.

Пользователь подтвердил цепочку выбранный SoundFont → встроенный MuseScore General → синтезатор. `gm_fallback_backend` (GPT-6.1 sol high) владеет разрешением программ по двум неизменяемым банкам, типизированными списками источников и unit-тестами; `gm_fallback_integration` (GPT-6.1 sol high) — ленивым общим кешем проверенного встроенного банка, PianoPlayer/UI и UI-регрессией; `gm_fallback_tests` (GPT-6.1 sol medium) — отдельной native PCM-регрессией и независимым review. Root проверяет код, результаты и интеграцию. Приоритет выбранного банка сохраняется, встроенный загружается только при недостающих инструментах, сбой встроенного не отменяет пригодный выбранный банк и явно обозначает synth fallback. Исходные dirty изменения сохраняются. URL-банки, export/Play Along backing, зависимости и Git-публикация не назначены. Проверка открыта.

## SoundFont для сопровождения — 2026-11-04, в работе

Пользователь проверил accompaniment на localhost и явно поручил подключить Backing к SoundFont. `backing_soundfont` (GPT-6.1 sol high) владеет backend и Transport, `backing_integration` (GPT-6 Luna high) — атомарным включением выбранного банка в PianoPlayer и truthful UI, `backing_tests` (GPT-6.1 sol medium) — native browser DSP regression и независимым review. Используются реальные apps/client/packages пути самостоятельного web checkout; модели выбраны по более новому прямому указанию пользователя. Требуется GM bank0/program дорожки, тот же parsed bank и shared sample provider, bounded prep, независимый gain и master, отмена устаревших кандидатов, сохранение уже проверенного pause/seek/speed/loop. Существующие dirty изменения, включая accompaniment, библиотеку и research, сохраняются. Новые зависимости, stage/commit/push/deploy и расширение Play Along/export не назначены. Проверка открыта. Продолжение 2026-11-05: native browser regression 2/2 прошла, включая разные PCM-пресеты 40/42, независимый gain, panic, bounded prep и реальные длительные Violin/Cello из встроенного MuseScore SF3. Найденная разница granule5353 и native5248/ffmpeg5376 у CelloAttack-D2 устранена совместимостью в границах половины максимального Vorbis transform, с предварительным резервированием +4096 frames, учётом actual bytes и локальным SF3 loop clamp без изменения shared metadata. Источники: https://www.xiph.org/vorbis/doc/Vorbis_I_spec.html и https://github.com/FluidSynth/fluidsynth/blob/master/src/sfloader/fluid_defsfont.c . Независимый широкий root-прогон выявил 7 регрессий старого single-window prep contract/timing; старый контракт восстановлен, добавлена регрессия потери уже предвыбранных piano presses при atomic bank swap. Финальные audio 14 файлов/200 тестов и PlayAlongEngine 30/30 прошли. SoundFont UI-сценарий 1/1 (2.5 мин) подтвердил выбранный банк, named fallback и возврат к synth; native DSP 2/2 подтвердили реальные разные пресеты, независимый gain и удержание реального SF3. Полный root typecheck прошёл, scoped audio ESLint 9 файлов чистый; UI ESLint возвращён к baseline 23 errors/4 warnings, integration spec чистый. Итоговая сборка 44bd9523602a8015be2bde5f, verify:release прошёл: 286 файлов, 101654647 байт. Дополнительный прежний soundfont-sf3 browser regression прошёл playback/WAV, но завершился timeout 600 секунд на видеорендере 109/604 кадров (18%); MP4/WebM gate не пройден и не объявляется принятым. Live backing scope реализован и проверен; экспорт accompaniment и Play Along backing не расширялись. Stage/commit/push/deploy не выполнялись; пользовательская приёмка нового SoundFont backing открыта.
## Многоинструментальное сопровождение — 2026-11-04, реализация

Пользователь поручил оркестратору реализацию плана accompaniment с делегированием и экономным выбором моделей. `import` (GPT-6 Luna high) владеет MusicXML/midiLoader и тестами классификации; `audio` (GPT-6 Luna high) — accompaniment/Transport и аудиотестами; `ui` (GPT-6 Luna medium) — PianoPlayer, Transport/Inspector UI и браузерной регрессией. Root проверяет контракты, результаты и интеграцию. Исходная незавершённая реализация сохраняется и исправляется; изменения библиотеки/поиска и исследовательские каталоги вне scope. Устаревшее указание web/ разрешено по фактической структуре самостоятельного web checkout apps/client и packages. Новые зависимости, stage/commit/push/deploy не назначены. Исходный полный typecheck прошёл. Сопровождение планируется для обычного Transport; Play Along сохраняет только фортепианные задания, синхронное сопровождение его отдельного clock не входит в эту итерацию. Промежуточная проверка root: полный typecheck, 215 тестов в 15 файлах (audio, import, classification, PlayAlongEngine), build и verify:release прошли. Native OfflineAudioContext в Chromium подтвердил ненулевой RMS при включении и тишину при disabled/volume=0/panic будущей ноты. Scoped ESLint import/engine/audio чистый; UI имеет исходные диагностики (сравнение с git HEAD: PianoPlayer 22 errors/4 warnings, Inspector 1 error; Transport 3 исходных warnings), новых диагностик не найдено. Браузерная UI-регрессия выявила step=5 против step=1, overflow при 390px и наложение options на seek при 1280px. Исправлены единый шаг 1%, сопровождение-only responsive layout, отсутствие cap по высоте и flex-shrink блока; root визуально проверил desktop/compact и statusbar. Соло-layout сохранён. Финальная сборка e13634e13e7118216fb1fc91 и verify:release прошли (286 файлов, 101646505 байт); полный typecheck и последующий tsconfig.tests --noEmit прошли. Снимки: scratch/accompaniment-20261104/. Финальный Playwright UI-сценарий прошёл: 1/1 за 2.9 мин, включая desktop no-overlap/statusbar, 390px полную видимость controls, синхронизацию 32% между Inspector/Transport, Play Along без backing controls и только piano pitch60, переход через Discard and open на solo-piano.mid и очистку дорожек. Вместе с Native OfflineAudioContext: 2/2 браузерных сценария. Оба браузерных файла ESLint: 0 errors/0 warnings. Реализованный локальный scope проверен; синхронный backing Play Along, реальные GM/SoundFont тембры и ударные не входят в эту итерацию. Commit/push/deploy не выполнялись. Приёмка открыта.
## Локальная библиотека мелодий — 2026-11-03, реализация

Пользователь утвердил подключение локальной папки, все поддерживаемые импортёром форматы и пять улучшений библиотек: категории подпапок, предпрослушивание, длительность/число нот, недавние и отдельный Virtuoso. `local_library_core` (GPT-6 Luna xhigh) владеет новым индексатором и хранилищем; `local_library_worker` — Worker анализа/конвертации и независимым предпрослушиванием; `local_library_ui` — диалогом, предпочтениями, избранным и недавними. Root владеет App, метаданными встроенного каталога, локализацией, интеграцией и проверкой. Области относятся к фактической структуре самостоятельного web-репозитория `apps/client/`, `packages/`, `tools/` согласно разделу 2 roadmap. Существующие пользовательские изменения render3d и исследовательские папки сохраняются. Новые зависимости, commit/push/deploy не назначены. Приёмка открыта.

## Анимация Rigged hands (experimental) — текущая работа

Продолжение 2026-11-02: при синтетическом приближении целевой оси к строго противоположной обнаружен скачок оси предплечья примерно на 180° из-за ветвления Three.js `setFromUnitVectors` при `1 + dot < 1e-8`. Добавлено плавное уменьшение силы correction до нуля до входа в неоднозначную область с восстановлением полной силы при `1 + dot ≥ 1e-5`; это численная защита, а не анатомический предел. Тесты на обеих реальных GLB для силы 0.5/1, направлений по обе стороны порога и верхней границы с двумя азимутами, обычных поз и seek прошли; эти конечные выборки не доказывают плавность произвольной траектории внутри всей окрестности anti-parallel. Пять scoped actual-GLB файлов: 45/45; client и test TypeScript `tsc --noEmit` прошли до последнего расширения только тестового файла. Плотный исследовательский replay до этой дополнительной защиты: 43.4–48.4 c при 30 fps плюс lead-in при 60 fps, обе руки, built-in measured и Default (по 272 кадра на руку/профиль). Реальные направления в этом ограниченном replay не приближались к особой зоне, seek skin drift=0; Node-only p95 `update()` оставался до 0.113 мс, что не является замером browser FPS. См. `scratch/wrist-temporal-20261102/report.json` и `conditions.md`. Это не проверка всего произведения и не приёмка контакта.

Продолжение 2026-11-01: в `RiggedExperimentalHand.update()` добавлено направление предплечья по оси `armEnd → wristCenter` с сохранением мирового положения и ориентации ладони; сила correction использует имеющийся lead-in alpha, на стартовом endpoint равна нулю. При нулевой/невалидной оси или не-identity родительском transform correction пропускается. Это отдельная ориентация предплечья, не IK пальцев и не проверенная модель локтя. Пять focused actual-GLB файлов: 41/41 тест; client TypeScript build и `tsc -p tsconfig.tests.json --noEmit` прошли. Scoped ESLint повторно не завершился и прерван без результата. Исследовательское сравнение axis-кандидата до интеграции: на трёх Habanera моментах и 44 локальных сравнениях существующие пары пересечений клавиш не изменились, но исходные пересечения остаются (`scratch/wrist-contact-20261101/HANDOFF-WRIST-AXIS-PHYSICAL-CHECK.md`). В Browser после восстановления проекта подтверждена настройка `Rigged hands (experimental)` и встроенный measured profile, проиграны первые секунды и возвращена пауза на −2. Это smoke-проверка сцены, не проверка контакта всей мелодии. Приёмка движения, точного контакта и непрерывности открыта.

Дополнительно проверена уже встроенная реализация на обеих руках при t=0, 5.55 и 43.5: `update()` с реальным `armEnd` сравнивался с тем же update и нулевой осью. На 44 локальных сравнениях клавиш пары пересечений остались прежними, повторный seek воспроизвёл skin без дрейфа; исходные пересечения всё ещё есть. Округлённые до 1e-6 подписи сетки совпали со standalone-прототипом, но точные подписи поз различались; старый отчёт не хранит компонентов костей, поэтому причина не установлена. Источник — реконструированный профиль `b081...@1` без storage readback, а не подтверждённый текущий профиль. См. `scratch/wrist-contact-20261101/integrated/HANDOFF-INTEGRATED-WRIST-AXIS.md`.

По запросу об уже существующем проникновении отдельный static prototype на t=43.5 вывел по три диагностические точки left little50 и right thumb62 из объёмов назначенных клавиш: target triangle-pair hits 127→0 и 138→0; на остальных проверенных локальных клавишах новых pair IDs нет, но существующие пересечения остаются. Положительные gaps составили около 2.0–2.3 мм и 3.0–3.1 мм, то есть точки нависают над клавишами; это не подтверждённое касание. Две коррекции подобраны независимо и на тот момент не были проверены вместе или во времени; angles в runtime не переносились. См. `scratch/preexisting-penetration-20261101/HANDOFF-20261101.md`.

Комбинированный перенос этих двух локальных коррекций проверен на пяти дискретных кадрах 43.4–43.6 с: все шесть target points вышли из объёмов своих клавиш, новых local hand/key pair IDs не обнаружено, контроль другой активной ноты сохранён; другие старые пересечения остаются (`scratch/preexisting-penetration-20261101/HANDOFF-COMBINED-TEMPORAL-20261101.md`). Отдельное тестирование smoothstep на границе начала ноты остановилось на t=43.14: 74 новых surface pair IDs на уже пересекаемой resting key64, новых key-level hits и newly-inside среди 15 диагностических точек не выявлено; предыдущий вариант прогона из-за alias baseline/candidate признан недействительным (`scratch/preexisting-penetration-20261101/HANDOFF-SMOOTH-NOTE-ENVELOPE-20261101.md`). Последующий полный scan всех 17 481 skin vertices против key64 дал 520→483 внутри, новых внутри 0, 37 вышли; три точки большого пальца остались внутри, а расстояние каждой до ближайшей границы увеличилось. Это не точная объёмная глубина и не полное доказательство triangle containment, но прежний strict gate не пройден; runtime-коррекция не внедрена. См. `scratch/preexisting-penetration-20261101/HANDOFF-KEY64-FULL-VERTEX-DIAGNOSTIC-20261101.md`.

Продолжение 2026-11-02: отдельная локальная correction свободного правого большого пальца в t=43.14 вывела три диагностические точки из key64 и уменьшила число внутренних skin-вершин 520→233, сохранив активный little69; это один кадр, не исправление поверхности целиком (`scratch/preexisting-penetration-20261101/key64-thumb-search-20261101/HANDOFF-KEY64-THUMB-LOCAL-SEARCH-20261101.md`). Исследовательский crossfade к активной thumb62 на шести кадрах 43.08–43.25 не ввёл новых inside vertex IDs или key-level hits, но строгий no-new triangle-pair gate не прошёл на 43.11/43.17/43.20; в момент onset три целевые точки оставались вне проекции key62 как до, так и после. На 43.25 все три находились над key62 с зазором около 2.8 мм, контакт не подтверждён. Исследовательские offsets в runtime не внедрены, continuous/release не проверены. См. `scratch/preexisting-penetration-20261101/thumb62-transition-20261102/HANDOFF.md`.

Общий экспериментальный per-finger поиск на трёх позах уменьшал penetration диагностических точек, однако 60 проверенных кандидатов не прошли строгий gate без новых пар треугольников; 641 eligible вариант полным mesh не проверялся. Независимый full-skin vertex-volume audit трёх rank-1 вариантов нашёл соответственно 3, 462 и 11 новых сочетаний vertex/key внутри закрытых локальных клавиш; left@43.5 впервые затронул соседнюю key56. Исходные поверхности/пересечения также уменьшились, но ни один из трёх вариантов не является безопасным решением. См. `scratch/preexisting-penetration-20261101/topk-geometry-audit-20261102/HANDOFF.md`; в runtime не внедрено.

Сверены переданный пользователем профиль и текущие значения built-in/reconstructed measured baseline: JSON-поля anatomy, behavior и skin совпадают; идентификаторы и ревизии разные, provenance старого bundle со `storageReadback=false` этим не подтверждается. Отдельный adaptive reference-blend на 92 узлах не защитил полную сетку: на t=5.55 две точки right little вошли в ранее ненажатую key72, а пары surface intersections изменились (`scratch/reference-pose-contact-20261101/geometry-runs/run-2026-11-01T222519-210Z-43772/handoff.md`). Исследование всех клавиш для fixed probes снизило новые/ухудшенные point-volume случаи до нуля, но практически подавило средний вес пресета; эти исследования в runtime не перенесены и contact/continuous safety не доказывают.

Продолжение 2026-11-01: устранена зависимость позы Rigged Experimental от ранее показанного lead-in: до реконструкции каждого кадра локальные трансформации костей восстанавливаются из bind pose GLB. Новый тест для обеих рук до исправления выявил расхождение вращения 0.17863 rad; после исправления сравнение свежей позы, перехода из lead-in и seek проходит. Focused набор: 30 тестов прошли, 1 тест указательного пальца превысил исходные 5 с и отдельно прошёл с лимитом 20 с; клиентский `tsc --noEmit` прошёл. В Browser Habanera со встроенным measured-профилем: начало воспроизведения и возврат к 6.65 с визуально проверены; левый большой палец на старте всё ещё выглядит за передним краем. Это исправление не решает позиционирование и контакт всей мелодии, приёмка открыта.

Дополнительная геометрическая проверка Habanera/measured на −2, −0.75 и 0 с сравнила production с отклонённым raw r2-кандидатом: реальные post-skin треугольники и замкнутые сетки ближайших клавиш. На −0.75 с три выбранные точки левого мизинца находятся внутри ещё ненажатой клавиши 38 в обоих вариантах; три точки правого большого пальца raw-кандидата — внутри клавиши 69. На 0 с поверхность мизинца пересекает клавишу 38 в покое, но с нажатой геометрией клавиши в этой статической выборке пересечения нет. Это три кадра и локальный набор клавиш, не проверка непрерывности, всей мелодии или контакта подушечек. Смена ближайшей ноты сама по себе не является столкновением. См. `scratch/physical-contact-20261101/HANDOFF.md`; raw-кандидат в runtime не внедрён.

По предложению о постоянной эталонной позе проведён изолированный SSR-эксперимент: ретаргетированный правый пресет плюс локальные дельты `qStart * inverse(qBaseline) * qLive` для 22 костей. В качестве гипотетического baseline выбран MotionPose Habanera t=0 из bundle профиля `b0815bae-02a6-4457-895a-fcd2096ce214@1` (название measured baseline); сохранённый пресет не идентифицирует свой MotionPlan/профиль, а совпадение этого профиля со встроенным `handthesia.builtin.rigged-hands-measured-baseline@0` не доказано. Нулевая дельта воспроизводит локальную позу с ошибкой до 0.000001708°; повторение кадров 0 и 5.55 с даёт нулевой дрейф фиксированных точек в точности диагностики. При этом на нескольких поздних нотах проекции точек на назначенные клавиши ухудшились с 3/3 до 0/3; это не измерение контакта. Проверено 7 уникальных кадров одной мелодии, без визуального подтверждения и контроля непрерывности. В runtime не внедрено; подробности `scratch/reference-pose-20261101/ssr-run-2026-11-01T191222-875Z-27528/handoff.md`.

Следующий изолированный прототип подбирал локальное сгибание активного пальца поверх reference-кандидата, с целью по бинарному полностью нажатому pivot клавиши. На left little/pitch 38 при t=0.15 пересечения поверхностей целевой клавиши уменьшились с 101 до 0 пар, но на right ring/pitch 73 при t=5.55 остались 48 пар, на left little/pitch 50 и left middle/pitch 54 при t=43.5 — 42 и 118 пар, а right thumb/pitch 62 оставался около 0.34 in над клавишей. Подбор выполнялся для пальцев раздельно; это не доказательство корректного совместного IK, анатомического касания или поведения непрерывной атаки. См. `scratch/active-finger-correction-20261101/HANDOFF.md`. Коррекция в runtime не внедрена.

Геометрический фильтр с ограничением до 20 полных проверок на цель нашёл свободные от обнаруженных пересечений локальные позы для left little 38 на t=0 и 0.15 и right thumb 62 на t=43.5. Для right ring 73 на t=5.55 и обеих левых нот аккорда t=43.5 первые 19 кандидатов не прошли; по 116 вариантов на каждую цель не проверялись. При поиске для одного пальца пересечение другого активного пальца оставалось, поэтому нужен совместный поиск. На right ring 73 фильтр 19 кандидатов занял 754 мс без baseline; покадровая пригодность не подтверждена. Seek повторно реконструировал позу, но использовал закэшированный результат поиска. См. `scratch/active-finger-correction-20261101/FULL-HAND-CAPPED-FILTER-HANDOFF-20261101.md`.

Совместный исследовательский поиск left middle 54 / little 50 на t=43.5 ранжировал 18 225 сочетаний, но первые 19 проверенных по полной сетке вариантов не прошли локальный collision-фильтр; оставшиеся не проверены. Весовой анализ лучшего по целевому расстоянию варианта показал на key55 114 пересечений/касаний с неизменёнными вершинами, взвешенными только на свободные index distal и thumb distal: повороты двух активных пальцев сами их не устраняют. На keys49/50 оставались треугольники little-цепочки. Это статическая диагностика, не измерение глубины или полная проверка клавиатуры; см. `scratch/active-finger-correction-20261101/TRIANGLE-WEIGHT-CAUSE-HANDOFF-20261101.md` и `scratch/active-finger-correction-20261101/JOINT-LEFT-MIDDLE54-LITTLE50-HANDOFF-20261101.md`.

В отдельном статическом опыте на той же позе свободные index/thumb подняты с максимумом 0.469 in по 112 контрольным вершинам, затем little повернут на +7.5° в основании: итоговая полная сетка не пересекает проверенные локальные закрытые клавиши 49/50/51/53/54/55; геометрия и выбранная поза повторены. Три диагностические точки little остаются на 0.0456–0.0577 in над бинарно нажатой клавишей 50, что означает зазор, а не подтверждённый контакт. Это только один кадр Habanera из восстановленного профиля `b081...@1`, без повторного поиска при seek, непрерывного движения и оценки анатомии; исследовательский вариант в runtime не внедрён. См. `scratch/active-finger-correction-20261101/little50-clearance-on-free-digit-base-20261101/HANDOFF-LITTLE50-CLEARANCE-20261101.md`.

Временной перенос той же левой позы исследован на пяти дискретных кадрах 43.40–43.60 с восстановленного MotionPlan; t=0 и 43.5 совпали с исходным bundle (численно и по нотам), повторный seek также совпал. Полная поверхность руки не пересекала проверенные локальные keys 49/50/51/53/54/55; все точки middle54/little50 были над клавишами, контакт не подтверждён. Правая активная thumb62 оставалась вне проекции и в 0.6036–0.6282 in от target top. Непрерывность между кадрами, другие клавиши и совпадение восстановленного профиля с текущим пользовательским не установлены; вариант не внедрён. Полная геометрия пяти времён baseline/candidate заняла 85.825 с, не подходит как покадровый solver. См. `scratch/active-finger-correction-20261101/temporal-transfer-20261101/HANDOFF-TEMPORAL-TRANSFER-20261101.md`.

До последующей интеграции проверка запястья подтвердила отсутствие отдельного учёта `pose.armEnd` в `RiggedExperimentalHand.update()`: вся группа ориентировалась по кисти, а локальные palm/forearm восстанавливались из bind pose. Исследовательский axis-only поворот предплечья с компенсацией ориентации ладони совпадает с направлением MotionPose на выбранных кадрах и сохраняет положения суставов, но вызывает существенную деформацию skin; естественность формы запястья и переходы требуют дополнительной оценки. Плоский открытый край на снимках находится у свободного конца короткого предплечья, а не доказан как шов запястья. `armEnd` не верифицирован как локоть, а GLB forearm segment короче соответствующего вектора MotionPose. Область исследований: `scratch/wrist-motion-20261101/`.

Исследовательский `dynamic-anchor-fit-20261101-EYycL6` применяет сдвиг к альтернативной позе с live palm/forearm, а не к текущему production mirrored-all-bones. Его значение −0.03793 in для Habanera нельзя представлять как результат исправления production: в актуальном source mode зафиксирован overrun около 0.033 in для трёх tip samples. Кроме того, альтернативный fit предлагает сдвиги до 1.325 in для других профилей/мелодий; контакт, проникновение и непрерывное движение остаются непроверенными. См. `scratch/dynamic-anchor-fit-20261101-EYycL6/criteria-results.md` с учётом этого уточнения.

Изолированный focused стенд на фактической production mirrored-all-bones позе (`tools/testing2-candidate/preview/exact-mirrored-focused-20261101-r1-zB4faT/summary.json`) проверил Habanera/measured в −2 и 0 с: на −2 три точки левого большого пальца выступают за передний край до 0.033 in; офлайн-перенос на −0.03204 in по Z уменьшает максимум до 0.001 in, сохраняя X/Z проекции исследованного мизинца. Это только две позы одной мелодии, а не проверка остальных профилей, непрерывности или столкновений; на 0 с выборочные точки большого пальца оказываются ниже верха клавиш. Коррекция в runtime не внедрена. Первые попытки exact-стенда завершились ожиданием `READY` из-за отсутствовавшего `publicDir` и 404 GLB; focused копия настроена отдельно и использовала реальные модели.

Дополнение: в живой вкладке выбран `Rigged hands — measured baseline` `4c4b13a1-01e0-41a5-b0d1-354374d5c2e6@1`. На −2 с в Habanera после Apply/Cancel большой сдвиг правой кисти визуально не наблюдался; левая форма различалась. Сохранена короткая запись `994c7493-d7a1-4a92-bcdc-f3e0834c44b6` (два сегмента, 101 observation, −2..7.221 с, профиль и GLB совпали); другие локальные записи сохранены. Отчёт: `scratch/rigged-live-contact-current-profile-20261031/report.md`. Переданный JSON профиля `4d2d9e90-8c95-45ab-b545-5e087716eaa8@1` имеет отдельный ID; общие числовые поля совпадают с записанными, однако capture не содержит ряд полей и не доказывает полную идентичность.

Replay из округлённого sourceMotionPose новой записи не прошёл проверку по bone/skin; восстановление записанных мировых трансформаций проверено только для статических кадров. Первоначальная заявка о 71/71 no-regression и 0 точек ниже top у coupled-кандидата отозвана: повторная оценка после детерминированного сброса состояния нажатых клавиш нашла 14 нарушений на целевых нотах, а варианты сглаживания также не прошли guard. Исследовательские отчёты — `scratch/hand-candidate-coupled-soft-preset-capture-994c-20261101-review/report.md` (старые измерения недостаточны) и `scratch/hand-candidate-temporal-coupled-soft-preset-resetfix-20261101/report.md` (исправленная проверка). Не внедрено в runtime; контакт, соседние клавиши, непрерывность и seek не приняты.

Продолжение 2026-10-31: изолированный Apply/Cancel на реальных GLB, Habanera −2 с и реконструированном measured-профиле восстановил исходную позу после Cancel с численной погрешностью; при Apply group обеих рук не сдвинулся, но левая поверхность изменилась (RMS 0.4104 in, максимум 1.2642 in), поскольку runtime отражает правую позу, а editor применяет сохранённую левую. Полный React UI и фактический сохранённый профиль этим не проверены. Отчёт: `scratch/rigged-preset-apply-cancel-20261030-2026-10-30T125107-084Z-84344/report.md`.

Сравнение Default и реконструкции measured на пяти моментах Habanera не подтвердило исправления контакта; сохранённый профиль пользователя не считывался. Отчёт: `scratch/habanera-profile-ab-20261030-03.json`. Исследовательский rigid root-кандидат на трёх временах из capture `c0461114-af4c-4576-b0b6-7993a2d24d56` воспроизвёл 6/6 пар рука/кадр в пределах точности сериализации; hashes `riggedExperimentalHand.ts` и `handRigBuilder.ts` отличаются от capture, поэтому совпадение исходного runtime не утверждается. На четырёх из пяти пар с активными нотами одна или более целей ухудшились по границам или расстоянию; кандидат не внедрён. Подробности и ограничения: `scratch/hand-candidate-wrist-boundary-20261031-run3/whole-hand-key-boundary-candidate.md`. Повторный доступ к in-app browser завершился тайм-аутом; текущее live playback не проверено. Исследовательский код и записи не являются приёмкой.

Статус: исследование и реализация по запросу пользователя; итоговая приёмка открыта. Приоритет — воспроизводимый контроль обеих рук, соответствие модели и MotionPose, безопасная стартовая поза и достижение клавиш большим пальцем. Предыдущие поправки осей указательных пальцев и бокового движения длинных пальцев сохранены в рабочем дереве. Проекции поверхности на клавиши сами по себе не доказывают контакт или отсутствие пересечений.

По последующему прямому запросу реализована первая версия Pose Mode для экспериментальных GLB непосредственно в сцене пианино: заморозка и редактирование обеих рук, выбор суставов и фильтра пальцев, управление всей кистью, переход по номеру и соседним доступным позам, отдельные черновики и локальные пресеты с проверкой идентичности GLB. Пресет служит эталоном в редакторе и не заменяет MotionPlan при воспроизведении; исходные GLB и профиль не заменяются. В живой сцене Habanera проверены выбор и вращение сустава, сохранение и повторное применение пресета, переход между позами, возврат к кисти и отмена. Focused Vitest: 18/18; полный `npm.cmd run typecheck` и `git diff --check` прошли, последний с предупреждениями line endings. Браузерный тестовый пресет «Проверка редактора Codex» оставлен пользователю. Покрытие доступных поз зависит от рассчитанных данных; полный gate анимации, проверка контакта и проникновения остаются открытыми.

Управление локальными пресетами расширено экспортом и импортом JSON, переименованием, подтверждаемым обновлением и удалением выбранного ID, а также атомарной проверкой уникальности имени. Существующие одноимённые записи не удаляются, различаются в списке; конфликтующий импорт не перезаписывает записи. Focused Vitest: 19/19, полный typecheck и scoped ESLint для store и панели прошли. Пользователь скачал `right_hand_starting_pose.rigged-hand-pose.json`; его структура и SHA обеих GLB проверены. Запись для левой руки в JSON не считается зеркальной.

Подключена копия пользовательского JSON как стартовая форма Rigged Experimental в lead-in: правая поза ретаргетируется на обе руки через реальную иерархию GLB, слева с отражением. По завершении lead-in слой плавно уступает MotionPose; при нулевом lead-in не действует. Эта копия не синхронизируется автоматически с последующими изменениями локального пресета. Глобальный transform JSON не переносится: на первом кадре Habanera он совпал с базовым, текущий якорь задаётся музыкой. Проверены 32 focused теста и typecheck; сравнение 22 костей и 15 точек сетки при совпадающем якоре прошло. Изолированная трёхракурсная сцена проверила переход, но не полный UI Cancel и не всю мелодию. На начальном кадре оценка левого большого пальца вне поверхности клавиш; контакт и отсутствие проникновения всех пальцев остаются открытыми. Доступ к пользовательской вкладке отклонён, live UI после подключения не проверен.

- `baseline`: контрольные позы, модели, профиль и воспроизводимые измерения; новые исследовательские файлы только в `tools/testing2-candidate` и `scratch`.
- `thumb_solver`: исследование кандидата для большого пальца на обеих руках; без изменений runtime до проверки на начальной и активных позах.
- `contact_map`: аудит существующих областей подушечек, геометрии клавиш и диагностики; без изменений runtime.
- Оркестратор проверяет совместимость, фактический результат и регрессию. Профили, ассеты, прочие изменения рабочего дерева и desktop сохраняются; пользователь разрешил локальный commit подготовленного scope, push/deploy не разрешены. Полная проверка контакта и плавности воспроизведения остаётся открытой.

Дополнение по прямому указанию пользователя: основная запись кадров переключена на `rigged-experimental`, Testing-архив сохранён. В открытом приложении Habanera Start/Stop сохранил 10 частей capture `d17796eb-6949-4c7b-874e-06cbff2fa783`: 843 записи, обе руки, профиль `b0815bae-02a6-4457-895a-fcd2096ce214@1`, отображаемое время от −2 до 48.568 с. На −2 source pose имеет время 0. Запись содержит положения костей, фактические post-skin точки и выборочные проекции на активные клавиши; анатомическая подушечка и столкновения этими данными не подтверждаются. Разрабатывается анализатор сегментов; повторяющиеся кадры при паузе не являются независимыми игровыми событиями.

Повторная браузерная проверка schema v2: пауза сохранена в двух кадрах и 338 пропущенных повторов с интервалами; игровая сессия `c0461114-af4c-4576-b0b6-7993a2d24d56` сохранена в шести частях, 512 записей с −2 до 47.28 с. В каталоге 17 из 20 разрешённых файлов; существующие записи не удалялись. Focused Vitest 28/28, полный `npm.cmd run typecheck` и `git diff --check` прошли; последний выводил только предупреждения о line endings. На переключении исходников в HMR наблюдались нулевые кадры; добавлен общий runtime instance, после полного обновления страницы запись снова подтверждена. Проверка фактического поведения при следующем HMR остаётся отдельной.

Анализатор `tools/testing2-candidate/contact/analyze-live-rigged-capture.mjs` проверен на прежней записи v1, паузе v2 и игровой записи v2; focused tests 6/6. Отчёт игровой сессии: `scratch/rigged-live-contact-v2-c0461114-af4c-4576-b0b6-7993a2d24d56/report.md`. Все 6 частей и обе GLB подтверждены, 396 подавленных одинаковых кадров описаны отдельно. Офлайн-кандидат совместного движения кисти/CMC уменьшил часть промахов, но на right thumb MIDI 61 остался промах на соседнюю клавишу и сместился активный указательный палец; runtime-коррекция не внедрена.

Продолжение на точных кадрах live capture: replay 6/6 в пределах округления. Ограниченный поиск по кисти и суставам большого пальца не нашёл улучшения, проходящего применённые guards; отдельные улучшающие целевую метрику варианты добавляли пересечения клавиш. Guards измеряют регрессию относительно уже проблемного baseline и не доказывают отсутствие исходного проникновения. [Исследование](../scratch/hand-candidate-capture-joint-guard-c0461114-adaptive/assessment.md). Анализатор перенесён на синтетические независимые тесты (7/7) и автоматически выбирает последнюю полную сессию.

Исследовательский контрольный набор Default и отдельно реконструированного measured-профиля и геометрический collision harness доступны в `tools/testing2-candidate/contact`. Соответствие реконструированного профиля сохранённому пользователем профилю не подтверждено. Кандидат подъёма большого пальца не внедрён: даже после коррекции есть подозрение проникновения в клавиши, а назначенные нажатия остаются нерешёнными.

## Удаление выпадающей кнопки Edit / History (Undo/Redo) — 2026-10-22

По прямому указанию пользователя удалена выпадающая кнопка меню Edit / History из верхней панели StudioShell: шорткаты Ctrl+Z и Ctrl+Y являются общеизвестными стандартами и полностью поддерживаются нативно на уровне клавиатурных обработчиков редактора аппликатуры.
- apps/client/src/studio/StudioShell.tsx: удалены неиспользуемые импорты Undo2 и Redo2, вариант edit из состояния menu, ссылки editMenuTriggerRef, canUndo/canRedo и блок разметки кнопки меню studio-edit-menu.
- apps/client/src/studio/studio.css: очищены селекторы .studio-edit-menu и скорректирована разметка сетки колонок хедера на мобильных/узких брейкпоинтах (@media (max-width: 1199px), 560px, 380px).
- tests/browser/: тесты переведены с кликов по кнопке меню на прямые проверки через клавиатурные сочетания Control+z и Control+y.
- Верификация: typecheck PASS, lint PASS, test:unit PASS, browser test 2/2 PASS в Chrome. Git stage/commit/push/deploy не выполнялись.

## Повторное исправление Anatomical (Realistic) — 2026-10-25

Статус: в работе, визуальная приёмка открыта. Пользователь сообщил, что после внешней реализации рекомендаций пальцы по-прежнему деформируются; контрольный пример — `Sonatina Piccolina` около 20-й секунды. Отчёт внешнего исполнителя рассматривается как описание намерений, а не подтверждение фактического подключения исправлений.

- Снимок пользовательских изменений до работы: `C:/Projects/pianomotion-studio-local-backups/20261025-realistic-repair-191302`.
- `realistic_runtime_repair` (GPT-6 Luna / xhigh): перенос позы, связь костей, нормали, контакт и focused regression tests; глобальная правка `_motion_pose` проверяется на вмешательство в другие модели.
- `realistic_assets_repair` (GPT-6 Luna / xhigh): проверка генератора и деформации ассетов; кандидаты только в scratch до визуального сравнения и разрешения root на замену public-файлов.
- `realistic_repair_qa` (GPT-6 Luna / xhigh): новый baseline и повторная проверка реальной игры, всех пальцев, соответствия времён позы/транспорта и ракурсов в `scratch/realistic-repair-20261025/`.
- Root проверяет изменения и изображения. Исходный `hand_standard.glb`, WebXR, незавершённая третья модель и посторонние изменения сохраняются. Commit/push/deploy не выполняются.

Уже подтверждены исходным кодом: сглаженные нормали GLB перезаписываются на UV-разрезанной сетке; ограничение масштаба anatomical-костей не согласовано с отдельными координатами соседних суставов; контактные цели и опорные вершины отсутствуют в фактическом пути загрузки anatomical GLB. Влияние каждого дефекта проверяется на новом baseline; численный PASS не означает визуальную приёмку.

## Устранение анатомических дефектов кисти, большого пальца и фаланг — 2026-10-23

По поручению пользователя проведён глубокий анатомический аудит и реализовано комплексное устранение биомеханических дефектов 3D-кистей:
- `anatomical_hand_sculptor` (GPT-6 Luna Extra High) владел `apps/client/src/render3d/handRigBuilder.ts`, `tools/build_anatomical_glb.py`, `apps/client/src/render3d/render3d.test.ts`, `apps/client/public/models/hands/anatomical_left.glb`, `apps/client/public/models/hands/anatomical_right.glb`.
- Реализованы ключевые анатомические исправления:
  1. **Устранение коллапса тенара**: в `reconstructHand3D()` шарнир CMC-1 перенесён из центра ладони на анатомическую позицию трапециевидной кости на лучевом крае запястья (`wrLocal[0] + radialSign * 0.28, wrLocal[1] - 0.12, wrLocal[2] - 0.42`), что устранило западание мышечного холма в воронкообразный кратер.
  2. **Поперечный пястный свод (купол кисти)**: суставы MCP (костяшки пальцев 2–5) выстроены по анатомической арке (вершина MCP3 $+0.10$ in, MCP2 $+0.04$ in, MCP4 $-0.05$ in, MCP5 $-0.14$ in с подворотом вовнутрь). Ограничено неестественное отведение мизинца.
  3. **Ограничение когтевидного загиба (DIP Flexion Clamp)**: в `orientBone()` избыточный изгиб дистальных фаланг пальцев 2–5 ограничен углом $\le 50^\circ$, устраняя когтевидный излом («пальцы-крючки») при нажатии клавиш.
  4. **Ориентация большого пальца и ногтя**: угол пронации дистальной фаланги 1-го пальца выставлен на $40^\circ$ ($38^\circ-42^\circ$), обеспечивая естественное туше радиальным краем подушечки.
  5. **Смягчение PBR-шейдинга**: `normalScale` снижен с 0.65 до 0.28, шероховатость настроена на 0.52, добавлены параметры подповерхностного рассеивания (SSS: transmission 0.04, thickness 0.18, attenuationColor 0xd94436, sheen 0.25).
  6. **Очистка развесовки скиннинга**: в `tools/build_anatomical_glb.py` исключено паразитное перетекание весов 2-го пальца на тенарный холм, веса нормализованы ($\sum w = 1.0$), пересобраны GLB-ассеты (15 130 вершин, 24 000 треугольников).
- Верификация: `render3d.test.ts` 19/19 PASS, `improvedHandIntegration.test.ts` 8/8 PASS, `improvedHandAssetsActual.test.ts` 4/4 PASS, полный unit suite 100 файлов PASS, typecheck PASS (0 ошибок), ESLint PASS (0 ошибок, 0 предупреждений).

## Anatomical (improved) — третья модель, реализация начата 2026-10-18

Возобновление 2026-10-23: по указанию пользователя сначала интегрирован актуальный GitHub. `main` безопасно fast-forward до `15119abd036d45e8bf4a29cede7aa6dda161b3f2` (dev.23, +32 коммита). Резервная копия всех 59 локальных файлов: `C:/Projects/pianomotion-studio-local-backups/2026-10-23-before-upstream-64586929`. Восемь пересечений перенесены без конфликтов, остальные 51 файл совпадают с копией по SHA-256; index пуст. Исполнители GPT-6 Luna / xhigh: `hand_assets_resume` — конвейер/ассеты; `hand_runtime_resume` — привязка carpal-корней к запястью; `hand_qa_resume` — свежий baseline на новом движке и browser checks. Сначала фиксируется baseline без изменения runtime, затем исправление и независимый просмотр root. Коммит и публикация не выполняются.

Состояние 2026-10-19: [протокол проверки](evidence/anatomical-improved/VERIFICATION.md). Воспроизводимый оптимизированный пакет 5,94 MiB, LOD 34 999 / 17 999 / 8 000 треугольников на руку, шесть GLB без ошибок/предупреждений валидатора. Исправлен дефект типа `skinIndex`, из-за которого поверхности рук не рисовались при корректных CPU-координатах. После исправления обе кисти видны в четырёх камерах, но root отклонил деформацию оснований больших пальцев; проверка касания и финальная browser/export/production-приёмка продолжаются. Численный PASS не закрывает визуальный gate.

Пользователь утвердил [план](ANATOMICAL_IMPROVED_PLAN.md) и поручил реализацию. Третья опция `anatomical-improved` сохраняет существующие `anatomical`/`webxr`, текущий default и пользовательские правки. Исходный GLB и прежние ассеты защищены SHA256 inventory; исходный dirty diff сохранён в `scratch/improved-baseline/`. `improved_hand_assets` (GPT-6 Luna / xhigh) владеет новым конвейером и `public/models/hands/improved/**`; `improved_hand_runtime` — runtime/LOD/loader и semantic tests; `improved_hand_settings_qa` — settings/i18n и отдельной browser-проверкой. Root согласует контракт, проверяет интеграцию, изображения и замеры. Целевые LOD/размеры и FPS являются бюджетами до фактических измерений; gate не закрыт. Desktop, старые модели, npm manifests/lock и публикация вне текущей области.

## Высокополигональная анатомическая 3D-модель рук Meshy AI и 2K PBR-текстуры — 2026-10-18

По прямому выбору пользователя (Вариант 1) на базе предоставленной модели `hand_standard.glb` (референс [Meshy.ai](https://www.meshy.ai/cs/posts/hand-01a06f45-5a85-728f-877e-489b4ec41558)):
- Создан воспроизводимый конвейер `tools/build_anatomical_glb.py`:
  1. Сварка дубликатов вершин по уникальным координатам в 100% герметичный многообразный меш (welded manifold, 0 открытых рёбер).
  2. Чистый срез предплечья на анатомическом уровне запястья ($Y \ge -0.28$) с образованием ровно одной круговой граничной петли из 58 вершин, идеально стыкующейся с манжетой фрака (center distToWrist = 0.16 in = 4 мм).
  3. Децимация `fast_simplification` с 1,34 млн до 24 000 треугольников без единой дыры или трещины.
  4. Применение `KHR_texture_transform` (scale: `[16.0022221, 15.8064184]`, offset: `[7.6999997e-05, 0.0122619867]`), барицентрический перенос UV и нормалей граней, разбиение вершин по швам (кластеризация по порогу 0.06075) с получением 15 130 вершин, 24 000 треугольников и 0 треугольников, пересекающих швы развёртки (max UV span 0.05285).
  5. Взвешенное Kabsch-выравнивание к скелету WebXR `left.glb` (средняя ошибка 1.13 см, запястье 0.50 см).
  6. Интерполяция весов скиннинга 4-NN по всем 25 костям скелета WebXR (для левой руки из `left.glb`, для правой руки с зеркалированием $X \to -X$, нормалей $N_x \to -N_x$ и инверсией обхода граней из `right.glb`).
  7. Подготовка 2K PBR текстур (Base Color JPEG 92%, Normal Map PNG) с фотореалистичными ногтями, лунулами, валиками кутикулы, кожными порами и венами.
  8. Сборка бинарных glTF-ассетов: `apps/client/public/models/hands/anatomical_left.glb` (4.38 MB, 15 130 вершин, 24 000 треугольников) и `anatomical_right.glb` (4.38 MB).
- Исправление трёх дефектов реализма:
  - **Отвалившиеся ногти**: процедурные 3D-пластины ногтей скрыты (`nail.visible = false`) для модели `"anatomical"`, поскольку фотореалистичные ногти смоделированы непосредственно в геометрии и текстуре Meshy-модели; для `"webxr"` процедурные ногти остаются видимыми.
  - **Масштаб и ориентация текстур**: текстурные координаты отмасштабированы в конвейере сборки; в `handRigBuilder.ts` для PBR-текстур выставлен `flipY = false;`; в `configureMaterialForModel("anatomical")` отключено наложение вершинного цвета (`vertexColors = false; color.setHex(0xffffff)`), предотвращая потемнение и грязный оттенок кожи.
  - **Артефакты растяжения меша (швы UV)**: барицентрическая интерполяция UV и деление вершин вдоль швов устранили растянутые грани.
  - **Петля запястья**: реализована двойная схема поиска граничной петли (прямой поиск по индексам для WebXR с 20 вершинами и пространственный поиск с отменой внутренних швов для анатомической модели с 58 вершинами).
- Верификация: `render3d.test.ts` 18/18 PASS, полный тестовый набор 71 файл / 656 тестов PASS, typecheck PASS, lint PASS.

## Glow активных 3D-нот — dev.21, 2026-10-18

`active_note_glow` (GPT-6 Luna Extra High) владел fallingNotes3dView.ts, новым helper и focused tests. Root: shared versions/release description, browser-привязка к музыкальному времени, визуальная приёмка, совместимость с сатиновым deck и документация. Root вернул на исправление ось масштаба, повторное объявление shader attribute и слишком тонкий ореол; исправления проверены. Эффект только у активных блоков, с цветом руки, ограниченными заранее выделенными instance-буферами и сохранением контура; без общего bloom сцены, изменений звука, транспорта или музыкальных данных. Chrome/Edge по 2/2 PASS, render3d 29/29, scoped lint/harness tsc/build PASS. Общий typecheck прошёл на финальном повторе после параллельных правок practice-тестов; первоначальные ошибки отражены в протоколе. [Протокол](evidence/active-note-glow-2026-10-18/VERIFICATION.md). Принята только область glow; commit/push/deploy не выполнялись. Существующие пользовательские изменения сохранены.

## Мягкие блики экрана нот — dev.20, 2026-10-18

`soft_note_surface` (GPT-6 Luna Extra High) владеет только материалом deck в fallingNotes3dView.ts; пять параметров изменены поверх существующих правок. Root: matched screenshots/метрики яркости, изолированные Chrome/Edge, focused regression, версии и документация. Геометрия, освещение и музыкальные данные сохранены. Первое измерение включило неизменные яркие пиксели нот; тестовый sampler уточнён без ослабления критерия подавления бликов. Chrome/Edge по 1 сценарию с двумя ракурсами PASS, render3d unit 26/26, typecheck, focused lint, harness tsc и build PASS. [Протокол](evidence/note-surface-2026-10-18/VERIFICATION.md). Принята только область материала; коммит/публикация не выполнялись.

## Второй этап практики: A–B и закладки — dev.22, 2026-10-18

`practice_transport`, `practice_architecture` и `practice_ui` (GPT-6 Luna Extra High) реализовали Transport/запись, optional practiceState в contracts/IndexedDB/recovery/package, Player/Play Along, PracticePanel/Shell/layout и шесть переводов. Root проверил handoffs и интеграцию, вернул на исправление bounded SoundFont windows, readiness ordering, pending-preparation races, Signalsmith future scheduling, keyboard/focus и mobile heading. Дополнительные release subagents подготовили metadata, harness и удаление незавершённого selector только из изолированной копии. Итоговая копия: 67 unit files / 639 tests PASS, full types и lint PASS, production build PASS; Chrome подтверждает девять уникальных сценариев исходным и focused прогонами, Edge 9/9 PASS. [План](PRACTICE_STAGE2_PLAN.md), [точный протокол и ограничения](evidence/practice-stage2-2026-10-18/VERIFICATION.md).

Пользователь после реализации явно разрешил commit, push и deploy накопленных изменений. Публикуется замороженный снимок dev.22 из scratch/release-dev22: параллельная незавершённая настройка модели рук остаётся в исходном checkout, рабочие файлы не откатываются. Root формирует Git index из проверенной копии и контролирует Pages workflow/live build. Старые menu/rail/library/audit/stage изменения сохранены; desktop и зависимости не менялись. Локальный этап завершён; общий migration/полный CI gate не объявляется закрытым.
## Сохранение выбора библиотеки после refresh — 2026-10-18

Пользователь просит сохранять настройки Built-in Melodies. `library_preferences` (GPT-6 Luna Extra High) владел BuiltinMelodiesDialog.tsx, новым libraryPreferences.ts и focused unit: filter, sort и query, lazy restore и синхронное best-effort сохранение, безопасная валидация хранилища. `library_preferences_browser` подготовил library-preferences.spec.ts и scoped tsconfig: close/reopen, refresh, welcome → player, сброс defaults и избранное; узко исправил прежний неоднозначный Browse locator в существующем сценарии. Root проверил diff и снимок, уточнил relative row locators, выполнил независимые unit/typecheck/lint/bundle и последовательные Chrome/Edge с отдельным cache. Итог: 12/12 focused unit, typecheck/lint/Vite bundle PASS; Chrome 3/3 и Edge 3/3 PASS. [Протокол и снимки](evidence/library-preferences-2026-10-18/VERIFICATION.md). Локальное исправление завершено; избранное, проекты и прежние menu/rail/stage изменения сохранены. Версии/зависимости/desktop вне scope, Git stage/commit/push/deploy не выполнялись; общий release gate не закрыт.

## Быстрые действия левой панели — 2026-10-18

Пользователь утвердил первый этап: Библиотека, Импорт MIDI и Аудиозапись. `rail_implementation` (GPT-6 Luna Extra High) владел StudioShell.tsx/studio.css: существующие callbacks, прямой переход на Audio, фокус и адаптивная панель. `rail_localization` подготовил новый rail-контракт и переводы EN/CS/UK/DE/ES/IT. `rail_browser` подготовил rail-quick-access.spec.ts и scoped tsconfig: реальные действия, доступность, narrow/short viewport и screenshots. Root проверил diff и снимки, вернул на уточнение docking offset, компактный mobile row и порядок modal/localization browser-проверки. Итог: 4/4 focused unit, typecheck/lint/Vite bundle PASS; четыре уникальных Chrome-сценария подтверждены исходным и focused прогонами, Edge 4/4 PASS. [Точный протокол и снимки](evidence/rail-quick-access-2026-10-18/VERIFICATION.md). Первый этап локально завершён; A–B и закладки остаются следующим этапом. Существующие menu/audit/CI/stage изменения сохранены. Версии/зависимости/desktop вне scope, commit/push/deploy не выполнялись; общий release gate не закрыт.

## Рассеянный концертный свет — dev.19, 2026-10-18

Пользователь запросил столб рассеянного света и подсветку краёв круглой площадки по прежнему референсу. `concert_stage` (GPT-6 Luna Extra High) владел только PianoStage3D, новым `pianoStageAtmosphere.ts` и focused unit. Root сократил через исполнителя лишнюю детализацию, уточнил quality/visibility/reflector-контракт, вернул первый жёсткий конус по P1 и принял смягчённую вторую итерацию. Root владеет браузерным сравнением on/off, fixed/manual стабильностью и fade, общими версиями/описанием, документацией и интеграционным ревью. Общие preset/brightness/quality сохранены; новые пункты UI не добавлены. Chrome 4/4, Edge 4/4, focused unit 3/3, typecheck/lint/build PASS. В полном unit-прогоне 601/602 и таймаут неизменённого теста перепланирования ядра; отдельный повтор файла прошёл 6/6, исходный тест за 1885 мс при прежнем лимите. [Точный протокол и визуальные итерации](evidence/stage-atmosphere-2026-10-18/VERIFICATION.md). Одновременные menu/rail/hand-rig и прочие пользовательские правки сохранены. Принята только область света, общий release gate не закрыт. Commit/push/deploy не выполнялись.

## Восстановление видимости меню File/Export — 2026-10-18

Пользователь сообщил, что File и Export показывают по одному пункту. `menu_repair` (GPT-6 Luna Extra High) владел StudioShell.tsx/studio.css: portal вместо обрезаемого вложенного popover, привязка к кнопке, focus/outside-click и responsive layout. `menu_browser` подготовил menu-visibility.spec.ts и scoped tsconfig: реальные hit-test/viewport/action/keyboard проверки. `menu_inventory` независимо сверил исторический набор пунктов и handlers read-only. Root воспроизвёл исходный дефект, проверил diff и изображения, выполнил независимые unit/typecheck/lint/Vite bundle и последовательные Chrome/Edge с отдельным cache. Итог: File 5 и Export 3 пункта полностью доступны; 4/4 focused unit, Chrome 4/4, Edge 4/4 PASS. [Протокол и снимки](evidence/menu-visibility-2026-10-18/VERIFICATION.md). Исправление локально проверено; общий release gate не закрыт. Существующие audit/stage/CI изменения сохранены, версии/зависимости/desktop вне scope. Commit/push/deploy не выполнялись.

## Концертная площадка — dev.18, 2026-10-18

`concert_stage` (GPT-6 Luna Extra High): круглый пол, radial fade, Reflector, свет, renderer lifecycle и unit. `stage_controls`: Inspector/styles и шесть локализаций. `stage_verification`: реальные WebGL/browser-сценарии и отдельный стенд. Root: общие settings-контракты, Player/display/export wiring, debounce persistence, версия, независимое ревью и последовательная приёмка. После исчерпания квоты исполнителя browser-сценарии доведены root: правильный canvas locator, более плотные измерения открытого пола, проверка одинаковых кадров до сравнения движения, локальная favicon. Порог движения отражений учитывает физическое перекрытие корпусом; снимки и метрики сохраняются. Параллельные изменения пользователя не откатываются. [Результаты и ограничения](evidence/concert-stage-2026-10-18/VERIFICATION.md). Публикация не запрошена.

## Исправление четырёх дефектов аудита — 2026-10-18

Пользователь разрешил сохранить план и приступить. [План и критерии приёмки](AUDIT_REMEDIATION_PLAN.md). `repair_session` (GPT-6 Luna Extra High): bootstrap/open lifecycle, полный recovery snapshot и regression tests; первым владел App/PianoPlayer. `repair_playalong`: тайминг, voice identity и отмена аккомпанемента; callback wiring в PianoPlayer выполнен после явной передачи владения. `repair_waveform`: соответствие waveform позиции аудио, focused tests и настоящий browser canvas. Root проверил код, вернул на исправление teardown/readiness и ошибки browser harness, выполнил общие проверки и последовательную приёмку Chrome/Edge. Итог: 594 unit PASS, typecheck/lint/build PASS, 11 уникальных browser-сценариев подтверждены в Chrome focused прогонами и 11/11 в Edge. Из-за параллельных изменений и Vite reload browser evidence снят в отдельной локальной копии с собственным cache; functional code совпадает с checkout, различается только release description dev.17/dev.18. [Подробный протокол и границы](evidence/audit-remediation-2026-10-18/VERIFICATION.md). Четыре дефекта локально исправлены и проверены; общий release/roadmap gate не закрыт. Существующие изменения и параллельная сцена сохранены; desktop, зависимости, версии и goldens вне scope. Commit/push/deploy не выполнялись.

## Золотая надпись рояля — dev.17, 2026-10-18

После утверждения текста `grand_highway` (GPT-6 Luna Extra High) владел `pianoBranding3d.ts` и wiring в keyboard3dView. Root проверил интеграцию, уменьшил размер до сдержанной эмблемы через исправление исполнителю, владел browser-крупным планом и версиями. Общие файлы редактировались узко; появившиеся параллельные изменения App/sessionOperation, waveform и play-along сохраняются. [Протокол](evidence/piano-branding-2026-10-18/VERIFICATION.md). Commit/push/deploy не запрошены.

## Сглаживание корпуса — dev.16, 2026-10-18

`grand_highway` (GPT-6 Luna Extra High) подготовил helper creased normals и regression test; `grand_visual` (GPT-6 Luna Extra High) подготовил стенд крупного плана. После исчерпания квоты исполнителей root завершил wiring в production cheek/rim, отдельные крупные планы слева/справа, сравнение до/после и независимые проверки. Существующие dev.14–15 изменения сохранены. [Протокол](evidence/case-smoothing-2026-10-18/VERIFICATION.md). Commit/push/deploy не запрошены.

## Экран нот по контуру рояля — dev.15, 2026-10-18

`grand_highway` (GPT-6 Luna Extra High): общий контур корпуса, поверхность нот и ограничение нот по полосам клавиш; владеет render3d geometry files и focused unit tests. `grand_visual` (GPT-6 Luna Extra High): отдельный browser-spec/стенд с реальным WebGL. Root: версии, App/Player release description, документация, независимое ревью и последовательная приёмка Chrome/Edge. Существующие незакоммиченные CI/audio-исправления сохранены. Пройдены 20 render3d unit, реальный WebGL Chrome/Edge с четырьмя fixed-ракурсами, typecheck, lint, build; root вернул исполнителю и проверил исправление ошибки типов в новом regression test. [Результаты и границы](evidence/grand-highway-2026-10-18/VERIFICATION.md). Публикация не запрошена.

## Адаптация browser CI к 2D/3D — 2026-10-18

По запросу пользователя исправляем проверки `Verify studio`, сохраняя продуктовые функции и незавершённую параллельную локализацию. `ci_ui_specs` (GPT-6 Luna Extra High) владел UI-specs, `ci_specialized_specs` — Worker/audio/PWA/SoundFont-specs; `ci_test_review` независимо проверил предпосылки тестов. Root владеет общими helpers, интеграционными исправлениями, последовательными прогонами и протоколом. После исчерпания квоты исполнителей root завершает найденные интеграционные исправления. Пользовательский выпуск `4e51283` dev.13 включил первоначальную часть адаптации; текущие проверки и исправления строятся уже поверх него.

В тестах различаются видимая сцена и идентичность каждого renderer, явно задаётся пустой старт для импорта, проверяются Native и Python Worker, подтверждённые настройки IndexedDB и обработанная прокрутка перед выбором ноты. Обычные UI-сценарии используют настоящий synth/2D через интерфейс; отдельные проверки сохраняют default SF3 и реальный 3D. Goldens, допуски, skips/retries неизменны. Аудиоприёмка дополнительно выявила реальную гонку: Synth автоматически возобновлял suspended OfflineAudioContext при старте ноты, нарушая окна подготовки экспортёра. Root воспроизвёл её unit-тестом и browser repeat и ограничил auto-resume live-контекстом; версия повышена до dev.14. [Правила browser-проверок](../tests/browser/README.md), [фактическая приёмка](evidence/ci-adaptation-2026-10-18/VERIFICATION.md). Итоговый gate требует самостоятельного результата всех групп Chrome/Edge; локальная адаптация не объявляет GitHub CI зелёным. Commit/push/deploy в этом запросе не выполняются.

## Локализация интерфейса (i18n): EN, CS, UK, DE, ES, IT — 2026-10-18

По прямому указанию пользователя реализована мультиязычная локализация интерфейса:
- Исходный пул: Английский (`en`, English) и Чешский (`cs`, Čeština).
- Расширение пула: Украинский (`uk`, Українська), Немецкий (`de`, Deutsch), Испанский (`es`, Español) и Итальянский (`it`, Italiano).

Оркестратор разделил работу на специализированных исполнителей GPT-6 Luna Extra High:
1. `i18n_core`: Базовая типизированная архитектура i18n (`apps/client/src/i18n/`):
   - Контракты типов `TranslationDictionary`, `AppLanguage = "en" | "cs" | "uk" | "de" | "es" | "it"`, `I18nContextValue`.
   - Полные словари для английского (`locales/en.ts`) и чешского (`locales/cs.ts`) языков.
   - Автономный `getTranslation(lang, path, params)` с интерполяцией и fallback на английский.
   - Реактивный `I18nProvider` и хук `useI18n()` с реакцией на смену настроек.
   - Расширение `Settings` полем `language` с сохранением в IndexedDB и localStorage.
2. `i18n_settings_modals`: Локализация окон и настроек:
   - `SettingsModal.tsx`: селектор всех 6 языков в настройках, перевод всех вкладок (General, Audio, Engine, Storage).
   - `ProfileModal.tsx`, `BuiltinMelodiesDialog.tsx`, `VideoExportModal.tsx`.
3. `i18n_studio_player`: Локализация оболочки и плеера:
   - `StudioShell.tsx`, `StudioWorkspace.tsx`, `ProjectsPanel.tsx`, `PianoPlayer.tsx`, `FingeringToolbar.tsx`.
4. `i18n_uk_de`:
   - `locales/uk.ts`: полный украинский словарь (242 ключа: аплікатура, клавіатура, ліва/права рука, звуковий банк, вбудовані мелодії, експорт).
   - `locales/de.ts`: полный немецкий словарь (242 ключа: Fingersatz, Klaviatur, linke/rechte Hand, SoundFont, integrierte Melodien, Export).
5. `i18n_es_it`:
   - `locales/es.ts`: полный испанский словарь (242 ключа: digitación, teclado, mano izquierda/derecha, banco de sonidos, melodías integradas, exportación).
   - `locales/it.ts`: полный итальянский словарь (242 ключа: diteggiatura, tastiera, mano sinistra/destra, banco di suoni, brani integrati, esportazione).

Результаты верификации:
- 100% структурное соответствие (242/242 ключа во всех 6 языках), интерполяционные плейсхолдеры `{name}`, `{time}`, `{date}`, `{progress}` идентичны.
- `npm run test:unit`: 54 файла, 573 теста PASS (0 failures).
- `npm run typecheck`: PASS (0 ошибок).
- `npm run lint`: PASS (0 предупреждений/ошибок).
- `npm run build`: PASS (сборка релиза успешна).

## R3D-01–04 — dev.12, 2026-10-17

Номер повышен с dev.11 по прямому указанию пользователя: dev.11 уже опубликована им на GitHub. Существующие скриншоты/метрики остаются историческим свидетельством проверенного кода до переименования; новая сборка dev.12 проверяется отдельно.

База d5caa72, пользовательские исправления dev.10 сохранены. Три GPT-6 Luna Extra High: r3d_scene — pianoScene3d и отдельные regression tests (камера/manual export, пустой PerformancePlan); r3d_hover — handRigBuilder/render3d.test (непрерывный release); r3d_ui — StudioShell/styles/types и UI tests (адаптивная камера). Root владеет версиями/lockfile, App/Player release text, документацией, интеграционной и media/browser проверкой. Общие файлы имеют одного владельца. Новые модели и зависимости не входят. После реализации пользователь отдельно разрешил commit/push/deploy версии dev.12. Результаты: 556 unit, typecheck/lint/build, 13 numerical parity и независимые исходные repro PASS; реальный Chrome проверил четыре fixed-камеры, MP4/WebM, decode/audio/seek; 14 viewport measurements PASS после возврата UI на исправление. Edge и полный production-PWA/media CI остаются открыты. [Протокол dev.12](evidence/3d-repair-2026-10-17/VERIFICATION.md). Во время работы появился отдельный пользовательский коммит 74d0050; root commit/push/deploy не выполнял.

## Native full parity и локальный журнал — dev.9

Пользователь поручил довести Native до полного паритета и добавил ошибку неполного motion-window и запрос локального логирования. Три GPT-6 Luna Extra High: `native_hands_repair` владеет hands/geometry/pianist и геометрическими тестами; `native_api_repair` — API, Python compatibility, MIDI/fingering и строгими API-тестами; `native_acceptance` — новый реальный Worker parity browser suite. Root владеет журналом и его UI, Worker/Transport/Player интеграцией, CI, версиями/lockfile, независимой приёмкой и документацией. Существующие dirty изменения dev.8 сохранены. Goldens и допуски неизменяемы; никакого fixture-specific вывода или Python fallback. Commit/push/deploy не запрошены. Текущий результат фиксируется после freeze исходников.

## Native calculation repair — dev.8

После пользовательской самостоятельной доработки база заново прочитана: HEAD `7edd431`, дерево чистое. Три GPT-6 Luna Extra High: `native_hands_repair` — hands/geometry/pianist (изменён только hands); `native_api_repair` — API/MIDI/общая identity и тесты; `native_acceptance` — настоящий Worker browser spec. Root владеет Worker factory, Player/Inspector, export runtime snapshot, build/version/lockfile, независимой приёмкой и отчётом. Обнаруженные test-harness ошибки возвращаются в собственные проверки, численные goldens не меняются. [Результаты и открытые границы](DUAL_ENGINE_REVIEW.md). Коммиты/push/deploy не запрошены.

## Встроенный MuseScore General и SF3 — dev.7

Три GPT-6 Luna Extra High: `sf3_parser_provider` — SF3 RIFF/Ogg metadata, ограниченный decode/provider; `builtin_sf3_asset` — подтверждённый MIT source/provenance, генератор, loader, затем два browser-сценария; `fazioli_repair` — первичные источники/авторская версия и отдельная проверяемая копия без изменения оригинала. Root владеет synth SF3 channel semantics, Settings/Player/Transport, версиями/lockfile, build/PWA, существующими browser suites, docs и независимой приёмкой. Для SF2 reciprocal links остаются строгими, MuseScore SF3 zero-links читаются как независимые channel zones по SF3 RFC. Нет нового разрешения commit/push/deploy; исходники пользователя защищены.

## Встроенные мелодии — dev.6

По запросу пользователя подключается `builtin_melodies/midi/` (162 файла). GPT-6 Luna Extra High: `builtin_catalog_assets` — генератор/loader/unit; `builtin_catalog_ui` — каталог и ProjectsPanel. После их freeze `builtin_source_identity_repair`, затем `catalog_identity_finalize` исправляют обнаруженные полным контрактом identity/diagnostics/duplicate-motion ошибки. Оркестратор владеет App/Player/StudioShell, версиями/lockfile, build/offline-интеграцией и независимой браузерной приёмкой. Пользователь позднее разрешил commit/push/deploy после проверок. [Протокол dev.6](evidence/builtin-melodies-2026-10-16/VERIFICATION.md).

Дополнительный запрос: проверить все восемь локальных банков. `all_soundfont_banks` — parser/global generators и read-only metadata/PCM audit; `sf2_envelope_hardening` — synth/envelopes/loop defaults; `bank_browser_harness` — новый native acceptance spec. Root уточнил правила range/root-key по первичному SF2 spec, независимо выполняет финальные Chrome/Edge и сохраняет различие между рабочими банками, повреждённой стереоссылкой Fazioli и неподдерживаемым SF3. Три исполнителя одновременно не превышены; пользовательские банки не публикуются. [Протокол банков](evidence/user-soundfonts-2026-10-16/VERIFICATION.md).

## SF2 stereo/Blob цикл dev.5

Принят план поддержки связанных L/R PCM-сэмплов и входных банков до 1 GiB. Три GPT-6 Luna Extra High: `sf2_blob_storage` — парсер/Worker/hash/IndexedDB/Settings; `sf2_stereo_synth` — пары голосов/provider/output/factory; `sf2_export_checks` — снимок экспорта/offline/media. Оркестратор владеет общими контрактами, Transport/Player, hash-wasm/lockfile, версией dev.5 и независимой приёмкой. [Контракты, ограничения и статус](SOUNDFONT_STEREO_IMPLEMENTATION.md).

Дополнительный цикл по пользовательскому логу 16 октября: `motion_buffering_repair` исправил выбор первого пропуска и граничный continuation; root интегрировал адаптивный резерв и раннюю подкачку. `sf2_completion_repair` завершил per-channel cleanup/loop-state и независимо просмотрел Blob/provider/export. `sf2_native_acceptance_repair` исправил порядок IDB error/abort, повторное открытие video helper и после независимого сбоя реального банка снял лишнее требование одинаковых L/R lengths/loop offsets. Владение четырьмя parser/synth файлами было явно передано ему после freeze прежнего владельца. Root повторяет native-приёмку последовательно; все результаты и первоначальные неудачи зафиксированы в [отчёте dev.5](evidence/sf2-motion-2026-10-16/VERIFICATION.md). Коммит/push/deploy не выполняются.

## UI-цикл dev.4: меню команд и автопереход

Пользователь одобрил удаление второй строки инструментов: Undo/Redo в Edit, Keyboard shortcuts в Help (?), Auto-advance около пальцев в шапке. Исполнители GPT-6 Luna Extra High: `editor_commands_ui` владеет editor UI/Player/studio shell и их локальными интерфейсами; `editor_autoadvance` — editorState, команды, типы EditorAction и семантические unit-тесты. Оркестратор владеет npm manifests/lockfile (dev.4), browser-проверками, документацией и интеграционной приёмкой. Состояние сессии, история, Worker и canvas должны сохраняться. Результаты проверок записываются после интеграции.

Результат: 401 unit, typecheck/lint и project-path build PASS; Edge 13/13, Chrome 11 первоначальных PASS + 3/3 финальных focused. Независимая проверка выявила переполнение шапки при 900 px и закрытие нижней панели по Escape из справки; исполнитель исправил оба дефекта, повторные проверки прошли. Проверена доступность всех 88 клавиш через вертикальную прокрутку на 390×844. Версия синхронизирована до dev.4. [Полное свидетельство](evidence/editor-command-menus-2026-10-15/VERIFICATION.md).

Отдельный read-only исполнитель `pages_release` установил причину остановки Windows CI после прежнего исправления Python LF: autocrlf менял текстоподобную invalid MIDI fixture. Оркестратор добавил узкий `-text` атрибут и проверил SHA-256 в свежем autocrlf checkout. Содержимое fixture и эталоны не изменены; полный удалённый CI требует собственного результата.

## Цикл публикации GitHub Pages: 2026-10-15

Добавлен `.github/workflows/deploy-pages.yml` для push в `main` и ручного запуска. Build job устанавливает Node.js 24 и зависимости, выполняет `npm run typecheck`, `npm run lint`, `npm run test:unit`, затем `APP_BASE=/pianomotion-studio/ npm run build` и загружает `apps/client/dist/`. Полные Windows Chrome/Edge suites остаются в отдельном `verify.yml`; они не входят в Pages deploy gate.

Deploy job требует успешную сборку, ветку `main` и Actions variable репозитория `PAGES_ENABLED=true`. У него только `pages: write` и `id-token: write`; используется environment `github-pages`. При выключенном gate проверки и артефакт сборки всё ещё выполняются, публикация пропускается. Ручной запуск с другой ветки также не публикует сайт.

Итог на 2026-10-15: после явного разрешения пользователя репозиторий сделан публичным, GitHub Pages включён, а `PAGES_ENABLED=true`. Deployment run [38762695870](https://github.com/shafranek-js/pianomotion-studio/actions/runs/38762695870) успешно собрал сайт за 38 секунд и выполнил deploy за 50 секунд на commit `07cae1c`; опубликованный адрес — https://shafranek-js.github.io/pianomotion-studio/. Первая попытка настройки Pages до смены видимости получила HTTP 422 из-за плана private-репозитория; этот отказ сохранён как исторический.

Отдельный Verify run [38744216820](https://github.com/shafranek-js/pianomotion-studio/actions/runs/38744216820) завершился одинаково в Chrome и Edge на первом шаге `Python Core and Frozen Goldens`: SHA-256 `handthesia_core/__init__.py` был другим после Windows CRLF checkout. CRLF bytes дают именно хэш из лога, тогда как Git blob и manifest используют LF. Добавлен `.gitattributes` с LF для `python-core/handthesia_core/*.py`. CI rerun после этой правки ожидается; прежний run остановился до typecheck, lint, unit, build и browser suites и не является результатом этих проверок.

## UI-цикл 2026-10-15: назначения в верхней панели

По запросу пользователя переносим только группу назначений руки/пальцев/Clear/Unplayable/Gliss в header, видимую в Fingering. Исполнитель `fingering_header` — GPT-6 Luna Extra High; область записи: editor toolbar/editor, Player и studio shell/styles. На этот цикл Player делегирован этому единственному исполнителю. Оркестратор обновляет версии до dev.3, документацию и browser-сценарии, независимо проверяет адаптивность и сохранение истории. Общие зависимости и lockfile остаются у оркестратора. Результаты проверки фиксируются после интеграции; прежняя приёмка аудита не заменяет проверку этого UI.

Сдача dev.3: исправлены замечания интеграционного ревью к ширинам колонок и выравниванию вспомогательных команд. Независимые проверки: 25 unit; Chrome 11 + дополнительный responsive + финальные 2; Edge 11; typecheck, scoped lint/build/diff-check PASS. Проверены шесть стандартных окон и четыре граничные ширины, просмотрены финальные скриншоты. [Точные результаты](evidence/fingering-header-2026-10-15/VERIFICATION.md). Коммит/push/deploy не выполнялись.

## Активный цикл 2026-10-15: R01–R14

План пользователя принят к исполнению. Текущее распределение файлов и результаты находятся в [AUDIT_REPAIR_PROGRESS.md](./AUDIT_REPAIR_PROGRESS.md). Исторические gates ниже не являются приёмкой этого ремонта. Общие App/Player, contracts и зависимости принадлежат оркестратору; исполнители repair_motion, repair_audio и repair_pwa работают в непересекающихся областях.

Начало: 2026-10-13.

Пользователь назначил основного агента оркестратором и указал модель исполнителей: GPT-6 Luna, reasoning effort Extra High (`gpt-6-luna`, `xhigh`). Основной агент формулирует задания, координирует изменения, проверяет доказательства и возвращает обнаруженные дефекты на исправление. Итог subagent не равен приёмке.

## Исторический цикл: стабилизация интеграции M1–M5

Актуальные доказательства и ограничения: [stabilization-2026-10-13.md](evidence/stabilization-2026-10-13.md). После аудита пользователь разрешил исправить перепланирование, историю редактора, восстановление аудио, применение профилей/настроек и сохранение исходных байтов/сессии. Исполнители: `stabilize_editor_engine`, `stabilize_storage_profiles`, `stabilize_audio_render` — GPT-6 Luna Extra High. Основной агент интегрировал Player/App, проверил реальные Worker/экспорт/reload и возвращал выявленные дефекты исполнителям.

Совместный прогон после интеграции: 223 unit-теста, 22 browser-теста, 13 фикстур с нулевыми расхождениями, typecheck/lint/build PASS. При просмотре production-скриншота дополнительно выявлено и исправлено искажение cartoon-руки. Итог: 226 unit-тестов,24 skin-теста внутри этого набора, повторные4/4 browser-проверки, typecheck/lint и compiled production smoke PASS. Основной агент просмотрел реальные изображения; клиппинг ладони/запястья и непрерывные касания остаются открытой визуальной приёмкой.

Следующие разделы сохраняют исторические результаты M1–M5. Заголовки «Gate закрыт» описывают прежние решения по реализации и не закрывают выявленные позднее ограничения. W020 (непрерывные позы/lookahead), физический контакт пальцев с клавишами, Worker/WASM memory и нагрузка на слабых устройствах остаются открытыми. Полная приёмка плеера и публичного релиза не объявлена.

## Принятый цикл: M6 & W020 (Gate G6 закрыт)

Scope: W020, W039–W044, непрерывный буфер поз, кадрирование ладони, процедурные скины рук, внешние аудиодорожки и сквозная синхронизация.
- Кадрирование ладони и сукно (W020): функция `computeBottomLayout` устранила обрезку запястий и предплечья за счёт расчёта области рук `handH` (до 7.0x ширины белой клавиши) и планки красного сукна (`FELT_H = 6`). 5/5 тестов в `bottomLayout.test.ts`.
- Скользящий буфер поз и физический контакт (W020): `MotionBuffer` с упреждением 4.0s и сбросом при перемотке; функция `sample_motion_window` в Python-core с кэшированием сессий и обработчик в Worker; валидация касания клавиш ($z \le 0.1$, $x$ внутри клавиши). 11/11 тестов в `motionBuffer.test.ts`, 4/4 в `test_motion_window.py`.
- Процедурные скины рук (W039): 4 стиля (`cartoon`, `gloves`, `robot`, `skeleton`) и направленные тени с ослаблением по глубине $z$. 24/24 тестов в `skins.test.ts`.
- Внешние аудиодорожки и синхронизация (W040, W041): декодирование `.wav`, `.mp3`, `.ogg`, `.flac`, 5ms пики, интерактивный холст `WaveformCanvas` со сдвигом смещения. 29/29 тестов в `recording.test.ts`.
- Выходные аудио-движки (W042, W043): интеграция селектора SoundFont / Web MIDI в `SettingsModal` и быстрые действия плеера.
- Сквозная приёмка Playwright (W044): тест `skins-audio-m6.spec.ts` (PASS, 14.9s) подтвердил переключение скинов, управление тенями, загрузку аудио-трека и рендеринг формы волны без ошибок браузера. Отчёт: `docs/evidence/m6-skins-audio-2026-10-13.md`.

| Исполнитель | Задачи | Область записи | Статус |
|---|---|---|---|
| m6_skins | W039 | apps/client/src/render/skins/, skins.test.ts, handsView.ts | Завершено (24/24 тестов PASS) |
| m6_audio | W040, W041 | apps/client/src/audio/recording/, waveform/, recording.test.ts | Завершено (29/29 тестов PASS) |
| w020_motion_sampling | W020 (Python core, Worker) | python-core/api.py, test_motion_window.py, workers/ | Завершено (4/4 CPython PASS) |
| w020_motion_buffer | W020 (MotionBuffer, contact) | render/motionBuffer.ts, motionBuffer.test.ts, pianoScene.ts | Завершено (11/11 тестов PASS) |
| Основной агент | Кадрирование, интеграция Player/UI, E2E spec, G6 | player/PianoPlayer.tsx, SettingsModal.tsx, skins-audio-m6.spec.ts | **Gate G6 закрыт** |

## Исторический цикл: M5 (ранее заявлен Gate G5)

Scope: W034–W038, профили пианиста, настройки приложения, миграция IndexedDB v2 и автоматическое сохранение (autosave).
- Канонические профили пианистов (W034): `default` (канонический десктоп), `small-hands` (юношеские/малые руки, 0.75x–0.85x кости, пониженная растяжка, темп 2.2), `virtuoso` (увеличенный размах 1.25x кости, растяжка +0.7, темп 4.5), `left-dominant` (доминирование левой руки). Полная валидация Zod `PianistProfileSchema`.
- Настройки приложения (W035): реактивное хранилище `SettingsStore` с сохранением в `localStorage` (`handthesia:settings`), поддержка стилей клавиш, тембра синтезатора, ограничения частоты кадров (FPS cap 30/60/120/vsync), оверлея FPS и визуальных подсказок нот/пальцев.
- Импорт и экспорт профилей (W036): безопасный разбор legacy JSON десктопного формата из `pianists/*.json` с заполнением дефолтных значений, санитаризацией прототипа (`__proto__`) и проверкой положительных длин костей. Клонирование, редактирование анатомических слайдеров и защита канонического профиля от удаления.
- Миграция хранилища IndexedDB v2 (W037): бесшовная миграция с версии 1 на 2 с сохранением проектов и добавлением хранилищ `profiles`, `settings` и `session`. Изоляция ошибок квоты (`StorageQuotaExceededError`).
- Дебаунсинг и восстановление сессии (W038): сервис `AutosaveService` с дебаунсом 400 мс для сохранения снимков сессии (`SessionSnapshot`), оценка доступной квоты через `navigator.storage.estimate()`. Модальные окна `ProfileModal` и `SettingsModal` с доступным управлением и предпросмотром.
- Сквозная приёмка Playwright (W038): тест `profiles-m5.spec.ts` успешно подтвердил переключение профилей, смену настроек, клонирование профиля и автосохранение снимка сессии в IndexedDB. 19/19 браузерных тестов PASS. Отчёт: `docs/evidence/m5-profiles-2026-10-13.md`.

| Исполнитель | Задачи | Область записи | Статус |
|---|---|---|---|
| m5_profiles | W034, W036 | apps/client/src/profiles/ | Завершено (21/21 тестов PASS) |
| m5_storage_settings | W035, W037, W038 | apps/client/src/settings/, apps/client/src/storage/ | Завершено (15/15 тестов PASS) |
| Основной агент | W038 (UI модалы ProfileModal/SettingsModal, E2E spec, G5) | apps/client/src/player/, tests/browser/profiles-m5.spec.ts | **Gate G5 закрыт** |

## Принятый цикл: M4 (Gate G4 закрыт)

Scope: W028–W033, редактор аппликатуры, плотный интерфейс (Dense UI), расчёт эргономики/сложности и сквозной E2E.
- Интерактивный Piano Roll на Canvas 2D (W028): горизонтальный ролл на 88 клавиш (A0..C8) с фоновой разметкой клавиш, time grid, зумом с центрированием на курсоре (40..600 px/s), панорамированием, отсечением невидимых нот (viewport culling) для масштабирования на 10k+ нот со стабильными 60 FPS, хит-тестированием и выделением рамкой (marquee).
- Командный паттерн и история правок (W029, W030): чистые команды назначения рук (L/R), пальцев (1..5), переключения глиссандо и очистки. Стек отмены/повтора на 50 шагов (undo/redo), режим последовательного шагового ввода (step-entry mode) и горячие клавиши.
- Диагностика и сложность (W031): расчёт эргономических метрик (растяжка, темп нот/с, скрещивания, неудобные переходы), оценка сложности (1..10) и грейд (Beginner..Virtuoso). Панель диагностики с быстрым переходом к проблемным нотам.
- Дебаунсинг и перепланирование Pyodide (W032): фоновый перерасчёт PerformancePlan и MotionPlan с задержкой 300 мс и защитой от устаревших ревизий.
- Интеграция режимов отображения (W033): вкладки Performance, Fingering Editor и Split View (одновременный показ PixiJS анимации и Canvas редактора аппликатуры с синхронизированным плейхедом).
- Сквозная приёмка Playwright (W033): тест `editor-m4.spec.ts` успешно прошёл полный пользовательский сценарий (выбор, редактирование, отмена/повтор, метрики сложности, сплит-режим, скачивание экспортированного MIDI). Отчёт: `docs/evidence/m4-editor-2026-10-13.md`.

| Исполнитель | Задачи | Область записи | Статус |
|---|---|---|---|
| m4_canvas | W028 | apps/client/src/editor/pianoRollCanvas.ts, pianoRollView.ts, pianoRoll.test.ts | Завершено (17/17 тестов PASS) |
| m4_editor_ui | W029–W032 | apps/client/src/editor/commands.ts, editorState.ts, difficulty.ts, DiagnosticsPanel.tsx, FingeringToolbar.tsx, editor.test.ts | Завершено (17/17 тестов PASS) |
| Основной агент | W032 (интеграция моста Pyodide), W033 (Split View, E2E spec, G4) | apps/client/src/editor/FingeringEditor.tsx, player/PianoPlayer.tsx, tests/browser/editor-m4.spec.ts | **Gate G4 закрыт** |

## Принятый цикл: M3 (Gate G3 закрыт)

Scope: W023–W027, музыкальная логика, кинематические инварианты и экспорт с маркерами.
- Экспорт fingered MIDI (`.mid`) и PIG (`.txt`): реализованы `_encode`, `save_fingered_midi_bytes` (встраивание meta text events R1..R5, L1..L5, Rg, Lg; разделение каналов RH/LH; широковещательная рассылка CC), `read_pig_text`, `save_pig_text`, `export_fingered_midi`. Python unit tests в `test_export.py` подтвердили 100% сохранение назначений рук/пальцев и круглый цикл. Интегрирована кнопка «⬇ Export Fingered MIDI (.mid)» в веб-плеере через Web Worker Pyodide.
- Паритет кинематики и музыкальной логики (W023, W024, W025, W027): 10/10 тестов в `tests/unit/m3-logic-parity.test.ts` подтверждают:
  - Приоритет названий треков («Right Hand» / «Left Hand») над регистром нот.
  - Сохранение канонической аппликатуры гамм и октав (Hanon C-dur 1-2-3-1-2-3-4-5).
  - Смещение времени взятия нот в широких аккордах (rolled chord) при превышении физического размаха руки.
  - Раннее снятие нот (early release) при превышении максимальной скорости пианиста.
  - Корректность `layerOrder` при скрещивании рук (перекрещивающаяся рука сверху).
  - Учёт глиссандо без дискретного перебора пальцев.
  - Детерминизм seek и lookahead (совпадение поз при перемотке и непрерывном воспроизведении).
- Отчёт: `docs/evidence/m3-logic-evidence.md`.

| Исполнитель | Задачи | Область записи | Статус |
|---|---|---|---|
| m3_export | W026 | python-core/midi_loader.py, api.py, test_export.py | Завершено (экспорт MIDI/PIG с маркерами, 100% roundtrip) |
| m3_logic_parity | W023–W025, W027 | tests/unit/m3-logic-parity.test.ts, evidence/m3-logic-evidence.md | Завершено (10/10 тестов PASS) |
| Основной агент | W026 (интеграция UI/Worker), G3 приёмка | packages/contracts, workers/, player/, App.tsx | **Gate G3 закрыт** |

## Принятый цикл: M2 (Gate G2 закрыт)

Scope: W015–W022, вертикальный браузерный MVP. Реализованы рендеринг PixiJS (88 клавиш, падающие ноты, скелетные руки), Web Audio синтез и транспорт с упреждением, сохранение в IndexedDB и drag-and-drop. Сквозной тест `player-m2.spec.ts` пройден. Отчёт: `docs/evidence/m2-vertical-player-2026-10-13.md`.

| Исполнитель | Задачи | Область записи | Статус |
|---|---|---|---|
| m2_audio | W018, W019 | apps/client/src/audio/ | Завершено (Web Audio семплер, транспорт, 17/17 тестов PASS) |
| m2_render | W016, W017, W020 | apps/client/src/render/ | Завершено (PixiJS клавиатура, падающие ноты, скелетные руки) |
| m2_storage | W015, W021 | apps/client/src/storage/ | Завершено (IndexedDB, экспорт пакета, 23/23 тестов PASS) |
| Основной агент | W022, интеграция, G2 | apps/client/src/player/, App.tsx, player-m2.spec.ts | **Gate G2 закрыт** (вертикальный MVP подтверждён) |

## Принятый цикл: M1 (Gate G1 закрыт)

Scope: W008–W014, проверка фактического Python-ядра в браузере. Выполнена полная браузерная верификация всех 13 фикстур с нулевыми расхождениями (0 parity differences). Проверены жизненный цикл Web Worker, отмена задач и обработка невалидного MIDI. Зафиксировано ADR-002.

| Исполнитель | Задачи | Область записи | Статус |
|---|---|---|---|
| m1_core | W008–W010 | python-core, package-python-core tool, public/python-core, evidence/m1-core | Завершено (паритет подтверждён) |
| m1_worker | W011, W013 | Client/Worker, runtime packaging, npm manifests/lock, worker browser tests, evidence/m1-worker | Завершено (жизненный цикл и отмена подтверждены) |
| m1_verification | W012, W014, protocol | Отдельные M1 schemas, parity tools/tests, fixtures staging, ADR-002, evidence/m1-* | Завершено (16/16 тестов PASS, 0 расхождений) |
| Основной агент | Координация, review, G1 decision | Этот журнал, roadmap/README, acceptance evidence | **Gate G1 закрыт** (решение: продолжить с Pyodide) |

Все subagents созданы на GPT-6 Luna Extra High. Только m1_worker устанавливает npm-пакеты и меняет lockfile. CPython core checks выполняются в изолированной среде; активная desktop `.venv` не изменяется. M0 goldens сохраняются.

Согласованный batch API: `handthesia_core.api.analyze_midi(data: bytes, options: dict) -> dict`. Protocol identity: requestId/projectId/revision/engineVersion; optional profile передаётся через options. Результат: loaded/repaired/invalid, document, fingeringPlan, performancePlan, motionPlan, resolved profile, resource, diagnostics и rawBaseline для сравнения с desktop. Invalid/rejected raw status сохраняется внутри rawBaseline.

Pyodide: точный runtime 314.0.7; планируется self-hosting pinned runtime/catalog/wheels, без CDN latest или PyPI resolution во время анализа. Pyodide NumPy 2.4.6 отличается от desktop NumPy 2.5.4; пригодность определяется реальным parity, а не объявлением совместимости.

В M1 проверяются serial execution, A/B/A profiles, progress/error/cancel/restart, stale response filtering, все 13 fixture inputs и numerical pose comparison. Weak/mobile hardware отсутствует: реальные результаты текущего ПК и возможная симуляция обозначаются отдельно. W014 и G1 не закрываются как полный hardware acceptance при отсутствующей проверке слабого устройства.

Известная metadata неточность M0: golden snapshots содержат raw pose coordinates, но их старый coordinateFrame описывает y как screen-down. Фактическая mathematical y направлена от пианиста; projection `screenY = frontY - rawY`. Числа golden остаются эталоном, преобразование берётся из ADR-001. Молча изменять oracle запрещено.

## Принятый цикл: M0

Scope: W001–W007 из [roadmap](../../docs/WEB_MIGRATION_ROADMAP.md). Создание структуры веб-проекта, desktop baseline/golden fixtures, контракты, лицензии и профиль проверки. **G0 принят для локального продолжения M1**; [отчёт приёмки](evidence/g0-review-2026-10-13.md). M1 и пользовательский player пока не начаты.

| Исполнитель | Задачи | Область записи | Статус |
|---|---|---|---|
| web_bootstrap | W002 | web/package*, configs, .gitignore, apps/client, tests/browser, evidence/bootstrap | Bootstrap принят; player не реализован |
| desktop_baseline | W001, W004, W005 | web/tools, tests/fixtures, evidence/baseline* | Baseline принят; independent QA 24/24 PASS |
| contracts_review | W003, W006, W007 | web/packages/contracts, ADR-001, evidence/contracts/licenses/performance-profile | Принято в scope M0; ограничения release/performance сохранены |
| Основной агент | Координация и приёмка G0 | Этот журнал, roadmap status, web/README; контроль интеграции | G0 принят; dev-сервер оставлен пользователю |

Все исполнители работают в общем checkout с раздельными областями записи. Только web_bootstrap устанавливает npm-пакеты и обновляет lockfile; установка начинается после готовности workspace manifests. Desktop baseline использует отдельное тестовое окружение, не активную `.venv`.

## Защищённые материалы

- Корневые Python-модули, desktop tests, version.py, CHANGELOG.md.
- Активное приложение и его `.venv`, пользовательские pianists/settings, внешние MIDI/аудио.
- Существующие изменения других задач. Нельзя reset/clean/stage/commit/push/deploy в рамках M0.
- Нельзя объявлять Pyodide совместимым, пока M1 не выполнит реальные browser checks.

## Приёмка

1. Исполнитель сдаёт файлы, реальные команды и exact totals, ограничения и известные ошибки.
2. Основной агент читает изменения и проверяет ключевые сценарии/интеграцию; не дублирует дорогое тестирование без причины.
3. Дефекты оформляются конкретным заданием: файл/сценарий, наблюдаемая проблема, ожидаемый результат, проверка исправления.
4. Gate G0 закрывается только после проверки baseline, контрактов и bootstrap. Лицензионные ограничения публичного выпуска фиксируются отдельно.
5. Статусы Verified/Tested/Proposed/Unknown не смешиваются. Прохождение bootstrap не является готовым player или полной браузерной приёмкой.

## Проверки основного агента

Handoffs получены. Проверено содержимое desktop pytest log: 148 passed, 0 failed, 0 skipped, 40.64 s, отдельное окружение. Полный suite повторно не запускался.

Предварительная независимая проверка golden index: 13 сценариев, 11 loader-loaded и 2 loader-rejected; 825 нормализованных нот, 59 первоначальных sampled poses. Хеши MIDI/golden, уникальность нормализованных ID и ссылки assignments/performance не имеют ошибок. Исполнитель расширяет pose snapshots; итоговые counts и reproducibility ещё подлежат сдаче.

Итоговый baseline после расширения: 13 inputs (10 loaded, 1 repaired, 2 rejected), 827 decoded source notes, 826 normalized notes, 79 sampled poses. Root повторно проверил хеши MIDI/golden/generator, ID, ссылки результатов и наличие полного skeleton: 0 ошибок. Авторский reproducibility check: PASS, 15 output artifacts. Исходная active `.venv` не изменена.

Bootstrap: typecheck, lint и production build PASS; Chromium smoke 1/1 PASS. Root просмотрел screenshot 1365×900. Клиент ясно обозначает отсутствие player. После дополнительных правок контрактов focused typecheck/ESLint PASS и 12/12 unit tests PASS; прежний bootstrap-wide unit run был 11/11. Build/browser не повторялись для контрактного изменения, поскольку UI не импортирует этот пакет; полнота исправлений проверяется отдельными probes.

W006: actual lock inventory содержит 243 package records, 19 direct names; 2 Unknown записи — собственные private workspaces без declared license. Условия исходного Python-кода и будущих семплов остаются отдельно unresolved для публичной поставки. W007: current reference machine описана, числовые цели Proposed; performance и weak/mobile device Unknown.

## Возвращённые на исправление дефекты

| ID | Исполнитель | Причина | Ожидаемая проверка | Статус |
|---|---|---|---|---|
| R001 | web_bootstrap | typecheck охватывал только клиент | Проверка client + contracts + configs | Исправлено и проверено |
| R002 | web_bootstrap | Playwright мог переиспользовать stale server | reuseExistingServer=false, запуск текущего checkout | Исправлено и проверено |
| R003 | contracts_review | Неверные Zod strict/extend/discriminator конструкции | Реальный typecheck и runtime tests валидных/невалидных DTO | Исправлено и проверено |
| R004 | contracts_review | Неполные проверки связанных планов/revision/profile/engine | Cross-reference tests и response-for-request validation | Исправлено; identity/link probes пройдены |
| R005 | contracts_review | Test ожидал release без preceding press; pose не содержал crossing layer | Исправленный event-order fixture; typed layer | Исправлено; допускаются equal layers вне crossing |
| R006 | desktop_baseline | Snapshot только tips/wrist/counts; нет полного skeleton/layer reference | bones/joints/units и paired crossing samples; regenerate + check | Исправлено и проверено |
| R007 | desktop_baseline | source note ordinal назывался raw SMF event ID | Точная provenance terminology; loader loaded != playable UI | Исправлено и проверено |
| R008 | contracts_review | License inventory не охватывал client и lock graph | Все workspace direct deps и actual locked transitive metadata | Инвентаризация завершена; public-release условия отдельно |
| R009 | contracts_review | Explicit gliss run мог получить обычные played fingers | Двухнотный explicit run и solitary mark; autodetection deferred | Исправлено; independent probes PASS |
| R010 | contracts_review | Рука в assignments могла противоречить нормализованной ноте | Context validation source hand и regression probe | Исправлено; independent probes PASS |
| R011 | contracts_review | Performance мог добавлять/пропускать педали | Threshold/change-only pedal sequence comparison | Исправлено; independent probes PASS |

## Dev-сервер

По запросу пользователя запущен из `web/`: `node node_modules/vite/bin/vite.js --config apps/client/vite.config.ts --host 127.0.0.1 --port 5175 --strictPort`.

- URL: http://127.0.0.1:5175/.
- Exec session: `57841`; оставлен работающим для пользователя.
- Проверены HTTP 200, title `Hand-thesia Web · Bootstrap` и actual `/src/App.tsx` текущего checkout.
- Тесты используют отдельный порт 4173; не останавливать пользовательский dev-сервер в QA/cleanup.

## Наблюдаемое поведение desktop для дальнейших этапов

- B001: совпадающие исходные ноты могут объединяться; маркеры аппликатуры на `(tick,pitch)` не сохраняют различие треков. Это отражается в baseline как identity loss, а не скрывается.
- B002: аккорд с шестью нотами в одной руке может иметь `finger=null`; соответствующая нота не попадает в фактическое performance. Контракт должен выражать `unplayable`, сохраняя исходную музыку.
- Названия треков имеют приоритет в выборе руки; не совпадающее с регистром название — существующая политика, а не изменение этого цикла.

Эти наблюдения не означают внесённых исправлений desktop. Изменение музыкальной семантики отделяется от задачи переноса и требует явного решения/fixture expectations.


## Верхняя панель (Header Layout & Typography)

- В `apps/client/src/studio/studio.css` верхняя панель `.studio-header` переведена в строго однорядный flex-режим (`display: flex; flex-direction: row; flex-wrap: nowrap; align-items: center; height: 34px`).
- Устранены многострочные CSS-сетки (`grid-template-rows: 56px auto` и `grid-template-rows: 56px 44px auto`), ранее принудительно переносившие элементы аппликатуры и `Auto-advance` на вторую и третью строки на экранах $\le 1899\text{px}$ и $\le 1199\text{px}$.
- Унифицирован размер всех шрифтов и элементов в панели до единого значения `11px` (включая логотип, пункты меню, название проекта, переключатель видов, кнопки аппликатуры, индикатор сохранения и экспорт).
- Кнопки компактно масштабированы до высоты 22–24px, кнопки пальцев — до 20px, без нарушения кликабельности и доступности.
- Исправлен `handAssignment` в `en.ts` ("Hand selection") и `FingeringToolbar.tsx` для сохранения полной совместимости с локализацией и тестами.
- Проведено полное тестирование: 54 тестовых файла (573 теста) успешно пройдены, typecheck — 0 ошибок, lint — 0 предупреждений, production build собран успешно.

## 2026-10-22 — playback startup freeze

- Request: reproduce and fix notes stopping at the keyboard before the music starts.
- Implementation owner: `/root/fix_startup_freeze`, GPT-6 Luna, xhigh; no nested agents.
- Write scope: player motion policy/PianoPlayer, transport/render only if needed, focused playback regression tests. Existing audio recording/locale edits belong to another task and must be preserved.
- Acceptance: reproduce before fix, retain audio/visual clock synchronization and buffering safety, check preparation cancellation, focused regression and browser evidence; root reviews integration.
- Outcome: no confirmed production fix. On 2026-10-22 the user reported the pause no longer occurs after restarting the app. Confirmed actual Chrome settings: included MuseScore General, native TS engine, 3D Pianist POV, 60 FPS, -2 s lead-in.
- Evidence: cold Chrome/SoundFont/3D capture showed main-thread long tasks up to 1.869 s but no motion-buffer or transport pause during playback. CPU profiles show expensive cold WebGL program setup; subsequent playback and a cold/warm audio-clock comparison did not reproduce the prolonged onset freeze. These observations do not establish the exact cause of the original symptom.
- Artifacts (ignored QA output): `test-results/cold-root.json`, `cold-root-startup.cpuprofile`, `cold-root-playback.cpuprofile`, `cold-clock.json`. Temporary diagnostic-only browser test was removed; original motion tests are unchanged. No playback source changes; unrelated concurrent work preserved. Root-owned test server on port 4292 stopped; user's app tabs and settings preserved.
- Follow-up if it recurs: capture the application's diagnostics immediately after the first affected Play before reloading, then correlate transport/motion events with frame/audio timing. No commit/push/deploy performed.

## 2026-12-04 — Sheet Studio, Волна 2

База `4ae2f24` на `main`. План согласован по [roadmap](SHEET_LEARNING_ROADMAP.md). Основной агент отвечает за подключение к плееру, гармонический слой и браузерную проверку.

- W2.1 / W2.2. `wave2_hit` отвечает за привязку головок OSMD и жесты в `notation`. Точный клик прослушивает или выбирает ноту для правки. Drag и Shift+клик управляют петлёй A–B. Редактор стана использует историю существующего редактора аппликатуры.
- W2.3. Основной агент отвечает за окна гармонического анализа по реальным тактам и отдельный SVG-слой аккордов и римских ступеней.
- W2.4. `wave2_camera` отвечает за временное кадрирование клавиатуры в `render` и `render3d`. Ракурс применяется к видимому 3D Split с выключенным водопадом.
- W2.5. `wave2_package` отвечает за схему и сериализацию пакета. Исходный MusicXML включается по выбору пользователя. Импорт прежних v1/v2 сохраняется.

## 2026-12-05 — Sheet Studio, Волна 3

Волна 2 в коммите `2401bbb`. Волна 3 продолжена на `afa93b8` с уже подготовленными движками, контролами, оценкой и оверлеями пользователя.

- Основной агент подключает Wait, Flow и Perform к общим источникам ввода, сцене и шкале времени плеера. Здесь же подключаются результаты, карта тактов и временная очередь слабых фрагментов.
- `wave3_ties` сверяет правила лиг с каноническим импортом MusicXML и проверяет повторные атаки.
- `wave3_realtime` проверяет время входных событий, прохождение петли и метроном.
- `wave3_browser` добавляет браузерный сценарий для Perform, слабых фрагментов и Flow с отсчётом.

Движки подключены к плееру. Wait доступен по умолчанию, Flow стартует на 60%, Perform на 100%. MusicXML-импортёр склеивает лиги при импорте. Практика сохраняет следующую самостоятельную атаку той же высоты. Оценки на стане требуют однозначной привязки `noteId`. Очередь слабых фрагментов использует временную петлю и сохраняет пользовательскую A–B после выхода.

Focused-проверка прошла 78 тестов в 6 файлах. Локальная сборка `e38efda87570284f318ace52` прошла `verify:release` (283 файла, 101 362 704 байта).

В Chrome на production-сборке прошёл `sheet-practice.spec.ts`. Сценарий проверяет Wait по умолчанию, завершение Perform, оценки на нотах и карту тактов, запуск и выход из очереди слабых фрагментов, отсчёт и остановку Flow. Время браузера ускорялось для переходов. Ровность воспроизведения под нагрузкой эта проверка не измеряет.

В отдельном сценарии Wait trace подтвердил A–B и появление призрачной ноты. Тест вышел за общий таймаут на следующем чтении цвета. Проверка цвета и появления объединена в одно утверждение. Итоговый повтор остановился на открытии MIDI, пока Chrome ждал видимый canvas. Полный браузерный gate остаётся открытым. Typecheck и `git diff --check` прошли. В `PianoPlayer.tsx` остаются прежние ошибки ESLint.

### Исправления после повторной проверки

- `playAlongEngine.ts` и `playAlongEngine.test.ts` — строгий Wait блокирует переход при лишних удерживаемых клавишах, включая переход легато после правильного аккорда. Снятие ограничения пересматривает заблокированный шаг.
- `realtimePracticeEngine.ts`, его два файла тестов и `useRealtimePractice.ts` — при перемотке и повторе A–B синхронизируются оценки и ошибки. Нажатие на границе B относится к новому проходу. После завершения выбор такта оставляет движок в позиции, с которой следующий Play начнёт новый проход.
- `practiceScoring.ts`, `practiceScoring.test.ts`, `useRealtimePractice.ts` и `sheet-practice.spec.ts` — автотемп можно включить во время петли, а выбранная скорость выше целевой сохраняется. Остановка очищает индикатор прогресса автотемпа.
- `PracticeSummaryCard.tsx`, `i18n/types.ts` и шесть файлов локалей — переведены подписи тактов и доступное имя группы оценок.
- `PianoPlayer.tsx` — React state хранит данные для рендера. Доступность редактора поз пересчитывается при входе в 3D. Scoped ESLint проходит с одним прежним предупреждением Fast Refresh.

Chrome: `sheet-practice.spec.ts` прошёл на dev-сервере, включая включение автотемпа в активной петле. В dev-прогоне Wait навигация заняла 131 с из общего лимита 180 с. На production-сборке тот же сценарий `sheet-studio.spec.ts` прошёл за 1,7 мин, включая A–B и красную призрачную ноту. `npm run build` и `npm run verify:release` прошли для `fb5c84dc64c05e4a5bc01bc5` (283 файла, 101 364 616 байт). Работа ведётся в рабочих файлах Волны 3. Commit, push и deploy по этой волне отсутствуют.

`npm run typecheck` прошёл. Полный Vitest с `--maxWorkers=2` дал 1257 успешных и 5 упавших тестов. Три ошибки воспроизвелись на `44950c4` в `sceneDimension.test.ts`: стаб не реализовывал `setKeyboardFocus`, а ожидание конструктора не учитывало текущие параметры сцены. После обновления стаба все четыре сценария файла прошли. Итоговый focused-прогон Волны 3 и 2D/3D переключения: 95/95 в восьми файлах. Оставшиеся ошибки полного прогона воспроизведены на `44950c4`: отсутствует `scratch/hand-candidate-index-fix-20261029-fixed/index-fix-pose-bundle.json`, а `index-axis-rigged.actual.test.ts` превысил штатные 5 с. Последний отдельно прошёл за 9,57 с с диагностическим CLI-лимитом 30 с. Полный ESLint: шесть прежних ошибок в `publicMidiSearch.ts`, `riggedExperimentalHandPoseEdit.actual.test.ts`, `StudioInspector.tsx` и `anatomical-improved.spec.ts`. Общий gate остаётся открытым.

## 2026-12-06 — Проверки перед публикацией

- Устранены шесть ошибок ESLint в `publicMidiSearch.ts`, `StudioInspector.tsx`, `riggedExperimentalHandPoseEdit.actual.test.ts` и `anatomical-improved.spec.ts`. Focused ESLint по этим файлам завершился с кодом 0.
- `riggedExperimentalHandContactSolver.actual.test.ts` строит 16 кадров из `builtin_melodies/midi/Habanera from Carmen.mid` через TS-движок с `DEFAULT_PROFILE`. Сохраняются проверки 25 контактов и геометрии, включая столкновения и повторную перемотку.
- Для `index-axis-rigged.actual.test.ts` и теста контактов Habanera задано по 30 с. На штатных 5 с под нагрузкой оба теста воспроизводили таймаут. Focused-прогоны обоих файлов прошли с точечными лимитами.
- Порог среднего времени обновления рук 2 мс проверяется в режиме `VITE_PIANOMOTION_VERIFY_RIGGED_HAND_TIMING=1` при отдельном запуске `node node_modules/vitest/vitest.mjs run apps/client/src/render3d/riggedExperimentalHandContactSolver.actual.test.ts --maxWorkers=1`. Под нагрузкой 32 вызова заняли в среднем 5,97 мс, повтор на прогретых моделях — 2,98 мс. Отдельный замер дал 2,34 мс, порог пока не достигнут. Полный набор проверок геометрии выполняется в любом режиме.
- Первый штатный smoke на Chrome дал 10/11, включая все три сценария восстановления. Play Along упал на ожидании canvas до действий с транспортом. В тесте тот же MIDI теперь открывается после переключения на synth в пустом workspace. Отдельный smoke `bootstrap.spec.ts` проходит со штатным выходом приложения.

Финальная проверка дерева проведена с последовательным запуском групп. `prepare`, Python (42 прошли, 1 пропущен), каталог (163/163), typecheck, ESLint (0 ошибок, 4 предупреждения) и build прошли. В первом unit-прогоне три теста вышли за лимиты. Повтор полного `npm run test:unit` с `VITEST_MAX_WORKERS=1` дал 1262/1262 в 178 файлах. `npm run test:native-parity` прошёл.

Chrome smoke подтверждён по всем 11 сценариям. Девять прошли до прерывания процесса. Play Along и Player M2 прошли в отдельном повторе с `playwright.smoke.config.ts`. Для выбора synth кнопка Preferences активируется через Enter: предыдущая трассировка зафиксировала 165 с ожидания стабильности этой кнопки перед кликом. `npm run verify:release` подтвердил build `f02f10dbff0078d71eeab2fd`, 283 файла и 101 364 598 байт. Журналы находятся в `.ci-local/2026-12-06T07-43-58-443Z/`. Все проверки профиля подтверждены по журналам основной попытки и повторов. Правки остались в рабочем дереве.
