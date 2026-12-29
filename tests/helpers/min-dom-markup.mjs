const TAG = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*(\/?)>/gu;
const ATTRIBUTE = /([\w:-]+)(?:="([^"]*)")?/gu;
const COMPOUND = /^([a-z][\w-]*)?((?:\[[\w-]+(?:="[^"]*")?\]|\.[\w-]+|:disabled)*)$/iu;
const CONDITION = /\[([\w-]+)(?:="([^"]*)")?\]|\.([\w-]+)|:disabled/gu;

export function appendMarkup(parent, markup) {
  const document = parent.ownerDocument;
  const open = [parent];
  let read = 0;
  const appendText = (end) => {
    const text = markup.slice(read, end);
    if (text) open.at(-1).appendChild(document.createTextNode(text));
  };
  for (const match of markup.matchAll(TAG)) {
    const [whole, closing, name, attributes, selfClosing] = match;
    appendText(match.index);
    read = match.index + whole.length;
    if (closing) {
      const closed = open.pop();
      if (closed.localName !== name) throw new Error(`min-dom: </${name}> が <${closed.localName}> を閉じている`);
      continue;
    }
    const element = document.createElement(name);
    for (const [, key, value = ""] of attributes.matchAll(ATTRIBUTE)) element.setAttribute(key, value);
    open.at(-1).appendChild(element);
    if (!selfClosing) open.push(element);
  }
  appendText(markup.length);
  if (open.length !== 1) throw new Error(`min-dom: <${open.at(-1).localName}> が閉じていない`);
}

function isDisabled(element) {
  for (let node = element; node?.nodeType === 1; node = node.parentNode) {
    if (node.hasAttribute("disabled") && (node === element || node.tagName === "FIELDSET")) return true;
  }
  return false;
}

export function matchesSelector(element, selector) {
  return selector.split(",").some((part) => {
    const compound = COMPOUND.exec(part.trim());
    if (!compound) throw new Error(`min-dom は ${selector} を扱えない`);
    const [, tag, conditions] = compound;
    if (tag !== undefined && element.localName.toLowerCase() !== tag.toLowerCase()) return false;
    return [...conditions.matchAll(CONDITION)].every(([, name, value, className]) => {
      if (className !== undefined) return (element.getAttribute("class") ?? "").split(/\s+/u).includes(className);
      if (name === undefined) return isDisabled(element);
      return value === undefined ? element.hasAttribute(name) : element.getAttribute(name) === value;
    });
  });
}
