# 新标签页（new tab）计划

## 这版要改什么

空白标签页现在是黑的。从这一版起，空白标签页显示一排磁贴：最近高频访问的登记站点，点一下就在当前标签页打开。

磁贴上方加了一个搜索框，可以在 Yandex、Google、Bing 之间切换。

## 你的三个决定（已实现）

1. 只放登记站点，且只放最近高频的。没访问过的站点不上榜，所以新装的第一屏是空的。
2. 备注名和域名都显示。
3. 保留站点颜色点。

## 已经量过的事实

用真实 Electron 跑构建产物量的，不是推断。

- 空白标签页下，工具栏下面那块区域属于外壳渲染层，站点视图是隐藏的（`site-page.js` 的 `layout()` 只在 `getURL()` 非空时显示视图）。
- 点那块区域，事件落到外壳渲染层（探针按钮被点中）。
- 点「+」开新标签页后，地址框仍然有焦点，隐藏的站点视图不抢焦点。
- 工具栏高 116px，窗口高 680px 时外壳渲染层有 564px 可用。

所以新标签页放在渲染层做，不需要动内核。

## 搜索

- 三个引擎在 `ui/components/newtab-model.ts` 的 `SEARCH_ENGINES` 里，各一行。默认是 Yandex。
- `searchUrl(engineId, query)` 是纯函数，拼地址并转义，空词返回空串。
- 引擎选择记在 `localStorage` 的 `newtab.searchEngine`。
- 切换入口是输入框右端的引擎标（shadcn Select），点开是三家引擎，标是内联 SVG 的品牌色字母徽标。不拉各家的 favicon，免得每开一次新标签页就向三家公司报一次 IP。
- 搜索走 `api.navigateBrowser(url)`，和地址栏是同一条路。

## 不做什么

- 不动 `site-page.js` 与 `main.js`。不在站点视图里加载任何页面，不注册新协议。
- 不加新的 IPC、新的表、新的查询。数据来自已有的 `useWatchlist()` 与 `getRecordsPage()`。
- 不放书签。书签只在地址框的星和书签栏里。
- 不在页面中间再放一个地址输入框。地址栏已经是唯一的入口。
- 搜索不经过 Agent，不写进访问记录以外的地方，不做联想与历史。
- 不做拖拽排序、不做「最常访问」统计。

## 数据形状

```ts
interface NewTabTile {
  key: string;   // 去重键：登记站点的域名
  host: string;  // 磁贴第二行
  label: string; // 磁贴第一行：登记时的备注名，没写就用域名
  color: string; // 登记时选的站点颜色
  url: string;   // https://host/
}
```

`newTabTiles(watchlist, records, limit)` 是一个纯函数，住在 `ui/components/newtab-tiles.ts`，不依赖 React 与 IPC。一条访问归到哪个登记站点，用 `shared/site-match.js` 的 `matchSite`，也就是全项目唯一的那条规则。

## 落地顺序

一个 PR，一个单元。改动小到不需要拆阶段。

### PR 1　空白标签页显示磁贴

- [x] 依赖：无。
- [x] 改的文件
  - `ui/components/newtab-model.ts`（新文件：数据形状 + 磁贴排序 + 搜索地址）
  - `ui/components/newtab-model.test.ts`（新文件：纯函数的单元测试）
  - `ui/components/newtab.tsx`（新文件：组件）
  - `ui/main.tsx`（挂一行）
  - `vitest.config.ts`（`include` 加 `ui/**/*.test.ts`）
  - `test/smoke.electron.js`（加一段断言）
- [x] 做的改动
  - 组件在 `mode === "browser"` 且当前标签页 `url === ""` 时渲染，否则返回 `null`。
  - 容器 `id="newtab"`，每块磁贴的 class 以 `newtab-tile` 开头（测试按它找）。
  - 点磁贴调 `api.navigateBrowser(tile.url)`，走现有的导航路径。
- [x] 你会看到
  - 开 app 或点「+」，工具栏下面是一排磁贴，每块是颜色点、备注名、域名。
  - 点一块，那一页在当前标签页打开，磁贴消失。
  - 打开设置，磁贴消失。切到另一个空白标签页，磁贴又出现。
- [x] 验证
  - 单元：`npm run test:unit` 里 `newTabTiles` 的排序、子域归并、上限三个用例，`searchUrl` 的转义、默认引擎、空词三个用例。
  - 实机：`npm run test:smoke` 里加的断言。冒烟库里 B站 2 次、电视猫 1 次、冒烟站点页 0 次，空白标签页上依次是 B站 和 电视猫。在新标签页里搜一个词，当前标签页跳到所选引擎的结果页，做完关掉那个标签页。
  - 性能：n/a。列表上限 12 条，没有新的数据通路，没有可测的回归。
