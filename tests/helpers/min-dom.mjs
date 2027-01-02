import { appendMarkup, matchesSelector } from "./min-dom-markup.mjs";

class NodeBase {
  constructor(nodeType, nodeName) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.childNodes = [];
    this.parentNode = null;
    this.ownerDocument = null;
    this.nodeValue = null;
    this.listeners = new Map();
  }

  addEventListener(type, listener, options = false) {
    const list = this.listeners.get(type) ?? [];
    list.push({ listener, capture: isCapture(options) });
    this.listeners.set(type, list);
  }

  removeEventListener(type, listener, options = false) {
    const capture = isCapture(options);
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(type, list.filter((item) => item.listener !== listener || item.capture !== capture));
  }

  get firstChild() {
    return this.childNodes[0] ?? null;
  }

  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get nextSibling() {
    const siblings = this.parentNode?.childNodes ?? [];
    const index = siblings.indexOf(this);
    return index >= 0 ? siblings[index + 1] ?? null : null;
  }

  get previousSibling() {
    const siblings = this.parentNode?.childNodes ?? [];
    const index = siblings.indexOf(this);
    return index > 0 ? siblings[index - 1] : null;
  }

  get textContent() {
    if (this.nodeType === 3 || this.nodeType === 8) return this.nodeValue ?? "";
    return this.childNodes.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this.childNodes = [];
    if (value) this.appendChild(this.ownerDocument.createTextNode(String(value)));
  }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  append(...children) {
    for (const child of children) this.appendChild(child);
  }

  insertBefore(child, reference) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const index = reference ? this.childNodes.indexOf(reference) : -1;
    if (index < 0) this.childNodes.push(child);
    else this.childNodes.splice(index, 0, child);
    return child;
  }

  removeChild(child) {
    const index = this.childNodes.indexOf(child);
    if (index < 0) throw new Error("not a child");
    this.childNodes.splice(index, 1);
    const { ownerDocument } = this;
    if (ownerDocument?.activeElement && child.contains(ownerDocument.activeElement)) ownerDocument.activeElement = ownerDocument.body;
    child.parentNode = null;
    return child;
  }

  contains(node) {
    let current = node;
    while (current) {
      if (current === this) return true;
      current = current.parentNode;
    }
    return false;
  }

  dispatchEvent(event) {
    event.target = this;
    const path = [];
    for (let node = this; node !== null; node = node.parentNode) path.push(node);
    const invoke = (node, capture) => {
      event.currentTarget = node;
      for (const item of (node.listeners.get(event.type) ?? []).slice()) {
        if (item.capture === capture) item.listener.call(node, event);
      }
    };
    for (const node of path.slice().reverse()) {
      if (event.propagationStopped) break;
      invoke(node, true);
    }
    for (const node of event.bubbles ? path : path.slice(0, 1)) {
      if (event.propagationStopped) break;
      invoke(node, false);
    }
    event.currentTarget = null;
    return !event.defaultPrevented;
  }
}

function isCapture(options) {
  return typeof options === "boolean" ? options : options?.capture === true;
}

export class MinEvent {
  constructor(type, { bubbles = false } = {}) {
    this.type = type;
    this.bubbles = bubbles;
    this.target = null;
    this.currentTarget = null;
    this.defaultPrevented = false;
    this.propagationStopped = false;
    this.timeStamp = Date.now();
  }

  preventDefault() {
    this.defaultPrevented = true;
  }

  stopPropagation() {
    this.propagationStopped = true;
  }
}

export function findAll(node, predicate, found = []) {
  for (const child of node.childNodes) {
    if (child.nodeType === 1 && predicate(child)) found.push(child);
    findAll(child, predicate, found);
  }
  return found;
}

export function textsByRole(container, role) {
  return findAll(container, (node) => node.getAttribute("role") === role).map((node) => node.textContent);
}

export function buttonsNamed(container, name) {
  return findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === name);
}

export function enterValue(element, value) {
  element.value = value;
  element.dispatchEvent(new MinEvent(element.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
}

export function byId(container, id) {
  return findAll(container, (node) => node.getAttribute("id") === id)[0];
}

class Element extends NodeBase {
  constructor(tag, ownerDocument) {
    super(1, tag.toUpperCase());
    this.ownerDocument = ownerDocument;
    this.tagName = this.nodeName;
    this.localName = tag;
    this.namespaceURI = "http://www.w3.org/1999/xhtml";
    this.attributes = new Map();
    this.writtenHtml = [];
    this.style = { setProperty() {}, removeProperty() {} };
    this.dataset = {};
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  get children() {
    return this.childNodes.filter((node) => node.nodeType === 1);
  }

  get parentElement() {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
  }

  get childElementCount() {
    return this.children.length;
  }

  get firstElementChild() {
    return this.children[0] ?? null;
  }

  set innerHTML(markup) {
    this.writtenHtml.push(String(markup));
    this.childNodes = [];
    appendMarkup(this, String(markup));
  }

  cloneNode(deep = false) {
    const copy = new this.constructor(this.localName, this.ownerDocument);
    for (const [name, value] of this.attributes) copy.setAttribute(name, value);
    if (deep) for (const child of this.childNodes) copy.appendChild(child.nodeType === 1 ? child.cloneNode(true) : new child.constructor(child.nodeValue, this.ownerDocument));
    return copy;
  }

  matches(selector) {
    return matchesSelector(this, selector);
  }

  closest(selector) {
    for (let node = this; node?.nodeType === 1; node = node.parentNode) if (node.matches(selector)) return node;
    return null;
  }

  querySelectorAll(selector) {
    return findAll(this, (node) => node.matches(selector));
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  focus() {
    if (this.matches(":disabled")) return;
    if (this.ownerDocument !== null) this.ownerDocument.activeElement = this;
  }

  get id() {
    return this.getAttribute("id") ?? "";
  }

  set id(value) {
    this.setAttribute("id", value);
  }

  scrollIntoView(options) {
    if (this.ownerDocument !== null) (this.ownerDocument.scrolledIntoView ??= []).push({ element: this, options });
  }

  remove() {
    this.parentNode?.removeChild(this);
  }
}

class OptionElement extends Element {
  #selected = false;

  get selected() {
    return this.#selected;
  }

  set selected(selected) {
    const list = selected ? this.closest("select") : null;
    for (const option of list?.options ?? []) option.#selected = false;
    this.#selected = selected;
  }

  get value() {
    return this.getAttribute("value") ?? this.textContent;
  }

  set value(value) {
    this.setAttribute("value", value);
  }
}

class SelectElement extends Element {
  #cleared = false;

  get options() {
    return findAll(this, (node) => node.tagName === "OPTION");
  }

  get value() {
    const { options } = this;
    const selected = options.find((option) => option.selected);
    return (selected ?? (this.#cleared ? undefined : options[0]))?.value ?? "";
  }

  set value(value) {
    const { options } = this;
    for (const option of options) option.selected = false;
    const chosen = options.find((option) => option.value === String(value));
    this.#cleared = chosen === undefined;
    if (chosen !== undefined) chosen.selected = true;
  }
}

const ELEMENTS = { option: OptionElement, select: SelectElement };

class Text extends NodeBase {
  constructor(value, ownerDocument) {
    super(3, "#text");
    this.ownerDocument = ownerDocument;
    this.nodeValue = value;
  }
}

class Comment extends NodeBase {
  constructor(value, ownerDocument) {
    super(8, "#comment");
    this.ownerDocument = ownerDocument;
    this.nodeValue = value;
  }
}

class DocumentNode extends NodeBase {
  constructor() {
    super(9, "#document");
    this.ownerDocument = this;
    this.documentElement = new Element("html", this);
    this.head = new Element("head", this);
    this.body = new Element("body", this);
    this.activeElement = this.body;
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }

  createElement(tag) {
    return new (ELEMENTS[tag] ?? Element)(tag, this);
  }

  get title() {
    return this.head.childNodes.find((node) => node.nodeName === "TITLE")?.textContent ?? "";
  }

  getElementById(id) {
    return byId(this.documentElement, id) ?? null;
  }

  querySelectorAll(selector) {
    return this.documentElement.querySelectorAll(selector);
  }

  querySelector(selector) {
    const headChild = /^head > ([a-z]+)$/u.exec(selector);
    if (!headChild) return this.documentElement.querySelector(selector);
    return this.head.childNodes.find((node) => node.nodeName === headChild[1].toUpperCase()) ?? null;
  }

  createElementNS(_namespace, tag) {
    return new Element(tag, this);
  }

  createTextNode(value) {
    return new Text(value, this);
  }

  createComment(value) {
    return new Comment(value, this);
  }

  createDocumentFragment() {
    const fragment = new NodeBase(11, "#document-fragment");
    fragment.ownerDocument = this;
    return fragment;
  }
}

const frames = new Map();
let lastFrame = 0;

function installFrames() {
  frames.clear();
  globalThis.requestAnimationFrame = (run) => {
    lastFrame += 1;
    frames.set(lastFrame, run);
    return lastFrame;
  };
  globalThis.cancelAnimationFrame = (frame) => { frames.delete(frame); };
}

export function runFrame(time) {
  const due = [...frames.values()];
  frames.clear();
  for (const run of due) run(time);
}

export function installMinDom() {
  const document = new DocumentNode();
  const window = {
    document,
    sessionStorage: memoryStorage(),
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle() {
      return { getPropertyValue() { return ""; } };
    },
    matchMedia(query) {
      return { media: query, matches: false, addEventListener() {}, removeEventListener() {} };
    },
    HTMLElement: Element,
    HTMLIFrameElement: class HTMLIFrameElement extends Element {},
    Element,
    Node: NodeBase,
    navigator: { userAgent: "min-dom" },
    location: { href: "http://localhost/", pathname: "/", search: "", hash: "" },
  };
  document.defaultView = window;
  globalThis.window = window;
  globalThis.document = document;
  globalThis.HTMLElement = Element;
  globalThis.Element = Element;
  globalThis.Node = NodeBase;
  globalThis.matchMedia = (query) => window.matchMedia(query);
  installFrames();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  return window;
}

function memoryStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
    clear() { values.clear(); },
    key(index) { return [...values.keys()][index] ?? null; },
    get length() { return values.size; },
  };
}
