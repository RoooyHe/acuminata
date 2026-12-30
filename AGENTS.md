# Acuminata

Electron desktop app for tracking and analyzing visits to registered sites.

## Project layout

| Directory      | What                                                                             | Tech                                           |
| -------------- | -------------------------------------------------------------------------------- | ---------------------------------------------- |
| `src/main/` | Electron entry, windows, browser, media, IPC, networking and plugins | Node.js, Electron |
| `src/preload/` | Desktop bridge and standalone site/plugin preloads | Electron |
| `src/renderer/` | Workspace, feature components and queries | React, TypeScript, Zustand, TanStack Query |
| `src/modules/` | Adapters, catalog, metadata, works, recommendations, Agent and gateway | TypeScript |
| `src/database/` | RecordStore, domain stores and schema | Drizzle, better-sqlite3 |
| `src/shared/` | Contracts, shared types and dual-mode view models | TypeScript, JavaScript |
| `src/injected/` | Self-contained page scripts | JavaScript |
| `locales/`     | i18n JSON                                                                        | zh-CN and en                           |

## Commands

```
# Desktop
npm start          # build + launch (electron-vite preview)
npm run dev        # dev server + HMR (electron-vite dev)
npm run build      # build main/preload/renderer into out/
npm run typecheck  # tsc --noEmit (TypeScript sources, including UI and preload. JS checkJs is off)
npm test           # Vitest + test/domain/*.test.js + selected Node integration and contract scripts (Node 24)
npm run test:e2e   # Playwright Electron scenarios
npm run test:smoke # Electron smoke test: hidden window, real preload + renderer, temp DB
```

## Architecture

Use kebab-case for modules, PascalCase for feature components and useCamelCase for React hooks. Prefer TypeScript for new application modules. Keep injected scripts self-contained. The two standalone preloads ship unchanged via package.json. The desktop preload is bundled.

Run `node test/source-boundaries.test.js` to verify imports. Renderer code may use shared code, never the database or main process. Domain and database code must stay independent of Electron. Stores must not invoke model clients.

**Build: electron-vite** (docs/adr/0018-modern-toolchain.md). `out/main`, `out/preload`, `out/renderer`. Resource paths are resolved against `app.getAppPath()`, never `__dirname` — the bundle moves `__dirname` to `out/main` and the relative depth changes (the smoke test sets `ACUMINATA_APP_ROOT` because `electron test/smoke.electron.js` makes `getAppPath()` the `test/` dir).

**Electron app is the source of truth.** It stores data in SQLite (via `better-sqlite3`). DB path: `app.getPath("userData")/tracker.db`, overridable with `ACUMINATA_DB_PATH` (used by `npm run test:smoke` to avoid the real DB). Writes go directly to SQLite. Quit closes the connection.

```
Site page (src/main/browser/index.js) → Electron (src/main/index.ts) → SQLite
                                  ↓
                        broadcast to renderer (src/renderer/)
```

**Browser kernel** lives in `src/main/browser/`. `src/main/browser/index.js` preserves the public entry and resolves the preload. `browser.js` owns tab identity, layout and Profile switching. `sessions.js` owns permissions, downloads and proxies per partition. `navigation.js` binds page events. Capture, page enhancements, takeover, playback and Agent interaction live in separate modules. Keep asynchronous work tied to the originating tab and generation.

**Capture has one path.** `src/main/browser/index.js` hosts registered sites in an app-owned window with a persistent partition. It injects `src/injected/collect.js`'s `collectPage` after navigation and passes the page signature (`pageSignature`) and adapter fields (`pageFields`) to `recordIncomingVisit`. `src/shared/site-match.js` decides whether the URL belongs to a registered site. Unregistered sites produce no visit.

The desktop alone decides which adapter claims the page (`detectBySignature`), so a MacCMS site gets a content-code identity key even when the user wrote no regex. `test/domain/adapter.test.js` and `test/domain/maccms-signature.e2e.test.js` run that same injected function against real page fixtures.

**Capabilities are the unit; adapters call them.** `src/modules/adapters/capabilities.ts` is the registry — the "our OpenAPI" a package may call: `adFilter` (site-page ads), `playerTakeover` (native player), `rating` (a star control in the app's own toolbar; the stars land on that visit's `records.rating`), `linkStatus` (marks the page's own links 已看/未看 + rating, compared by the same **same-group same-path** key the write path dedups on). A `.ata` package binds capabilities to sites by domain and is loaded from the settings page (`adapters:load`); the legacy platform adapter (`.json`, signature-detected) still works for parsing only. Capabilities are granted by `.ata` packages alone, because a signature can show up on any site and the app cannot know which site would call them. The legacy `ads` / `playback` blocks are no longer translated into capability calls. Version 1 packages are declarative. Version 2 scripts run in a sandbox and invoke tools through the gateway (ADR-0023).

## Data model (SQLite)

Core tables include: `records`, `works`, `work_keys`, `watchlist`, `settings`, `candidates`, `recommendations`.

`candidates` is the pool of entries scraped from adapter-declared list pages (`list`), and `recommendations` is the ranked, reasoned output — two tables because the pool is raw and unranked (ADR-0005). `src/database/candidates.ts` owns it; `src/modules/adapters/parser.ts`'s `listFetchTargets` / `isListPageUrl` decide which list pages are fetched and which URLs are list pages (dropped, not recorded as a visit). Scraping happens in a hidden `BrowserWindow` in `src/main/catalog/list-loader.js` (`candidates:fetch`, manual or scheduled, with a static HTML path for supported lists), running `src/injected/collect.js`'s `collectListEntries` — the same self-contained collect rules used for visits.

`records` is a **visit event**; `works` is the content itself, fused across sites. `work_keys` holds one or more identity keys per work (content code / cover hash / normalized title / synopsis fingerprint) — any single match merges. Daily +1 scoring lives on `works`, so the same work watched on two sites accumulates into one score.

**Catalog sync** lives in `src/modules/catalog/`. The worker owns scheduling, pause and exclusive mirror changes. Targets and mirror migration share the legacy cursor key. Site rules live in `hsck.ts`, with package identity shared via `src/shared/hsck.ts`. Electron list loading and verified package replacement belong in `src/main/catalog/`.

**Metadata** lives in `src/modules/metadata/`. The controller manages separate metadata and tag workers. Tag vocabulary, feedback, MiniMax requests and evidence validation live in `src/modules/metadata/tags/`. Queue reads and transactional updates stay in `src/database/tag-cleaning.ts`.

Key columns in `records`: `id`, `url`, `title`, `domain`, `site` (adapters' declared mirror group's canonical domain, so mirrors are one source), `matchedRule`, `tabId`, `timestamp`, `pinned`, `score`, `rating` (the user's own 1–5 stars on that visit; 0 = unrated, kept apart from `score`, which the daily +1 rule owns), `workId`, `createdAt`, `updatedAt`. `pageSignature` (JSON) and `pageFields` (JSON) persist what the site page saw. They are the pure input to `parse`, so re-running parsing needs no re-fetch.

Deduplication: same URL + same tabId within 60s is ignored.

The **visit write path** is one call, `RecordStore.recordVisit(incoming)` — 列表页丢弃 → 闸门 → 身份键 → 同组同路径去重 → 当日计分 → 作品归属 → 落库, so the call order is testable. `RecordStore` (`src/database/record-store.ts`) is the composition root and stable facade: it delegates SQLite startup, migrations, recovery status, backup and close to `src/database/lifecycle.ts`. `src/database/adapter-selection.ts` keeps a stable array of enabled adapters. `src/database/catalog-operations.ts` coordinates catalog edits, playback and metadata writes. `src/modules/recommendations/service.ts` builds the ranking context, runs local or model-assisted ranking and replaces pending results. The facade forwards to the domain stores in `src/database/` — `settings`, `sites`, `works`, `visits`, `candidates`, `agent`, `recommendations` — whose tables are declared once in `src/database/schema.ts` (Drizzle) and created by the migrations in `drizzle/` — regenerate with `npx drizzle-kit generate` after changing the schema. Settings, sites and agent-memory are testable with that schema alone; works reads `records` and visits reads sites + works, so those take their collaborators as dependencies. `src/main/index.ts` calls `recordVisit` once per reported visit and only adds the adapter-health broadcast when the visit produced no record broadcast (drop / ignore); the visit's own broadcast (record + affected work row + stats + health) comes from `Visits._emitVisit`, and src/renderer/main.tsx invalidates affected TanStack Query keys. Every server→client domain broadcast goes through `toClientMessage` (`src/shared/broadcast.ts`) so each event carries the named field its client reads (`watchlist` / `record` / `enabled` / `health`). Callers never pass a dedup callback. The agent's `add_record` tool goes through the same call via `getAgentWriteStore().recordVisit` — there is no second implementation of the attribution channel. Removing visits (single, batch, or all) sweeps works left with none, so no orphan work score survives; moving a visit off its work on a re-visit sweeps it too. Within it: same-path URLs across different domains in the same watchlist group are treated as duplicates, and daily re-visits auto-pin records with score increment (max 1/day). Identity keys and the pure rules live in `src/modules/works/identity.ts` / `src/modules/works/cluster.ts`. `WorkStore.reparseWorks()` (IPC `works:reparse`, UI "重新解析历史") clears the derived work rows (`workId` / `works` / `work_keys` / `work_ambiguities`) and re-attributes **every** stored visit through the same `identityKeysFor` path — so fixing an adapter improves all history, not just new visits. `backfillWorks` is the incremental subset (unattributed only, per #6).

## IPC channels (renderer ↔ main)

`src/preload/index.ts` imports from `src/shared/ipc-routes.ts` the route table: each entry maps a public API `name` (e.g. `getRecordsPage`, `getStatistics`, `toggleRecordPin`, `addToWatchlist`/`removeFromWatchlist`, `triggerAgentAnalysis`, `agentApproveActions`/`agentDismissActions`, `backfillWorks`/`reparseWorks`) to an `域:动作` IPC `channel` registered by `src/main/ipc/register.ts`. `test/ipc-contract.test.js` asserts the two lists match in both directions. `transport.ts` checks senders before parsing arguments via `validation.ts` and encodes errors for preload. Domain handlers share this transport. Agent entry points live in `src/modules/agent/conversations.ts` and `src/modules/agent/approvals.ts`. Both use `src/modules/agent/tools/runner.ts` for gateway and library tools. `src/main/ipc/dispatcher.ts` remains a compatibility export.

## Design system

`DESIGN.md` is authoritative. All UI must follow:

- **Colors** (CSS vars): `--background:#000`, `--foreground:#fff`, `--muted:#1a1a1a`, `--muted-fg:#767d88`, `--border:#27272a`
- **Zero shadows** — no `box-shadow` anywhere
- **No gradients** in the interface
- **Typography**: single sans-serif (Inter/system-ui), JetBrains Mono for data values only; tight line-heights (1.0–1.4), negative letter-spacing on headings
- **Radius**: 4px (buttons), 8px (cards/containers), no pill shapes
- **Buttons**: transparent background, thin border, Cool Slate text; no filled backgrounds

**UI 全部是 Tailwind 工具类 + 真 shadcn/ui**：

- `src/renderer/styles.css` 只剩：`@import "tailwindcss"`、设计令牌 `:root`、`@theme inline`（把 shadcn 的 `--color-*` 映射到 DESIGN.md 的令牌，阴影变量置空）、一条 base 规则（裸 `border` 统一成 `--color-border`）。**不要再往里加语义类**。
- `src/renderer/styles.ts` 是**样式的唯一入口**：跨文件复用的工具类串都在这里命名（`S.dataItem` / `S.panelTitle` / `S.formInput` …），`.tsx` 用 `className={cn(S.dataItem, …)}`；只出现一次的工具类直接写在组件里。
- 组件来自官方 registry（`npx shadcn@latest add`，配置在根目录 `components.json`，落在 `src/renderer/components/ui/`），已删掉 `shadow-*` / `ring-*` / `dark:` 变体（零阴影、只有暗色）。在用的：`Button`（一律 `variant="outline"`，危险操作 `destructive`）、`Input`、`Card`、`Badge`、`Select`、`Switch`、`Textarea`、`Separator`、`Label`。药丸形（`rounded-full`）已按设计系统改成 4px。

**测试/脚本依赖的 class 名是契约**，工具类化之后必须保留在 `className` 开头：`.star`（含 `.on`）、`.nav-item`、`.date-group-header`、`.bookmark-item`、`.data-item`、`.rec-checkbox`、`.item-body`、`.item-title`、`.item-meta`、`.item-url`、`.badge`，以及面板上的 `active`。改这些等于改测试契约。

`src/renderer/styles.css` owns the renderer's CSS variable block. The renderer is React 19 + TypeScript: `src/renderer/main.tsx` mounts it, `src/renderer/store.ts` holds the Zustand stores (browser state + UI state), `src/renderer/api.ts` re-exports IPC types and helpers from `src/renderer/api/` and TanStack Query hooks from `src/renderer/features/*/queries.ts`. Keep feature components and local state in their feature directory. Settings sections stay mounted while hidden to preserve drafts. Typechecking verifies that ElectronAPI keys match src/shared/ipc-routes.ts. The main process's `data-update` broadcast is the only refresh signal — it invalidates the affected query keys.

## Key gotchas

- 数据库驱动是 `better-sqlite3`（原生模块，N-API，node 与 Electron 同一份二进制；自带 FTS5）。写立刻落盘，没有「内存库 + 整份导出 + 原子 rename」那一套；坏库仍然挪到旁边留档
- The Electron app is single-instance locked (`requestSingleInstanceLock`)

## Agent skills

### Issue tracker

Issues live in the repo's GitHub Issues, accessed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles map to the default label strings — `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context. Read `CONTEXT.md` at the repo root, plus ADRs in `docs/adr/`. See `docs/agents/domain.md`.
