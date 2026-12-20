# Реестр задач миграции OpenCode 2.6.4 taskfix (Rune/V2)

Дата: 20.12.2026. Приложение к [утверждаемому сокращённому плану r4](Rune-V2-Migration-Plan-r4.md). Статус: подготовка к согласованию; реализации нет. Общая оценка r4 составляет 115–206 активных агент-часов, включая 62–108 часов написания кода/настроек. Этот реестр детализирует тот же объём. Ссылки на обе сравниваемые реализации и исходные строки по каждому TASK приведены в §2 r4. Точный upstream — [v2.6.4, a448ad5c1c124f63b3395a2099a9f19269282247](https://github.com/anomalyco/opencode/tree/a448ad5c1c124f63b3395a2099a9f19269282247).

## 1. Границы и организация

Целевой результат — проверенный Windows x64 Setup OpenCode 2.6.4 taskfix с необходимыми отсутствующими функциями 1.19.6 и штатным интерфейсом/сервером Rune/V2. Существующую рабочую установку, профиль, серверы, модели и данные не трогать. Установщик на рабочем профиле не запускать. Все испытания на изолированной локальной копии с mock provider, fake Telegram и вновь созданными сессиями.

TASK18/19 (кастомные цитаты), TASK24/25 (кастомные уведомления/трей), миграция старой истории/профиля, перенос проектных плагинов исключены. Обычная работа нативных Rune цитат, трея, уведомлений, файлового просмотрщика, diff и терминала проверяется в общем smoke. Глобальный Telegram и условная проверка глобального TUI clipboard — единственные переносимые плагины. При обнаружении несовместимого обязательного защитного проектного плагина в существующем проекте действуют границы допуска r4: безопасный отказ с диагностикой до запуска агента, без порта проектного кода. Разрешение на реализацию, базовые проверки и отдельное итоговое испытание получают в соответствии с §3.1 действующих правил.

Обозначения источников: **C** = packages/core/src, **D** = packages/desktop, **P** = packages/plugin/src, **S** = packages/schema/src (V2); **O** = packages/opencode/src, **A** = packages/app/src, **E** = packages/desktop/src (V1 в локальном opencode-1.19.6). Точки реализации указаны по прочитанному коду, будущие новые API/поля уточняются только после трассировки фактических вызывающих сторон. Не создавать дополнительные сущности и копии функций без доказанного пробела.

### Потоки работ

| Поток | Зона ответственности | Предлагаемый исполнитель |
|---|---|---|
| ENV / интеграция | Фиксированный исходник, toolchain, изоляция, общий API contract, merge результатов без конфликтов, сборка | Основной Codex |
| CORE | Настройки, компакция, язык/промпты, лимиты, синхронные/фоновые субагенты | Codex-реализатор; локальному ИИ возможны ограниченные подзадачи |
| UI | Нативные элементы Rune, отображение, picker, клавиатура и settings | Codex-реализатор; локальному ИИ возможны независимые компоненты |
| GLOBAL / SYSTEM | Telegram, TUI clipboard, shutdown, Windows Setup | Codex-реализатор с опытом соответствующего слоя; локальному ИИ ограниченные патчи |
| REVIEW / QA | Независимое ревью и проверка критериев, полный прогон, выпуск | Независимый аналитик и основной Codex |

Это распределение зон, а не число одновременно активных работников. При четырёх слотах три исполнителя совмещают потоки, четвёртый аналитик проверяет завершённые блоки. Глобальный плагин в том же потоке может быть сделан перед SYSTEM, затем исполнитель помогает UI. При делегировании локальной модели её задания идут в последовательной очереди, остальные потоки Codex могут выполняться независимо. Один изменяемый модуль имеет одного владельца до сдачи результата; общий интерфейс согласуется до зависимых изменений.

## 2. Подготовка и контрольная сборка

### ENV-01. Зафиксировать базу и воспроизводимую сборку

**Зависимости:** утверждение r4 и настоящего реестра. **Работы:**

1. Подготовить согласованный отдельный каталог разработки, зафиксировать полный commit, Cargo.lock, bun.lock, Rust toolchain 1.99.1, Bun 1.4.4, Rune pin и build parameters. Проверить наличие нужного MSVC/SDK, кэшей и зависимостей без установки. Получить отдельное разрешение на необходимые операции с Git, загрузки и установки.
2. Найти upstream build/package/release pipeline и активные profiles PGO. Собрать чистую 2.6.4 в согласованной тестовой области; установить реальные длительности и ошибки сборки, не начинать массовый перенос до рабочего baseline.
3. Сохранить build manifest (commit/deps, команды, параметры, exit, hash), наличие встроенного CLI/server, версия запущенного клиента и API.

**Первичные исходники:** D/Cargo.toml, D/rust-toolchain.toml, root package.json/bun.lock, D/apps/desktop/scripts/release.ps1, installer sources.  
**Приёмка:** нативный клиент и предусмотренный сервер загружаются на тестовом профиле из ENV-02; одна новая mock-сессия завершается и корректно закрывается. Независимый аналитик сверяет provenance. Подсчёт часов кода и проверок объединён с ENV-02 (4–7 + 3–6 часов r4; загрузки/компиляция не измерены).

### ENV-02. Изолировать новый профиль, сервис и выбор плагинов

**Зависимости:** завершённый source-pin/toolchain этап ENV-01, CORE contract до фактического запуска. Полный smoke ENV-01 выполняется после готовности ENV-02. **Работы:**

1. Трассировать все директории desktop и V2 server — data/config/cache/state/SQLite/WAL, credentials references, service registration, browser profile; обеспечить отдельные тестовые пути, loopback и уникальный порт. Новый профиль создаёт свои defaults, старые значения не копируются.
2. Исключить входы автоимпорта старых Electron settings/tabs/SQLite/history и автоматический выбор чужой UI/CLI service. V2 stock debug isolated flag задаёт 0.0.0.0; тестовый bind должен быть loopback. Установить фактическое значение OPENCODE_DB и владелец сервиса.
3. Подготовить новые минимальные конфигурации для fake provider/Telegram; исключить автоподключение рабочих MCP, моделей, SSH/WSL, disabled delivery. Плагины V2 подключать явным подтверждённым списком; несовместимые старые entrypoints исключить до импорта. Проверить unsafe project guard detection/fail-closed, при этом проектные порты находятся вне объёма.
4. Зафиксировать исходное состояние protected paths и owner/ACL, проверить I/O boundary. Подготовить bounded cleanup только своих процессов и временных объектов.

**Исходники:** D/apps/desktop/src/workspace/system/dirs.rs:5–24,131–150, workspace/lifecycle/storage.rs:293–301, packages/cli/src/database-path.ts:4–12; D/apps/desktop/src/workspace/servers/sidecar/mod.rs:687–705,742–766, shell_env.rs:95–104; C/plugin/module.ts:48–75,98–110,253–270, C/plugin/source-directory.ts:7–32.  
**Приёмка:** старые profile/config/DB и процессы неизменны, нет импортированных данных, непричастный сервис не захвачен, тестовый запрос направлен только в mock. Проблема доступа/импорта/лишнего подключения — остановка и диагностика.

### ENV-03. Фиксация референсов и общей матрицы

Получить из taskfix сохранённые результаты feed (23 609 символов, 40 дельт), исходники и утверждённые эталоны UI для оставшихся 24 TASK. Использовать текущие критерии 1.19.6, сравнивать чистую 2.6.4 и будущий taskfix в одинаковых условиях; новые UI/серверные сценарии выполняются на mock fixture. Для каждого сценария фиксировать наблюдаемое исходное поведение, вход, expected, actual, время/ресурсы и ID процесса. Невоспроизведённая регрессия не требует априорного изменения. Результат — входные данные сравнительных тестов и матрица §7; не создавать отдельную реализацию только для теста без согласования.

## 3. Серверный поток CORE

### TASK-15. Настройка фоновых субагентов и серверный запрет

**Код:** 1–2 ч. **Зависимости:** ENV-01; требуется до UI TASK13 и совместно с TASK16/17.  
**Источники:** O/tool/task.ts:108–120; packages/core/src/v1/config/config.ts:173–179; O/config/config.ts:119; V2 C/tool/plugin/subagent.ts:36–65,204–218; C/session.ts:572–593; C/job.ts:201–204,676–701.

1. Добавить schema/config явно булевого experimental.background_subagents с разрешением effective значения по цепочке session → project → global → OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS → OPENCODE_EXPERIMENTAL. Отличать отсутствие значения от false.
2. Переиспользовать штатные session metadata/update, создать необходимый типизированный server capability и read/write путь для desktop. Shared/config контракты определяет CORE; UI использует один authoritative API.
3. Перед любым новым background subagent и переводом действующего sync job в фон проверить effective setting, parent/child relation и тип job. Применить к обычным субагентам, без изменения механизма shell/codemode shell jobs. Запущенное ранее разрешённое фоновое задание завершает работу штатно.
4. На update failure вернуть точную ошибку, сохранить прежнее effective state.

**Приёмка CORE-A:** две новые сессии, разные project/global значения, env fallback, explicit false/true, pending draft/смена, отказ сервера; disabled блокирует новый background/promotion ещё до side effect; shell независим. Подготовить фикстуры, используемые TASK16/17.

### TASK-16. Синхронный запуск — критический приоритет

**Код:** 5–8 ч. **Зависимости:** согласованный TASK15 policy API; совместный прототип TASK15/16/17 до mass UI work.  
**Источники:** O/tool/task.ts:110,279–329,368–398; C/tool/plugin/subagent.ts:36–65,204–218; C/session/subagent-job.ts:56–89; C/job.ts:159–169,206–217,610–639; C/tool/plugin/shell.ts:796–842; C/tool/plugin/codemode-agents.ts:205–215,445–475,538–550.

1. Сохранить штатную точку входа native subagent. В schema/description точно отразить режим: omitted/false background выполняет синхронно, true разрешён лишь при effective setting. Реализовать одинаковую policy для нового child и follow-up. 
2. Проследить от обычного tool call до Job.start, child session creation/resume, parent/child/call identity, final assistant result, cancellation и job recovery. Пилот переиспользует Job.start с foreground/background и jobs.block для атомарного ожидания done/promoted. Подобрать точный terminal result из завершённого хода. Не инициировать новый model step, специальный модельный wait или повторный ребёнок для ожидания.
3. Развести завершение sync и фоновые notices: sync отдаёт окончательный ответ внутри исходного tool call (result, child sessionID); фоновый вид возвращает running и сообщает completed по штатному lifecycle. Перевод sync→background сохраняет тот же job, child и слот, атомарно прекращает ожидание, не дублирует terminal result.
4. Обработать отмену до/после запуска, interruption child/parent, failed child, nested capabilities, permission/question wait, параллельный follow-up на уже работающего ребёнка, рестарт. Сохранить native durable recovery и только разрешённые переходы; представить открытый риск для recovery отдельно, если примитивов недостаточно.
5. Связать actual terminal job с TASK17 admission/release и TASK12 финальным ответом; сохранить навыки, role permission, model selection V2 и события Telegram. Проверить, что Code Mode не обходит admission/policy.

**Приёмка CORE-B:** сценарий одного родителя и одного дочернего: до завершения child нет ToolResult/следующего parent model request; после него один result с полным финальным ответом; ровно один ребёнок и один завершённый lifecycle. При явном background true ответ немедленный; при disabled — отказ до запуска. При promotion один существующий job, один итоговый report/notice. Длинное ожидание, отказ разрешения, вопрос пользователя, отметка отмены, child failure и restart не приводят к orphan, зависанию или второму tool effect. Обязательная независимая проверка exact result/identity и тестов до этапа полной интеграции.

### TASK-17. Ограничение количества субагентов, очереди и depth

**Код:** 4–5 ч. **Зависимости:** TASK15/16, общая модель lifecycle.  
**Источники:** O/tool/task.ts:108–133,289–328, packages/core/src/v1/config/config.ts:173–179; V2 C/session/subagent-depth.ts:13, C/tool/plugin/codemode-agents.ts:380–440, C/job.ts:610–639, S/config/experimental.ts.

1. Добавить глобальное и проектное experimental.subagent_concurrency и subagent_over_limit, значения -1 (неограниченно), 0 (недоступен), N>0 и fail/wait. При отсутствии ключей действуют -1 и fail по умолчанию. Сохранить V1 effective depth default 1 при отсутствии ключей, совместить старый/новый depth config согласно подтверждённой семантике.
2. Реализовать общий per-parent atomic admission до child creation. Проверить оба штатных пути subagent и Code Mode. Один ребёнок или его follow-up/promote сохраняет один слот, sync и async используют общий пул.
3. При wait запрос находится в ограниченной cancellable очереди без создания orphan session; учесть изменившийся лимит и закрытого родителя. Fail — понятный deterministic отказ до запуска.
4. Release exactly once по завершении/ошибке/отмене и владению. Восстановленные допущенные jobs регистрировать в общем счётчике до допуска новых. Не превышать лимит при concurrent create, отмене или сбое передачи владения. Не скрывать depth/per-parent errors.
5. Сохранить инструмент доступным только в разрешённых режимах. Не запускать дополнительные model requests.

**Приёмка CORE-B:** -1/0/1/N; sync+async общий slot, два независимых родителя и nested depth, глобальное/проектное precedence, fail/wait, отмена queued до create, отмена running, повторный follow-up, promote, failure/recovery, Code Mode. Прогон с deterministic mock и счётчиком реально стартовавших детей.

### TASK-06. Стабильный контекст, ссылки на материалы и пределы запроса

**Код:** 3–5 ч. **Зависимости:** ENV baseline; синхронизировать с TASK07/08/11.  
**Источники:** O/session/prompt.ts:1111–1146; compaction-materials.ts:6–12,59–106,118–174; overflow.ts:39–90; llm.ts:122–124; V2 C/session/history.ts:296–303, compaction.ts:1200–1213,1323–1367,1448–1464, context.ts:89–92, runner/llm.ts:333–349.

1. Проследить V2 checkpoint/keepID/history и фактическую подготовку request, зафиксировать неизменяемые части cache prefix на обычных шагах.
2. При успешном checkpoint закрепить минимальный набор доказанных ссылок/идентификаторов важного материала и оригинальных пользовательских данных на существующую history/blob систему текущей сессии. Новый блок стабилен до следующего successful checkpoint, доступен после restart новой сессии; исходные bytes остаются доступными. Дедуплицировать только точные ссылки, ограничить служебный блок без потери оригиналов.
3. Переиспользовать V2 estimator и measured prompt numbers. Добавить только необходимый guard около жёсткой границы фактически подготовленного запроса, учитывающий UTF-8 bytes и output reserve после всех релевантных hooks. Уточнить точку применения совместно с TASK11. Невалидная оценка не разрешает бесконечные retries или отправку заведомо переполненного payload.
4. Не сериализовать повторно всю историю для каждого шага. При failed compaction не публиковать изменённый checkpoint и не портить исходные материалы.

**Приёмка CORE-C:** одинаковый mock sequence, два сжатия, restart новой сессии, сравнение byte-exact cache prefix при обычных шагах, ссылки на материалы, pending tool pairs, actual request body и reserve при near-limit/hook. Сохранность оригинала и корректная ошибка overflow.

### TASK-07. Русские промпты, оригиналы пользовательских сообщений/ссылок/изображений

**Код:** 3–5 ч. **Зависимости:** TASK06 ref/history contract; инвентаризация действующих prompt ID/default — самостоятельный ранний результат TASK07, который фиксирует общий contract с TASK10 до реализации. Перевод и код каталога могут идти независимо после фиксации contract; объединяются в интеграции.  
**Источники:** O/session/desktop-prompts.ts:27–42, O/session/compaction-materials.ts:118–174, O/session/prompt.ts:1111–1146; V2 C/tool/plugin/session-search.ts:35–48,77–84; C/session/search.ts:404–425,462–470; blob.ts:149–196,204–219; context.ts:89–92; C/plugin/agent.ts:8–28 и system prompts; C/session/runner/prompt/system.txt.

1. Инвентаризировать действительно действующие V2 builtin prompts с их ролью/владельцем и местом подстановки: primary, title, generate, compaction и native tools/subagent по фактическим источникам. Для каждого сохранить семантику, служебные placeholders, примеры tool/protocol и структуру. Русский язык общения по умолчанию, если пользователь явно не просит другой.
2. Добавить в compaction prompt требования дословного сохранения пользовательских сообщений и URL, доступности исходных изображений. Использовать единый ref-block TASK06; summary не меняет оригиналы.
3. Проверить native retrieval: text history до checkpoint уже есть, изображения не возвращаются через тот же search. Переиспользовать существующие media/blob/read; обеспечить безопасное same-session получение исходного изображения/длинного текста по фиксированному ID/ссылке. Не предоставлять доступ к материалам другой сессии.
4. Согласовать русский defaults с catalogue TASK10, связать actual request kinds с effective шаблонами.

**Приёмка CORE-C:** 2+ compactions, тексты и ссылки побайтно/Unicode сохранены, hash original image совпадает, retrieved content в нужной сессии, отказ чужого ID. Пользовательский явно указанный иной язык соблюдается; роль и tool schemas не ломаются.

### TASK-08. Стабильность обычных запросов и управляемое автосжатие

**Код:** 1–2 ч. **Зависимости:** TASK06.  
**Источники:** O/session/compaction.ts:618–683; V2 C/session/history.ts:296–303, compaction.ts:306,435–450,768–778,848–858, runner/llm.ts:319,428–429,511–515, context-usage.ts:942–967.

1. Использовать штатную checkpoint-based history; V2 уже не использует V1 rolling prune. Проверить, что обычный запрос после tool output не меняет уже отправленную историю.
2. Установить taskfix default compaction.background=false при отсутствии явного пользовательского переопределения. Сохранить штатный явный opt-in и manual compact.
3. Подтвердить один normal primary overflow retry (отличать внутренние попытки summary), отсутствие лишнего background precompute, корректное error/threshold состояние и доступность исходных выводов.
4. Только при подтверждённом пробеле native preview длинных tool tails или диагностики overflow адаптировать соответствующий участок; дополнительные часы условны.

**Приёмка CORE-C:** обычные запросы/cache prefix, explicit opt-in, manual/auto/overflow, ошибочный checkpoint, no extra primary call, измеренный/оценочный контекст и исходная история.

### TASK-09. Настраиваемый лимит изображений

**Код:** сервер 1–2 ч, UI в UI-SETTINGS. **Зависимости:** TASK06 limits, API settings.  
**Источники:** O/session/message-v2.ts:438,456, image-request-budget.ts:9–28; V2 C/session/model-request.ts:53–54,375–445, media-limit.ts.

1. Сохранить native 25→15 МиБ и learned provider limits, add per-provider integer setting 1–240 МиБ, default 25 МиБ, reset. Включить effective значение в штатный расчёт boundMedia, estimate и summary.
2. Поддержать 60% целевой объём в установленном алгоритме, уважать меньший native/provider cap. Не мутировать сохранённый оригинальный blob.
3. Экспортировать управляемому desktop typed read/write/reset effective setting, не применять к отдельным server/CLI. Не менять текущий рабочий провайдер.

**Приёмка CORE-C:** два фиктивных провайдера и разные budgets, default/reset/invalid, следующий запрос использует новое значение, bytes/60% и сохранность original image hash.

### TASK-10. Редактор встроенных промптов (серверный контракт)

**Код:** 2–4 ч, UI отдельно. **Зависимости:** ранний результат TASK07 — проверенный prompt ID/default inventory и общая схема, не завершение всей TASK07. Подключение переведённых defaults проверяется после готовности обеих частей.  
**Источники:** O/session/desktop-prompts.ts:27–42,49–53,88–121; V2 C/config/plugin/agent.ts:95, C/plugin/agent.ts:8–28, C/session/system-prompt.ts, D/features/settings/src/pages/roles.rs:1–5.

1. Создать каталог действующих именно в V2 встроенных текстов со стабильным ID, default и effective override. Переиспользовать native system prompt/agent override mechanism там, где он эквивалентен.
2. Добавить управляемому серверу typed read/save/reset, проверку ожидаемой предыдущей версии (конфликт двух окон), атомарную запись только для новой V2 среды. Не импортировать старые значения.
3. Подключить effective template при следующем соответствующем запросе, preserve приоритет явного user/role system, поддержать primary/title/generate/compaction и проверенные новые builtin назначения.
4. Отдать UI единый contract и exact default text. Несовместимые request kinds отмечать явно, а не скрывать из каталога.

**Приёмка CORE-C:** новая и уже открытая новая V2 сессия; чтение всех действующих default, редактирование/сброс, конфликт, restart, exact applied wire prompt, explicit role override; отдельно remote/standalone независимость.

### TASK-11. Лимит выходных токенов

**Код:** 1–2 ч, UI отдельно. **Зависимости:** TASK06 guard, API settings.  
**Источники:** O/provider/transform.ts:18,1481–1482; session/llm/request.ts:128; effect/runtime-flags.ts:52; V2 C/session/model-request.ts:62–64,106–114,495–510.

1. Встроенный V2 default 32 000, env OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX, сохранённый положительный целочисленный override приоритетнее env. Validation и reset, fallback 32 000 при невалидном env.
2. В существующем V2 output calculation уважать smaller model cap, context headroom и эффективное значение после hooks. Установить точную семантику каждого request kind по V1/V2, применять к встроенному серверу, не перезаписывать remote CLI role.
3. Предоставить typed setting в UI и согласовать actual max_tokens + reserve с TASK06.

**Приёмка CORE-C:** default/override/reset/invalid, разные model caps, title/generate/compaction/primary, exact actual wire max_tokens, конфликт hooks и достаточный reserve.

### TASK-12. Регрессия готового ответа после сжатия

**Код:** 0 до появления доказанного дефекта. **Зависимости:** TASK08/TASK16.  
**Источники:** O/session/completed-turn.ts:4–34; prompt.ts:1211–1223,1457; V2 C/session/runner/llm.ts:333–349,454–461,205–216; subagent-completion.ts:25–39.  
**Работы:** воспроизвести старую причину — готовый ответ последнего turn и последующее плановое сжатие — через штатный V2 normal/sync child/parent. V2 architecture already fore-step compaction. При подтверждении правильного поведения сохранить native path. При отказе локализовать affected terminal admission/compaction; не дублировать уже выданный ответ.  
**Приёмка CORE-B/C:** исходный финальный текст и stop доступны, ровно одна доставка, без лишних model calls. Ошибка, pending tool, manual/overflow не превращаются в ложный final success.

## 4. UI-поток Rune

### TASK-01, TASK-02 и TASK-03. Проверка уже реализованной производительности

**Код:** 0 до baseline failure; если подтверждён конкретный пробел, подзадача отдельно оценивается и утверждается.  
**Зависимости:** ENV-03, native build.  
**Источники:** D/crates/session-view/src/line_reveal.rs:178–180,204–236, line_reveal/watch.rs:549–569, drip.rs:8–19,250–265,289–309; timeline/projection.rs:1–3,57,182–190,738+, stream_prefix.rs:553+; D/plugins/context/analyze.js:517–594, raw_modal.js:288–343,453–468.

- TASK01: длинная streaming fixture, возврат из hidden/tray и соседней вкладки, проверка backlog, latency, отсутствие скачка и сохранение manual scroll; проверить штатный line reveal reset и native timing.
- TASK02: частичные A→B→C→D snapshots Markdown/code/reasoning, sealed part, Unicode, завершение formatter, смена вкладки/закрытие; проверить native incremental projection/settled prefix, stale frame, memory.
- TASK03: native Context/raw snapshot при 40 deltas, сравнение actual JSON, scroll/focus/finish/export, count heavy updates. Проверить достаточность штатного modal для нужного быстродействия. Условная адаптация live view только после подтверждения потребности/отказа.

**Приёмка UI-A:** старые сбои и долгий catch-up не воспроизводятся на native, наблюдения latency/CPU/frame/memory и raw JSON equality сохранены. Для обнаруженных отклонений отдельно указать точный native модуль, причину и минимальную правку; после устранения повторить релевантные измерения. Старые JS-механизмы не копируются автоматически.

### TASK-04. Стрелка к началу сессии

**Код:** 3–5 ч. **Зависимости:** native pagination baseline.  
**Исходники:** D/crates/session-view/src/jump.rs:1–2,207–235,510–591; D/apps/desktop/src/session/pages/mod.rs:49–84,254–265; V1 A/pages/session.tsx:1615–1657.  
**Работы:** использовать штатный cursor paging; добавить стрелку вверх вверху, native tooltip/style по утверждённому макету; загрузить старые страницы до начала текущей сессии и перейти к ней. Состояние операции scope по активному session/window, cancel при повторном нажатии/смене/ошибке; current bottom navigation остаётся доступной. Для пустой истории корректный no-op.  
**Приёмка UI-B:** короткая/длинная история, много страниц, switch session во время загрузки, ошибка и retry, положение прокрутки, две кнопки в нужных местах.

### TASK-05. Enter и Ctrl+Enter

**Код:** 1–2 ч. **Зависимости:** native keyboard binding baseline.  
**Исходники:** D/apps/desktop/src/shell/view/composer.rs:620–628; D/crates/session-view/src/composer/view.rs:470–474; D/crates/opencode-ui/src/keymap/mod.rs:281–284; V1 A/components/prompt-input.tsx:1313–1320.  
**Работы:** переиспользовать native composer actions, сделать Enter newline, Ctrl+Enter обычная отправка; определить коллизии SubmitAlternate/QueueFirst с имеющимися native shortcuts и сохранить их достижимость. Согласованные custom кейсы клавиатуры не переопределять в terminal/другом editor. UI hint соответствует effective binding.  
**Приёмка UI-B:** multiline, Ctrl+Enter ровно одна отправка, composition/IME, queue/steer/shell/slash, focus terminal/composer, отмена и ошибки.

### TASK-13. Пять сессионных переключателей

**Код:** 5–9 ч. **Зависимости:** TASK15 effective API и общая схема root overlay/session override, зафиксированная совместно с TASK14 до правок. TASK13 реализует UI и state binding, TASK14 — resolution/invalidation; полного завершения TASK14 до начала TASK13 не требуется.  
**Исходники:** D/features/timeline-extras/src/auto_accept.rs:56–97,107–132; D/apps/desktop/src/session/timeline/auto_accept.rs:20–61; D/crates/opencode-runtime/src/detail.rs:48–50,75–117; shell/view/composer.rs:510–520; V1 A/components/prompt-input/session-settings.tsx:10–12,41–101, A/context/local.tsx:386–461.

1. Сохранить native autoaccept и detail settings и ввести только отсутствующий per-session override с отдельным initial draft; effective values по текущим общим/проектным настройкам. Для background использовать server authoritative TASK15.
2. Реализовать пять иконок по ранее утверждённому макету: разрешения, размышления, shell, edit/write/patch, фоновые субагенты. Размер, расположение и цвет native theme, выделение активного акцентной полоской, без новой подложки, tooltip по наведению и a11y.
3. Переносить в новую сессию только явно изменённые draft overrides. Не заданные значения продолжают использовать текущий глобальный/проектный fallback; не сохранять целиком снимок defaults как явные overrides. Выбор в одной сессии не затрагивает остальные. Привязка к server/project/root ID сохраняется при переключении окон, новые настройки отображаются после подтверждения.
4. При server failure восстановить корректное effective view и явно показать отказ; autoaccept не ослабляет native permission/question policy.

**Приёмка UI-B/CORE-A:** пять кнопок, tooltip/theme/keyboard, две root сессии и два проекта, draft→new, переключение и перезапуск, ошибочный update, effective background/readback и native permission handling.

### TASK-14. Наследование трёх параметров отображения

**Код:** 2–4 ч. **Зависимости:** заранее согласованный state contract с TASK13 и native child hierarchy. Реализация resolution/invalidation может идти до готового UI, общий прогон после обеих задач.  
**Исходники:** D/apps/desktop/src/shell/view/session/host.rs:98–99,547–596; D/apps/desktop/src/session/events/mod.rs:590+; V1 A/context/local.tsx:386–425.  
**Работы:** определить root текущей сессии через реальные parent IDs и reusable child helpers. Overlay reasoning/shell/edit берётся из соответствующего root при прямом входе в child и меняется реактивно, в том числе у вложенных descendants. Manual disclosure отдельного блока локальна. Multiwindow readback, смена active root и отсутствующая lineage.  
**Приёмка UI-B:** root A/B с различными настройками, nested и прямой переход к child, обновление root при открытом дочернем окне, ручное раскрытие блока, отсутствие cross-session утечки.

### UI-SETTINGS. Экраны настроек TASK09/10/11

**Код:** 4–7 ч вместе. **Зависимости:** готовые typed API TASK09/10/11 и подтверждённый UI макет, native settings.  
**Работы:**
- Встроить значение лимита изображений per-provider, валидные 1–240 МиБ, default/reset, применяемость только к managed V2.
- Добавить вкладку «Промпты» для каталога актуальных V2 текстов, выбор и отображение исходного/effective, save/reset, конфликт и отмена. Существующие role/system settings сохраняются.
- Добавить лимит выходных токенов default 32 000, validation/reset и effective value. Все три экрана используют единый server contract и обновляют значение только после ответа. Отсутствующий capability, ошибка сохранения и смена провайдера корректно отключают/обновляют соответствующую настройку.

**Приёмка UI-B/CORE-C:** две сессии/окна и провайдера, новые корректные значения и restart, конфликт и invalid; доказательство actual wire, не только запись файла. Без импорта старого профиля.

### TASK-20. Адаптивная ширина выбора модели

**Код:** 1–2 ч. **Исходники:** D/crates/session-view/src/pickers/view.rs:157–172,344–374, pickers/dialog.rs:26–29,55–77, D/crates/opencode-ui/src/dialog.rs:35–39.  
**Работы:** проверить native trigger glyph measuring и fixed dialog 680, использовать реальную ширину списка названий. При несовпадении целевого поведения адаптировать ширину с учётом available window, margin и разумного/утверждённого предела. Сохранить provider/search/favorites native, не вытеснять кнопку агента и send/stop.  
**Приёмка UI-B:** длинные mixed Unicode/model IDs, широкая/узкая панель, DPI/resize, keyboard/search, название не обрезается при наличии места.

### TASK-21. Широкая лента

**Код:** 1–2 ч. **Исходники:** D/features/settings/src/prefs.rs:122–132; D/crates/opencode-ui/src/style.rs:185–210; D/apps/desktop/src/shell/view/session/host.rs:227–228.  
**Работы:** расширить существующий native TimelineWidth.Wide (сейчас cap 952 pt) до доступной ширины панели ленты и composer. Сохранить native Focused/Comfortable and global preference; отдельные per-session switches и ещё одна одноимённая настройка не нужны.  
**Приёмка UI-B:** resize/split, обычный и Wide, две сессии и новое окно, restart, actual content width и сохранение usable toolbar.

### TASK-22. Ширина меню подключённых плагинов

**Код:** 2–4 ч. **Исходники:** D/plugins/details/init.js:43–50,308–389; lists.js:19,148–159,356–378,714–721.  
**Работы:** получить полный фактический source path, не подменять его ID. Измерить самый длинный путь и ограничить меню до половины окна, сохранить утверждённые пределы min(360,50vw)–min(800,50vw), уменьшаться по available width. При необходимости сокращать середину с сохранением начала и имени, tooltip/accessible name содержит полный путь. Сохранить штатные MCP, skills и список статусов.  
**Приёмка UI-B:** несколько путей с общим именем, long Unicode, URI, narrow/wide/DPI и resize, полный path доступен при наведении.

### TASK-23. Выбор способа открытия ссылок на файлы

**Код:** 2–4 ч. **Исходники:** D/features/files/src/links.rs:57–141,162–210; links/file.rs:49–105; D/apps/desktop/src/workspace/system/open_in.rs:184–196,336–374; D/features/settings/src/prefs.rs:136–160.  
**Работы:** переиспользовать native secure resolver relative/file URI и штатный launcher. Компактный утверждённый диалог: путь/имя, варианты «В OpenCode», «Во внешней программе», «Отмена», Esc; передавать внешней программе полный локальный проверенный path. Не считать удалённый или WSL path локальным; сохранить native supported remote behavior либо корректный отказ. Нативные web links используют штатный путь.  
**Приёмка UI-B:** relative от cwd новой сессии, valid absolute/Unicode/пробелы, absent и denied, UNC/remote/WSL, отмена/Esc, external actual full path, окно компактно соответствует утверждённому виду.

### TASK-27. Метка выпуска и иконка

**Код:** 1–2 ч. **Зависимости:** ENV-01 и заранее зафиксированный с TASK28 contract build timestamp/manifest. Сборка payload TASK28 после TASK27; разработка транзакционной части TASK28 может идти независимо.  
**Исходники:** D/features/settings/src/pages/about.rs:71–93, host/config.rs:1–32, D/apps/desktop/build.rs:20–23,112–118,159–192.  
**Работы:** на финальном reproducible build формировать timestamp один раз (дата и время сборки Setup по Москве), проставить в immutable release identity клиента. В настройках рядом с 2.6.4 отобразить метку в скобках, по фактически запущенному executable, а не текущему целевому пути. Нативные icon resources сверить с утверждённой иконкой; заменить несовпадающий ресурс при необходимости.  
**Приёмка SYSTEM-A:** два разных test build stamps, About соответствует каждому, PE/start menu/tray icon, dev без отметки только базовая версия. Hash payload относится к тому же build.

## 5. Глобальные плагины и системный поток

### GLOBAL-01. Native V2 Telegram

**Код:** 5–9 ч плюс 2–4 ч узких проверок. **Зависимости:** ENV-02, CORE events/sync contract (до integration).
**Источник:** [проектный кандидат Telegram](../../../AIServer/Monitoring/Projects/telegram-native-timing-20261112/candidate.js) (совпадает SHA-256 с установленным telegram-notify.js); V2 P/promise/plugin.ts:72–79, P/promise/session.ts:85–110,223–240, P/promise/event.ts:4–10, C/session/model-request.ts:587–616, S/session-event.ts и S/form.ts/permission.ts.
 
1. Определить отдельный V2 entrypoint id+setup, штатное место настроек новой среды и очистку подписок при unload. Не подключать V1 code к V2.
2. Перевести V1 event map на verified V2 event lifecycle: user question/form, permission, error, terminal session result и статистика. Привязать события к exact session/request ID; учитывать sync parent result и background notice, child default filter, late/reconnect duplicate. Сохранить attention delay 1000ms и отмену уведомления, когда вопрос/разрешение решено до отправки.
3. Переиспользовать бизнес-логику formatting, bounded state и native timing. Scope ai-server provider, skip title/inactive sessions, JSON/SSE predicted_ms/rate validate, 1MiB буфер, measured/observed distinction и передача original bytes без задержек/дополнительных запросов. Использовать native V2 HTTP hooks с проверенными semantics.
4. Настройка fake Telegram и fixture локально с недействительными тестовыми credentials. Не переносить старые токены/чат ID и не посылать реальные сообщения. 
5. Проверить concurrency событий и cleanup; при неполном native transport API сначала зафиксировать точный пробел, только затем предложить минимальную реализацию.

**Приёмка GLOBAL-A:** реальные V2 event fixtures + fake HTTP delivery, один notification на question/permission/error/finish, user answer before timer, авторазрешение, duplicate/reconnect, root/child, exact SSE bytes/timing и отсутствие model request amplification. Сохранить transport mock logs.

### GLOBAL-02. Проверить TUI вставку текста Windows

**Код:** 0 до подтверждения дефекта (1–3 ч проверки, условная адаптация 2–5 ч). **Зависимости:** ENV-01/02.  
**Источник:** [windows-text-clipboard.mjs](../opencode-clipboard-fix-20261112/windows-text-clipboard.mjs), [RESULT](../opencode-clipboard-fix-20261112/RESULT.md); V2 packages/tui/src/clipboard.ts:13–51, component/prompt/index.tsx:560–582, config/keybind.ts:211, P/tui/plugin.ts:7–11, P/tui/context.ts:468–492. Глобальный tui.json ранее отключал prompt.paste, старая конфигурация не копируется. 
**Работы:** в новом изолированном TUI с native prompt.paste проверить Ctrl+V/Shift+Insert, русские Unicode/emoji, multiline/trailing newline, active editor/focus, изображение, timeout/error, без автоотправки. Проверить фактическую native host clipboard реализацию OpenTUI 0.9.18. При хорошем результате старый workaround не нужен. При отказе портировать только отсутствующее на native setup/keymap.layer/dispatch, bounded readText/abort, сохранить original image fallback. Не изменять установленный пользовательский TUI/буфер без необходимого разрешения.  
**Приёмка GLOBAL-A:** штатная paste функциональность в тестовом TUI, при необходимости source-based minimal port, отсутствие автоотправки и зависания focus.

### TASK-26. Завершение принадлежащих экземпляру процессов

**Код:** 3–5 ч. **Зависимости:** ENV-02 service ownership.  
**Исходники:** E/main/server.ts:102,173; E/main/windows-server-job.ts:9; V1 packages/desktop/scripts/windows-server-job.cs:23–54,81–85; V2 D/apps/desktop/src/workspace/servers/sidecar/mod.rs:406–436, service.rs:727–775, process.rs:68–82,180–193.
 
1. Трассировать actual native managed sidecar start/trampoline/service stop и MCP child tree на тестовой копии. Определить строгое владение и штатную cleanup; native forced path проверяет PID, доказательство дочернего empty пока отсутствует.
2. Если дерево не гарантируется, использовать Job Object/verified equivalent для собственной выделенной службы до старта дочерних инструментов; обеспечить graceful shutdown и bounded escalation с доказательством empty. Не захватывать detached/reused чужой service.
3. Обработать повтор Exit, аварийное завершение, child failure и невозможность завершения, сохранить точную диагностику. Установить предел ожидания и источник подтверждения. 
4. Не изменять нативные уведомления/tray policy в рамках этой задачи.

**Приёмка SYSTEM-A:** тестовый MCP с вложенным child, native Exit и forced owner exit, ноль собственных процессов, unrelated CLI/WSL/process unaffected, повтор/reopen штатно. При неизвестном ownership прекратить зависимое действие.

### TASK-28. Setup, обновление и восстановление

**Код:** 7–11 ч. **Зависимости:** ENV-01/02, TASK26, TASK27 build identity, релизный payload.  
**Исходники:** V1 installer/SetupTransaction.cs, VersionedSetup.cs:443–520,623–630, check-versioned.ps1; V2 D/apps/installer/src/install.rs:172–262,357–455,491–568, D/crates/win-install/src/win/mod.rs и electron.rs:74–108,251–294,332–369, D/features/updater/src/windows.rs:7–13,56–75.

1. Сопоставить existing V1 versioned launcher/known release manifests и native Rune archive/staging/InstallLock/swap. Зафиксировать обычную user install scope; если нужен второй scope, явно определить ветку и согласовать UAC перед запуском. Переиспользовать доказанные реализации и тесты с минимальной адаптацией к новому payload. 
2. До изменения install root проверить archive, manifest, hash, допустимую длину путей, canonical paths и отсутствие reparse/ADS/неизвестных объектов. Комплект versioned identity включает только свой executable/CLI и известные release files, данные вне install root.
3. Исправить обнаруженный native пробел (old удаляется до register/finish) — retain old до commit полного регистрационного и файлового состояния. Атомарный swap/activation, регистрация/ярлыки, права и проверка доступа, cleanup известных предыдущих payload после commit; при ошибке восстановить прежние verified files/registry/links. Обработать блокировки (app.asar/native DLL/exe), диск, конкурентные вызовы, отказ cleanup/startup, аварийное прерывание и повтор через журнал. Успех только при одном установленном known binary release, старые пользовательские данные не импортируются и сохраняются.
4. Пакет/обновление 2.6.4-taskfix с metadata и approved icon; встроенный updater не должен молча менять выпуск на официальный. Установить effective channel policy и подписывание по согласованию, не отключать security checks ради теста.
5. На временной копии проверить wizard/quiet install/update/remove, rollback через тестовые ошибки/boundaries и права обычного пользователя; Setup на рабочей установке не запускать.

**Приёмка SYSTEM-A:** применимые 26 исторических installer branches, failure/rollback/interrupt, lock/permission/ACL, true full wizard/quiet, fresh/update/remove, unknown files, path length, hash, один известный установленный payload после success, protected old profile unchanged. Реальная распаковка опубликованного Setup совпадает с проверенным payload. Матрица scope и UAC согласуется до итогового прогона.

## 6. Взаимозависимости и назначение исполнителей

| Вход / результат | Зависимые работы |
|---|---|
| ENV-01 source pin/build, ENV-02 isolated roots | Все runtime tests, CORE, GLOBAL, SYSTEM |
| TASK15 typed settings/capability | TASK13/UI, TASK16/17 server |
| TASK16/17 sync/admission | CORE-B, Telegram terminal events, интеграция; ключевой gate перед выпуском |
| TASK06/07/08 + TASK11 reserve | TASK09 estimator/summary, TASK12/Core-C, user-visible Context |
| TASK07 prompt catalogue → TASK10 read/save/reset | UI-SETTINGS, Core-C prompt wire |
| TASK13/14 root overlay | UI-B scope integration |
| GLOBAL-01 event contract + TASK16 terminal result | GLOBAL-A mock and integration |
| ENV-02 ownership + TASK26 | SYSTEM-A/Setup rollback, release |
| TASK27 immutable build identity + TASK28 | Release manifest, payload QA |
| Все закрытые обязательные TASK и предварительные проверки | Независимое ревью → утверждение итоговой матрицы → полный прогон → release |

Разграничение изменений shared files: CORE единственный владелец C/session/model-request.ts, compaction/history/job/subagent/config schemas. UI реализатор не меняет серверные contracts для удобства UI; новые поля обсуждаются с CORE. Редактор settings и session control разделяются на server contract и client binding. Один code owner завершает конкретный patch и узкие тесты до передачи; интеграция выполняется последовательно, при конкурирующих изменениях сверяется исходник и dependency contract, без автоматического наложения несовместимых патчей. Запрещены общие V1 совместимые адаптеры и проектные ports в текущем scope.

## 7. Группы базовых и итоговых проверок

| Набор | Покрытие | Доказательства |
|---|---|---|
| ENV smoke | ENV-01/02/03 | build exit, version/hash, fresh profile manifest/paths, request mock log, собственный процесс запущен→завершён |
| CORE-A | TASK15 | Конфигурационные fixtures, actual effective API, reject/once/true/false и session scope |
| CORE-B | TASK16/17/12 | Exact parent tool result, child/job/slot traces, actual mock model counts, async/promotion/limit/abort/restart/failure/permission, no duplicate/no orphan |
| CORE-C | TASK06/07/08/09/10/11/12 | Два компакта нового transcript, original messages/URLs/image hashes, byte prefix, actual wire prompt/max_tokens/image budget, errors/retry/role precedence |
| UI-A | TASK01/02/03 | Native before/after на одинаковых mock данных, 23 609 symbols/40 deltas, catch-up, p95/p99/frame/input latency, CPU/RSS client и server, raw JSON equality, manual scroll |
| UI-B | TASK04/05/13/14/20/21/22/23, UI-SETTINGS | Две независимые сессии, child, keyboard, picker/settings effective values, native visual states, file open, error/restore |
| GLOBAL-A | GLOBAL01/02 | Fake Telegram/provider events, exact bytes, dedup/cancel/rates; изолированный Windows TUI paste cases |
| SYSTEM-A | TASK26/27/28 | Process-tree ownership/empty, build stamp/icon, Setup fresh/update/remove/rollback branches, actual archive/hash, ACL/effective ordinary user |
| Общий пользовательский прогон | Все обязательные TASK + стандартная база V2 | Новая сессия → prompt → sync/async/queue → file/tool outputs → настройки/смена/компакт → native quote/tray/notification smoke → Exit, reload, полный итог без несогласованных регрессий |

Сначала провести короткую базовую проверку изменённого компонента, затем общий сценарий через нормальные native точки входа, ошибки и границы после него. Вся матрица итогового тестирования подаётся пользователю отдельно с фактически изменёнными файлами, scope, нагрузкой, временем и проверенными источниками. Не исполнять реальные модели/серверы, не писать в рабочую SQLite, не запускать установку на рабочем профиле. Длительные измерения/установочные сценарии только после утверждения итогового плана. Если source check не подтверждает наличие поведения, не считать тест выполненным. Не считать зелёный unit mock доказательством пользовательского сценария. 

При отказе остановить затронутую ветку и устранить причину до следующих зависимых проверок. Независимый аналитик по каждой обязательной задаче сверяет (а) исходное поведение и необходимость изменения, (б) actual diff и API contract, (в) адекватность тестовых inputs, нормальный/failure/recovery paths, отсутствие скрытых запросов/действий, (г) runtime evidence и несогласованные регрессии. Статус замечаний, P0/P1 blocker и повтор после исправления фиксируются. Условные TASK без кода закрываются только соответствующим тестом native behavior. Остальные TASK со статусом open не допускают итогового выпуска.

## 8. Срок и контрольные результаты

Оценка r4 сохранена: 115–206 активных агент-часов, из них код/настройки 62–108, проверка/ревью/выпуск 53–98. Таблица задач содержит оценки кода; условия дополнительных работ feed 14–32, server recovery/Code Mode и limits 11–19, TUI workaround 2–5 часов пока вне основного диапазона. Не суммировать эти резервы как обязательные. После первых 1–2 дней подготовки, native baseline и sync prototyping пересчитать фактическую скорость и оценить оставшиеся работы на основании measured build, actual diffs, failures и времени каждого исполнителя.

| Контрольный результат | Что должно быть продемонстрировано до перехода |
|---|---|
| R0: утверждённый запуск | Границы, точный каталог, источники, preliminary test matrix |
| R1: чистый 2.6.4 | Native fresh start, isolated profile/service, mock session/Exit; время и результаты baseline |
| R2: серверный критический путь | Sync default exact child completion, foreground→background gate и queue/limits; подтверждены API contracts и native token/context path |
| R3: параллельные блоки сданы | Код UI, managed V2 settings, global Telegram, TUI check, process shutdown и Setup, узкие тесты и независимые reviews |
| R4: интегрированный кандидат | Единственный build и manifest, combined basic tests; утверждённый итоговый план |
| R5: итоговая приёмка | Полный user scenario и failures, без открытых P0/P1 или несогласованных регрессий, native measurements, независимая проверка результатов |
| R6: выпуск | Setup 2.6.4 taskfix, SHA256SUMS, обновлённый указатель, полный список отличий от upstream 2.6.4, CHANGELOG, права доступа и итоговые файлы проверены |

Планировочный ориентир r4 — 6–10 активных дней при четырёх ролях и 10–12 активных часах в день, после базового прототипа корректируется. Подключение локального ИИ не даёт автоматически измеримого выигрыша по времени; сравнивать фактически закрытые задачи и качество их ревью, учитывая токены, задержку, ошибки/переделки и нагрузку.

## 9. Предлагаемый способ делегирования реализации локальному ИИ

Локальный API с интерфейсом OpenAI-compatible даёт возможность отправлять запросы модели из координатора Codex. Поддержка конкретной модели, endpoint, context length, tool-calling и форматов должна быть установлена по документации/конфигурации предоставленного сервера и короткой согласованной проверке. С помощью HTTP клиента можно взаимодействовать с указанным локальным base URL, выбранным model ID и авторизацией (если требуется). До прямого разрешения на конкретный сервер, модель и запрос никаких обращений, включая discovery/status, не выполнять. Все локальные сессии, служебные и модельные запросы выполняются последовательно по действующему правилу, независимо от количества моделей/слотов; параллельные потоки облачных агентов могут выполнять независимые действия.

### Формат выдачи задания

1. Координатор выбирает готовую задачу с выполненными dependencies; передаёт ID, цель, точные пути/строки V1/V2, immutable constraints, разрешённые для изменения файлы, входной fixture, expected result и тестовые критерии.
2. В минимальном режиме локальная модель получает специально отобранные исходные файлы и контекст в сообщении, возвращает читаемый unified diff или содержимое явно перечисленных файлов, пояснение и набор необходимых тестов. OpenAI-compatible API сам предоставляет генерацию; агентские файловые и инструментальные действия выполняет согласованный координатор. Не требуется давать модели доступ к рабочему каталогу или серверу через shell.
3. Codex сверяет patch относительно исходного commit и согласованной области, защищает независимые изменения, проверяет отсутствие внешних эффектов/секретов, применяет разрешённые изменения к изолированному проекту и проводит базовые проверки. Ошибки модели возвращаются конкретным дополнительным заданием. Модельный ответ — предложение реализации, не разрешение на действие.
4. Если сервер поддерживает корректный tool calling, дальнейшая альтернатива — ограниченный agent runner с инструментами поиска/чтения/редактирования только в тестовом checkout, узкими разрешёнными test commands, bounded loop, отменой, журналом и контролем результатов. Не включать этот режим без утверждённого плана запуска и границ. Выдача модели произвольной оболочки, прав рабочего администратора или доступов к секретам не требуется для успешного патча.
5. Независимый аналитик (Codex) проверяет исходник/diff и полноту тестов, отдельно от авторства локальной модели. Координатор собирает согласованные независимые изменения, тестирует общий сценарий, отвечает за финальный выпуск.

### Приоритеты делегирования

| Класс работ | Подходящий объём для локальной модели | Условие приёмки Codex |
|---|---|---|
| Простые изолированные UI | TASK04/05/20/21/22 (один компонент/patch на задачу) | Проверенный native interface и visual states, test mock |
| Настройки и тексты | TASK07 перевод актуальных prompts, TASK09/10/11 pure schema/defaults и helper; UI-SETTINGS по typed contract | Exact translation placeholders, validation, precedence, no hidden effects |
| Глобальный plugin | Telegram formatter, SSE parser/event fixture; адаптация минимального TUI workaround при воспроизведённом сбое | Byte-exact data, timing, bounded state, fake endpoints, reviewer |
| Тесты | Подготовка изолированных fixtures и сценариев для CORE/GUI/Setup по утверждённой матрице | Codex проверяет адекватность тестов, результаты и fail paths |
| Критический sync, concurrency, ownership/Setup | Предложенная реализация отдельных bounded функций или независимый анализ diff; архитектурные и integration decisions закрепить за главным Codex | Native lifecycle/API, full mock integration, независимое ревью, restore and rollback |

Для начального пилота выбрать две малые независимые задачи, например TASK21 или TASK20 и перевод одного актуального V2 prompt с placeholders. Определить время и качество локальной модели до назначения сложных изменений. Нужные данные при будущем согласовании — base URL API (например локальный адрес с /v1 согласно фактическому конфигу), точный model ID, способ передачи ключа если требуется (значение хранить в защищённой конфигурации, не в документе или аргументах команд), допустимый context/output и политика нагрузки. Передачу локального кода модели выполнять только в разрешённом объёме. Рабочий профиль, server data, credentials, модели и SSH не передаются. 

**Текущий статус:** только реестр задач и предложенный протокол делегирования. Ни локальный API, ни модель не вызывались; фактическая производительность, способность к coding/tool use и сокращение сроков не проверены.
