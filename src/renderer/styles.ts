// 渲染层样式的**唯一入口**：所有跨文件复用的 Tailwind 工具类串都在这里命名。
//
// 为什么要有这个文件：工具类化之后，同样的 20 个类在五个面板里各写一遍，
// 改视觉要全文搜索。这里把重复的串命名成常量，`.tsx` 只写 `className={cn(S.dataItem, …)}`。
// 单次使用的工具类仍然直接写在组件里——不要为了「统一」把一次性的东西也搬进来。
//
// 约定：
//   · 只放 Tailwind 工具类，不放语义 CSS（语义 CSS 已全部删除，见 styles.css）。
//   · 测试/脚本依赖的标记 class（star / nav-item / data-item / badge …）写在串的开头，
//     它们是契约（见 AGENTS.md「Design system」）。

/** 面板标题（h2）。 */
export const panelTitle = "text-[26px] font-medium leading-tight tracking-tight mb-6";

/** 面板里的次级标题（设置分区、卡片小标题）。 */
export const sectionTitle = "text-sm font-medium tracking-[0.35px] border-b border-border pb-2";

export const sectionDesc = "text-[13px] text-silver";

/** 面板顶部：标题 + 右侧动作。 */
export const panelHeader = "flex items-center justify-between gap-2 flex-wrap mb-6 [&_h2]:mb-0";

/** 列表容器（作品、访问、候选、下载、书签、授权、审计）。 */
export const emptyState =
  "flex flex-col gap-2 items-center justify-center px-5 py-12 text-center text-[13px] text-silver";
export const dataList = "border border-border rounded-lg bg-surface [&>*:last-child]:border-b-0";

/** 列表里的一行（可点开）。 */
export const dataItem =
  "data-item flex items-center py-3.5 px-5 border-b border-border transition-colors cursor-pointer gap-3.5 hover:bg-muted";

/** 列表里的一行（不可点开：下载、书签、授权、审计）。 */
export const dataRow = "flex items-center gap-3 py-3.5 px-5 border-b border-border";

export const dataMain = "flex-1 min-w-0 truncate text-left cursor-pointer hover:text-iris";
export const dataSub = "truncate max-w-[45%] text-xs text-silver";

export const itemBody = "item-body flex-1 min-w-0";
export const itemTitle =
  "item-title font-normal text-sm whitespace-nowrap overflow-hidden text-ellipsis mb-0.5";
export const itemMeta = "item-meta flex items-center gap-2 text-[11px] text-silver";
export const itemUrl =
  "item-url font-mono opacity-50 overflow-hidden text-ellipsis whitespace-nowrap max-w-[300px]";
export const itemActions = "flex items-center gap-3";

/** 按日期分组的表头。 */
export const dateGroupHeader =
  "date-group-header py-3 px-5 bg-muted text-[11px] font-medium text-silver font-mono border-b border-border";

/** 站点色徽标 / 计数徽标（配合 shadcn Badge 用）。 */
export const badge = "badge text-[10px] font-mono text-silver";

/** 列表行的多选框（保持原生 input：冒烟按它的 HTML 形状断言）。 */
export const recCheckbox =
  "rec-checkbox appearance-none w-4 h-4 border border-border rounded bg-black cursor-pointer grid place-content-center shrink-0 checked:bg-primary checked:border-primary checked:before:content-['✔'] checked:before:text-black checked:before:text-[10px]";

export const favicon = "w-4 h-4 rounded shrink-0 mt-0.5";

/** 筛选条与筛选片。 */
export const filterBar = "flex gap-2 overflow-x-auto pb-2 mb-4 [&::-webkit-scrollbar]:h-0";
export const filterChip =
  "py-1 px-3 rounded border border-border text-[11px] cursor-pointer text-silver bg-transparent whitespace-nowrap font-normal";
export const filterChipActive = "text-iris border-iris/60 bg-transparent";

/** 筛选下拉（shadcn Select 的触发器）：与筛选片同一套尺寸与配色。 */
export const filterSelect =
  "h-8 w-auto gap-2 border border-border rounded bg-transparent text-silver text-xs px-2.5 hover:text-foreground";

export const toolbar = "flex gap-3 flex-wrap mb-5 items-center";
export const searchInput =
  "flex-1 bg-black border border-border rounded-lg py-2 px-3.5 text-white outline-none text-[13px] focus:border-muted-foreground";

/** 表单：设置页的输入行。 */
export const formRow = "flex gap-3 flex-wrap";
export const formInput =
  "bg-black border border-border rounded-lg py-2 px-3 text-white outline-none text-[13px] font-mono flex-1 min-w-[120px]";

/** 评分星（工具栏与面板共用）。 */
export const star =
  "star bg-transparent border-0 py-0 px-px text-sm leading-none text-silver cursor-pointer";
export const starOn = "on text-warning";

export const scoreGroup = "flex items-center bg-muted rounded-md p-0.5";
export const scoreBtn = "bg-transparent border-0 text-silver cursor-pointer py-0 px-1.5 text-sm";
export const scoreVal = "min-w-6 text-center font-mono text-[11px] text-silver";

/** 钉住按钮（历史与作品行）。 */
export const pinBtn =
  "py-1 px-2.5 rounded-md border border-border text-[11px] font-semibold font-mono cursor-pointer text-silver transition-colors";
export const pinBtnOn = "border-warning text-warning bg-warning/10";

/** 指标卡里的标题与数值。 */
export const metricTitle =
  "text-[13px] text-silver font-normal tracking-[-0.16px] flex items-center justify-between";
export const metricValue = "text-[28px] font-normal leading-none tracking-[-0.5px] mt-2 font-mono";
export const metricsGrid = "grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4 mb-8";

/** Agent 控制台。 */
export const consoleBox =
  "bg-[#050505] p-4 h-[240px] overflow-y-auto font-mono flex flex-col [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-border [&::-webkit-scrollbar-thumb]:rounded-[3px]";
export const commandBar = "flex items-center border-t border-border bg-[#0a0a0a] py-2.5 px-4";
export const commandPrompt = "text-[#10b981] font-mono font-semibold mr-3";
export const commandInput =
  "flex-1 bg-transparent border-none text-white font-mono text-[13px] outline-none placeholder:text-[#3f3f46]";

/** 侧栏。 */
export const sidebar = "w-44 lg:w-48 shrink-0 border-r flex flex-col bg-chrome [color-scheme:dark]";
export const navItem =
  "nav-item flex items-center gap-2.5 w-full h-[29px] [@media(min-height:740px)]:h-8 shrink-0 px-2.5 border border-transparent rounded cursor-pointer text-silver text-[13px] whitespace-nowrap leading-none transition-colors hover:text-foreground hover:border-border focus-visible:outline-1 focus-visible:outline-iris [&_svg]:shrink-0";
export const navItemActive = "text-iris border-iris/40 font-medium";

export const tabPanel =
  "hidden w-full max-w-[1280px] mx-auto p-6 lg:p-10 h-full min-h-0 overflow-y-auto [scrollbar-width:thin]";
export const tabPanelActive = "active block";
/** 标题和筛选区常驻，只滚动面板内部的内容。 */
export const fixedHeaderPanel = "p-0 lg:p-0 overflow-y-hidden";
export const settingsScroll =
  "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 md:px-6 [scrollbar-width:thin]";
export const settingsField = "flex min-w-0 flex-col gap-1.5 text-xs text-silver";

export const chrome = "h-[116px] flex-none bg-chrome text-silver";
export const tabStrip =
  "h-10 flex items-center gap-1 pl-2 pr-[146px] bg-black [-webkit-app-region:drag]";
export const tabList =
  "min-w-0 flex gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [-webkit-app-region:no-drag]";
export const tab =
  "group shrink w-[206px] min-w-[112px] max-w-[206px] h-8 flex items-center border border-transparent rounded text-silver hover:border-border";
export const tabActive = "text-foreground bg-[#1b1d25] border-[#30323b]";
export const tabButton =
  "flex items-center gap-2 flex-1 min-w-0 h-full pl-2.5 pr-1 bg-transparent text-xs text-left cursor-pointer";
export const tabClose =
  "size-6 mr-1 rounded flex-none grid place-items-center text-silver cursor-pointer hover:text-foreground hover:border-border border border-transparent";
export const toolbarRow = "h-12 flex items-center gap-0.5 px-2";
export const addressForm = "flex-1 min-w-0 flex mx-2";
export const addressInput =
  "w-full h-[34px] pl-9 pr-10 border border-border rounded-lg outline-none bg-[#17181e] text-foreground text-[13px] placeholder:text-[#959bab] focus:border-iris/55 transition-colors";
export const iconButton =
  "[-webkit-app-region:no-drag] size-8 p-0 border-transparent text-silver hover:border-border hover:text-iris disabled:opacity-30 disabled:cursor-default";
export const textButton = "w-auto px-2.5";
export const bookmarkBar =
  "h-7 flex items-center gap-1 px-3 pb-1 border-b border-border overflow-x-auto [scrollbar-width:none]";
export const barAction =
  "h-[22px] border-transparent font-normal gap-1.5 hover:border-border hover:text-iris";
export const barDivider = "mx-1 h-3 w-px shrink-0 bg-border";
export const bookmarkItem =
  "bookmark-item inline-flex items-center gap-1.5 shrink-0 max-w-44 h-[22px] px-1.5 border border-transparent hover:border-border rounded bg-transparent text-silver text-xs leading-none whitespace-nowrap cursor-pointer hover:text-foreground";
export const errorText =
  "max-w-60 overflow-hidden text-ellipsis whitespace-nowrap text-destructive text-[11px]";
export const workspace = "flex-1 min-h-0 flex";
export const mainContent = "flex-1 flex flex-col overflow-hidden relative [color-scheme:dark]";

/** Toast。 */
export const toast =
  "fixed bottom-6 right-6 py-3 px-5 bg-muted border border-border rounded-lg text-[13px] translate-y-[100px] transition-transform duration-300 z-[100]";
export const toastShown = "translate-y-0";
