import { byId, findAll } from "./min-dom.mjs";

const section = (container, name) => findAll(container, (node) => node.tagName === "SECTION" && node.getAttribute("aria-label") === name)[0];

export const draftEditor = (container) => section(container, "下書きの編集と保存");
export const keptEdit = (container) => section(container, "再読込前の未保存の編集");
export const draftField = (container, label) =>
  byId(container, findAll(draftEditor(container), (node) => node.tagName === "LABEL" && node.textContent === label)[0]?.getAttribute("for"));
