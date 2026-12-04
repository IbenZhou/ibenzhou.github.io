import { referenceFor } from "./reference.js?v=20261204a";

// One renderer for both the editor's Reference tab and the practice ground's
// drawer, so a new note or a new `detail` list shows up in both places.
export function renderReferenceInto(container, dialectId, { onInsert } = {}) {
  container.textContent = "";
  for (const section of referenceFor(dialectId)) {
    const heading = document.createElement("h3");
    heading.textContent = section.group;
    container.appendChild(heading);
    for (const item of section.items) {
      const row = document.createElement("div");
      row.className = "ref-item";
      const code = document.createElement("code");
      code.textContent = item.syntax;
      const desc = document.createElement("span");
      desc.className = "desc";
      desc.textContent = `${item.note} ${item.zh}`;
      row.append(code, desc);
      if (item.detail) {
        const body = document.createElement("div");
        body.className = "ref-detail";
        const list = document.createElement("ul");
        for (const line of item.detail) {
          const li = document.createElement("li");
          li.textContent = line;
          list.appendChild(li);
        }
        body.appendChild(list);
        row.appendChild(body);
      }
      if (item.skeleton && onInsert) {
        const button = document.createElement("button");
        button.textContent = "insert";
        button.addEventListener("click", () => onInsert(item.skeleton));
        row.appendChild(button);
      }
      container.appendChild(row);
    }
  }
}
