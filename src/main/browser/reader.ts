import type { Dialog, BrowserWindow } from "electron";
import { canSavePage } from "../../shared/tab-workspace.ts";
import type { ReadingSnapshot } from "../../shared/reading-list.ts";

// 此函数在隔离世界运行，不采集表单、侧栏、隐藏元素或 iframe，不返回 HTML。
function extractArticle() {
  const root = document.querySelector("article,main,[role=main]") || document.body;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const lines: string[] = [];
  let previous: Element | null = null;
  let size = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const parent = node.parentElement;
    if (!parent || !node.nodeValue?.trim()) continue;
    if (
      parent.closest(
        "script,style,template,noscript,nav,footer,aside,button,form,input,textarea,select,[contenteditable],[role=textbox],[hidden],[aria-hidden=true]",
      )
    )
      continue;
    if (!parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const block = parent.closest("p,h1,h2,h3,h4,h5,h6,li,pre,blockquote,div,tr,section") || root;
    const text = node.nodeValue.trim().replace(/\s+/g, " ");
    size += text.length + (previous === block ? 1 : previous ? 2 : 0);
    if (previous === block) lines[lines.length - 1] += " " + text;
    else lines.push(text);
    previous = block;
    if (size > 60000) break;
  }
  const text = lines
    .join("\n\n")
    .slice(0, 60000)
    .replace(/[\uD800-\uDBFF]$/, "");
  return { text, truncated: size > 60000 };
}

async function readBody(tab) {
  return tab.contents.executeJavaScriptInIsolatedWorld(108, [
    { code: "(" + extractArticle.toString() + ")()" },
  ]);
}

// 只允许用户主动保存当前文档。复用阅读模式的原文，译文和表单不随之保存。
export async function readingSnapshot(
  tab,
  expectedUrl: string,
  current: () => boolean,
): Promise<ReadingSnapshot> {
  const generation = tab.readerGeneration;
  const valid = () =>
    current() && generation === tab.readerGeneration && tab.contents.getURL() === expectedUrl;
  if (
    !valid() ||
    !canSavePage(expectedUrl) ||
    expectedUrl.length > 8192 ||
    tab.pdf?.url === expectedUrl
  )
    throw new Error("请选择可阅读的网页");
  const article = tab.reader || (await readBody(tab));
  if (!valid()) throw new Error("网页已切换，未保存正文");
  if (!article?.text?.trim()) throw new Error("未找到可保存的正文，请等待网页加载完成");
  return {
    url: expectedUrl,
    title: tab.contents.getTitle() || new URL(expectedUrl).hostname,
    body: article.text,
    truncated: !!article.truncated,
  };
}

function chunks(text: string) {
  const parts: string[] = [];
  while (text.length > 1200) {
    const sample = text.slice(0, 1200);
    const boundary = Math.max(
      sample.lastIndexOf("\n"),
      sample.lastIndexOf("。"),
      sample.lastIndexOf(". "),
      sample.lastIndexOf(" "),
    );
    const cut = boundary >= 600 ? boundary + 1 : /[\uD800-\uDBFF]$/.test(sample) ? 1199 : 1200;
    parts.push(text.slice(0, cut));
    text = text.slice(cut);
  }
  if (text) parts.push(text);
  return parts;
}

export function stopReading(tab) {
  // 同一文档加载完成会触发一次采集，不能因此丢弃正在提取的正文。
  tab.readerGeneration = (tab.readerGeneration ?? 0) + 1;
  tab.translation?.abort();
  tab.translation = null;
  tab.reader = null;
}

export function createReader(host: BrowserWindow, dialog: Dialog, getConfig, activeTab, notify) {
  return async function reader(tab, action) {
    const generation = tab.readerGeneration;
    const current = () =>
      activeTab() === tab && !tab.contents.isDestroyed() && tab.readerGeneration === generation;
    if (!current()) return;
    if (action.type === "closeReader" || (action.type === "reader" && tab.reader)) {
      stopReading(tab);
      notify();
      tab.contents.focus();
      return;
    }
    if (action.type === "reader") {
      if (!/^https?:\/\//.test(tab.contents.getURL())) throw new Error("请先打开网页");
      const article = await readBody(tab);
      if (!current() || tab.reader) return;
      if (!article?.text) throw new Error("未找到可阅读的正文");
      tab.reader = article;
      notify();
      host.webContents.focus();
      return;
    }
    const article = tab.reader;
    if (!article) return;
    if (action.type === "cancelTranslation") {
      tab.translation?.abort();
      tab.translation = null;
      article.pending = false;
      notify();
      return;
    }
    if (!getConfig || article.pending) return;
    const config = getConfig();
    if (!config?.model || !URL.canParse(config.endpoint))
      throw new Error("请先在设置中配置 AI 服务地址和模型");
    const endpoint = new URL(config.endpoint);
    if (
      endpoint.username ||
      endpoint.password ||
      (endpoint.protocol !== "https:" &&
        !(
          endpoint.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)
        ))
    )
      throw new Error("翻译只支持 HTTPS 或本机模型地址");
    const controller = new AbortController();
    tab.translation = controller;
    const valid = () => current() && tab.reader === article && !controller.signal.aborted;
    article.pending = true;
    article.error = "";
    notify();
    try {
      const { response } = await dialog.showMessageBox(host, {
        type: "question",
        message: "将阅读视图正文发送到翻译服务？",
        detail: `${endpoint.origin} · ${config.model}\n将分段发送 ${article.text.length} 个字符，翻译为${action.language}。请确认正文中没有敏感信息。`,
        buttons: ["取消", "发送并翻译"],
        defaultId: 0,
        cancelId: 0,
      });
      if (!valid() || response !== 1) return;
      article.language = action.language;
      article.translated = "";
      for (const text of chunks(article.text)) {
        if (!valid()) return;
        const result = await config.translate(text, action.language, controller.signal);
        if (!valid()) return;
        article.translated += (article.translated ? "\n\n" : "") + result;
        notify();
      }
    } catch {
      if (valid()) article.error = "翻译失败，请检查模型配置与网络后重试";
    } finally {
      if (tab.translation === controller) {
        tab.translation = null;
        article.pending = false;
        if (tab.reader === article) notify();
      }
    }
  };
}
