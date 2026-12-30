// These DOM functions are serialized for execution in the site page.
/* global document, HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement */
const { isWebAddress } = require("./address");
/** 在页面里跑：取正文文本并截断。给「读页面内容」能力用（Agent 只能经网关拿到它）。 */
function readPageText(maxChars) {
  const text = (document.body && document.body.innerText) || "";
  return text.replace(/\n{3,}/g, "\n\n").slice(0, maxChars);
}

/**
 * 在页面里跑：当前页看得见的可交互元素（DOM 节点）。读清单与点击共用这一份，
 * 下标因此对得上。看不见的、和纯文字节点都不算。
 */
function interactiveElements() {
  const selector =
    "a[href], button, input, select, textarea, [role=button], [role=link], [onclick]";
  const out = [];
  for (const el of document.querySelectorAll(selector)) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const text = elementLabel(el);
    if (!text && el.tagName !== "INPUT") continue;
    out.push(el);
  }
  return out;
}

/** 在页面里跑：一个元素的可读描述。只给标签、类型、文字、地址；不给坐标、不给完整 DOM。 */
function elementLabel(el) {
  if (el.tagName === "INPUT" && !["submit", "reset", "button"].includes(el.type))
    return (el.getAttribute("aria-label") || el.placeholder || "").trim();
  return (el.innerText || el.value || el.getAttribute("aria-label") || "").trim();
}
function describeElement(el, index) {
  return {
    index,
    tag: el.tagName.toLowerCase(),
    type: el.getAttribute("type") || "",
    text: elementLabel(el).slice(0, 80),
    href: el.getAttribute("href") || "",
  };
}

/** 在页面里跑：列出可交互元素，最多 maxCount 个。 */
function readPageElements(maxCount) {
  return interactiveElements()
    .slice(0, maxCount)
    .map((el, index) => describeElement(el, index));
}

/**
 * 在页面里跑：按下标点击。清单是**此刻**重新取的，所以页面变了以后下标可能指向别的元素——
 * 返回点中的那个元素的描述，让调用方看得出点的是不是它想点的。
 */
function clickPageElement(index) {
  const list = interactiveElements();
  const el = list[index];
  if (!el) return { clicked: null, count: list.length };
  const clicked = describeElement(el, index);
  el.click();
  return { clicked, count: list.length };
}

/**
 * 在页面里跑：往下标那个元素里输入。走原生 setter 再派发 input / change，
 * 否则 React、Vue 这类受控输入框收不到变化。不提交表单（回车是另一件事）。
 * 密码框不输入。
 */
function typeIntoElement(index, text) {
  const list = interactiveElements();
  const el = list[index];
  if (!el) return { typed: null, count: list.length };
  if (el.tagName === "INPUT" && el.type === "password") {
    return { typed: null, refused: "password", count: list.length };
  }
  const proto = {
    INPUT: HTMLInputElement.prototype,
    TEXTAREA: HTMLTextAreaElement.prototype,
    SELECT: HTMLSelectElement.prototype,
  }[el.tagName];
  if (!proto) return { typed: null, refused: "not-editable", count: list.length };
  const described = describeElement(el, index);
  el.focus();
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return { typed: described, value: String(el.value).slice(0, 80), count: list.length };
}

/** 页面侧那几个函数一起注入（它们互相按名字调用），后面跟一句要执行的。 */
const PAGE_INTERACTION = [
  elementLabel,
  interactiveElements,
  describeElement,
  readPageElements,
  clickPageElement,
  typeIntoElement,
]
  .map((fn) => fn.toString())
  .join("\n");
const inPageInteraction = (body) => `(() => { ${PAGE_INTERACTION}\n return ${body}; })()`;

function createPageInteraction({ activeTab, titleFor }) {
  /**
   * 读当前标签页的正文（截断到 maxChars）。正文是「页面内容」这一档，比元数据高一档，
   * 所以只有这一条路能拿，且调用方必须是过了网关授权的 Agent。
   */
  async function readActivePageText(maxChars = 4000) {
    const tab = activeTab();
    if (!tab) return null;
    const url = tab.contents.getURL();
    if (!isWebAddress(url)) return { url, title: titleFor(tab), text: "" };
    try {
      const expr = `(${readPageText.toString()})(${Number(maxChars) || 4000})`;
      const text = await tab.contents.executeJavaScript(expr, true);
      return { url, title: titleFor(tab), text: text || "" };
    } catch (e) {
      return { url, title: titleFor(tab), text: "" };
    }
  }

  /** 读当前标签页的可交互元素清单（最多 maxCount 个）。与正文同一档闸门：只有过了网关的 Agent 能拿。 */
  async function readActivePageElements(maxCount = 100) {
    const tab = activeTab();
    if (!tab) return null;
    const url = tab.contents.getURL();
    if (!isWebAddress(url)) return { url, title: titleFor(tab), elements: [] };
    try {
      const expr = inPageInteraction(`readPageElements(${Number(maxCount) || 100})`);
      const elements = await tab.contents.executeJavaScript(expr, true);
      return { url, title: titleFor(tab), elements: elements || [] };
    } catch (e) {
      return { url, title: titleFor(tab), elements: [] };
    }
  }

  /**
   * 按下标点击当前标签页里的可交互元素。清单是此刻重新取的（与 readActivePageElements 同一份规则）。
   * 返回点中的那个元素的描述；下标越界返回 clicked: null。
   */
  async function clickActivePageElement(index) {
    const tab = activeTab();
    if (!tab) return null;
    const url = tab.contents.getURL();
    if (!isWebAddress(url)) return { url, title: titleFor(tab), clicked: null, count: 0 };
    try {
      const expr = inPageInteraction(`clickPageElement(${Number(index)})`);
      const result = await tab.contents.executeJavaScript(expr, true);
      return { url, title: titleFor(tab), ...(result || { clicked: null, count: 0 }) };
    } catch (e) {
      return { url, title: titleFor(tab), clicked: null, count: 0 };
    }
  }

  /** 往下标那个可交互元素里输入（密码框与不能输入的元素会被拒绝）。返回输入后的值。 */
  async function typeIntoActivePageElement(index, text) {
    const tab = activeTab();
    if (!tab) return null;
    const url = tab.contents.getURL();
    const empty = { url, title: titleFor(tab), typed: null, count: 0 };
    if (!isWebAddress(url)) return empty;
    try {
      const expr = inPageInteraction(
        `typeIntoElement(${Number(index)}, ${JSON.stringify(String(text))})`,
      );
      const result = await tab.contents.executeJavaScript(expr, true);
      return { url, title: titleFor(tab), ...(result || { typed: null, count: 0 }) };
    } catch (e) {
      return empty;
    }
  }

  return {
    readActivePageText,
    readActivePageElements,
    clickActivePageElement,
    typeIntoActivePageElement,
  };
}
module.exports = { createPageInteraction };
