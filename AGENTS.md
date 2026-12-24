# Acuminata

Electron desktop app for tracking and analyzing visits to registered sites.

## Project layout

| Directory      | What                                                                             | Tech                                           |
| -------------- | -------------------------------------------------------------------------------- | ---------------------------------------------- |
| `/` (root)     | Electron desktop app                                                             | Node.js, sql.js                                |
| `ui/`          | Desktop renderer                                                                 | React 19 + TypeScript, Zustand, TanStack Query |
| `shared/`      | Dual-mode view models (`require` in node, global via `<script>` in the renderer) | vanilla JS                                     |
| `agent/`       | AI agent modules                                                                 | Node.js (imported by main.js)                  |
| `agent/store/` | Domain stores behind `RecordStore` (each owns its schema)                        | Node.js, sql.js                                |
| `locales/`     | i18n JSON                                                                        | zh-CN only currently                           |

## Commands

```
# Desktop
npm start          # build + launch (electron-vite preview)
npm run dev        # dev server + HMR (electron-vite dev)
npm run build      # build main/preload/renderer into out/
npm run typecheck  # tsc --noEmit (domain + main + preload + shared)
npm test           # run agent/*.test.js + test/*.test.js (no Electron needed)
npm run test:smoke # Electron smoke test: hidden window, real preload + renderer, temp DB
```

## Architecture

**Build: electron-vite** (docs/adr/0018-modern-toolchain.md). `out/main`, `out/preload`, `out/renderer`. Resource paths are resolved against `app.getAppPath()`, never `__dirname` — the bundle moves `__dirname` to `out/main` and the relative depth changes (the smoke test sets `ACUMINATE_APP_ROOT` because `electron test/smoke.electron.js` makes `getAppPath()` the `test/` dir).

**Electron app is the source of truth.** It stores data in SQLite (via `sql.js`). DB path: `app.getPath("userData")/tracker.db`, overridable with `ACUMINATA_DB_PATH` (used by `npm run test:smoke` to avoid the real DB). The DB auto-saves with 1s debounce, flushed on quit.

```
Site page (site-page.js) → Electron (main.js) → SQLite
                                  ↓
                        broadcast to renderer (ui/)
```

**Capture has one path.** `site-page.js` hosts registered sites in an app-owned window with a persistent partition. It injects `shared/page-collect.js`'s `collectPage` after navigation and passes the page signature (`pageSignature`) and adapter fields (`pageFields`) to `recordIncomingVisit`. `shared/site-match.js` decides whether the URL belongs to a registered site. Unregistered sites produce no visit.

The desktop alone decides which adapter claims the page (`detectBySignature`), so a MacCMS site gets a content-code identity key even when the user wrote no regex. `agent/adapter.test.js` and `agent/maccms-signature.e2e.test.js` run that same injected function against real page fixtures.

**Capabilities are the unit; adapters call them.** `agent/capabilities.ts` is the registry — the "our OpenAPI" a package may call: `adFilter` (site-page ads), `playerTakeover` (native player), `rating` (a star control in the app's own toolbar; the stars land on that visit's `records.rating`), `linkStatus` (marks the page's own links 已看/未看 + rating, compared by the same **same-group same-path** key the write path dedups on). A `.ata` package binds capabilities to sites by domain and is loaded from the settings page (`adapters:load`); the legacy platform adapter (`.json`, signature-detected) still works for parsing only. Capabilities are granted by `.ata` packages alone, because a signature can show up on any site and the app cannot know which site would call them. The legacy `ads` / `playback` blocks are no longer translated into capability calls. Capability calls are data — a package never runs code (ADR-0003, ADR-0016, `docs/ata.md`).

## Data model (SQLite)

Tables: `records`, `works`, `work_keys`, `watchlist`, `settings`, `candidates`, `recommendations`.

`candidates` is the pool of entries scraped from adapter-declared list pages (`list`), and `recommendations` is the ranked, reasoned output — two tables because the pool is raw and unranked (ADR-0005). `agent/store/candidates.ts` owns it; `agent/adapter.ts`'s `listFetchTargets` / `isListPageUrl` decide which list pages are fetched and which URLs are list pages (dropped, not recorded as a visit). Scraping happens in a hidden `BrowserWindow` in `main.js` (`candidates:fetch`, user-clicked), running `shared/page-collect.js`'s `collectListEntries` — the same self-contained collect rules used for visits.

`records` is a **visit event**; `works` is the content itself, fused across sites. `work_keys` holds one or more identity keys per work (content code / cover hash / normalized title / synopsis fingerprint) — any single match merges. Daily +1 scoring lives on `works`, so the same work watched on two sites accumulates into one score.

Key columns in `records`: `id`, `url`, `title`, `domain`, `site` (adapters' declared mirror group's canonical domain, so mirrors are one source), `matchedRule`, `tabId`, `timestamp`, `pinned`, `score`, `rating` (the user's own 1–5 stars on that visit; 0 = unrated, kept apart from `score`, which the daily +1 rule owns), `workId`, `createdAt`, `updatedAt`. `pageSignature` (JSON) and `pageFields` (JSON) persist what the site page saw. They are the pure input to `parse`, so re-running parsing needs no re-fetch.

Deduplication: same URL + same tabId within 60s is ignored.

The **visit write path** is one call, `RecordStore.recordVisit(incoming)` — 列表页丢弃 → 闸门 → 身份键 → 同组同路径去重 → 当日计分 → 作品归属 → 落库, so the call order is testable. `RecordStore` (`agent/record-store.ts`) is the composition root and stable facade: it owns the SQLite handle and lifecycle, and forwards to the domain stores in `agent/store/` — `settings`, `sites`, `works`, `visits`, `candidates`, `agent`, `recommendations` — whose tables are declared once in `agent/store/schema.ts` (Drizzle) and created by the migrations in `drizzle/` — regenerate with `npx drizzle-kit generate` after changing the schema. Settings, sites and agent-memory are testable with that schema alone; works reads `records` and visits reads sites + works, so those take their collaborators as dependencies. `main.js` calls `recordVisit` once per reported visit and only adds the adapter-health broadcast when the visit produced no record broadcast (drop / ignore); the visit's own broadcast (record + affected work row + stats + health) comes from `Visits._emitVisit`, and the renderer patches only the affected rows from it instead of re-pulling stats / works page / health / detail. Every server→client domain broadcast goes through `toClientMessage` (`agent/broadcast.ts`) so each event carries the named field its client reads (`watchlist` / `record` / `enabled` / `health`). Callers never pass a dedup callback. The agent's `add_record` tool goes through the same call via `getAgentWriteStore().recordVisit` — there is no second implementation of the attribution channel. Removing visits (single, batch, or all) sweeps works left with none, so no orphan work score survives; moving a visit off its work on a re-visit sweeps it too. Within it: same-path URLs across different domains in the same watchlist group are treated as duplicates, and daily re-visits auto-pin records with score increment (max 1/day). Identity keys and the pure rules live in `agent/identity.ts` / `agent/cluster.ts`. `WorkStore.reparseWorks()` (IPC `works:reparse`, UI "重新解析历史") clears the derived work rows (`workId` / `works` / `work_keys` / `work_ambiguities`) and re-attributes **every** stored visit through the same `identityKeysFor` path — so fixing an adapter improves all history, not just new visits. `backfillWorks` is the incremental subset (unattributed only, per #6).

## IPC channels (renderer ↔ main)

`preload.js` holds the route table: each entry maps a public API `name` (e.g. `getRecordsPage`, `getStatistics`, `toggleRecordPin`, `addToWatchlist`/`removeFromWatchlist`, `triggerAgentAnalysis`, `agentApproveActions`/`agentDismissActions`, `backfillWorks`/`reparseWorks`) to an `域:动作` IPC `channel` registered by `agent/ipc-dispatcher.ts`. `test/ipc-contract.test.js` asserts the two lists match in both directions.

## Design system

`DESIGN.md` is authoritative. All UI must follow:

- **Colors** (CSS vars): `--background:#000`, `--foreground:#fff`, `--muted:#1a1a1a`, `--muted-fg:#767d88`, `--border:#27272a`
- **Zero shadows** — no `box-shadow` anywhere
- **No gradients** in the interface
- **Typography**: single sans-serif (Inter/system-ui), JetBrains Mono for data values only; tight line-heights (1.0–1.4), negative letter-spacing on headings
- **Radius**: 4px (buttons), 8px (cards/containers), no pill shapes
- **Buttons**: transparent background, thin border, Cool Slate text; no filled backgrounds

**UI 全部是 Tailwind 工具类 + 真 shadcn/ui**：

- `ui/styles.css` 只剩：`@import "tailwindcss"`、设计令牌 `:root`、`@theme inline`（把 shadcn 的 `--color-*` 映射到 DESIGN.md 的令牌，阴影变量置空）、一条 base 规则（裸 `border` 统一成 `--color-border`）。**不要再往里加语义类**。
- `ui/styles.ts` 是**样式的唯一入口**：跨文件复用的工具类串都在这里命名（`S.dataItem` / `S.panelTitle` / `S.formInput` …），`.tsx` 用 `className={cn(S.dataItem, …)}`；只出现一次的工具类直接写在组件里。
- 组件来自官方 registry（`npx shadcn@latest add`，配置在根目录 `components.json`，落在 `ui/components/ui/`），已删掉 `shadow-*` / `ring-*` / `dark:` 变体（零阴影、只有暗色）。在用的：`Button`（一律 `variant="outline"`，危险操作 `destructive`）、`Input`、`Card`、`Badge`、`Select`、`Switch`、`Textarea`、`Separator`、`Label`。药丸形（`rounded-full`）已按设计系统改成 4px。

**测试/脚本依赖的 class 名是契约**，工具类化之后必须保留在 `className` 开头：`.star`（含 `.on`）、`.nav-item`、`.date-group-header`、`.bookmark-item`、`.data-item`、`.rec-checkbox`、`.item-body`、`.item-title`、`.item-meta`、`.item-url`、`.badge`，以及面板上的 `active`。改这些等于改测试契约。

`ui/styles.css` owns the renderer's CSS variable block. The renderer is React 19 + TypeScript: `ui/main.tsx` mounts it, `ui/store.ts` holds the Zustand stores (browser state + UI state), `ui/api.ts` holds the typed IPC facade and the TanStack Query hooks. The main process's `data-update` broadcast is the only refresh signal — it invalidates the affected query keys.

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
