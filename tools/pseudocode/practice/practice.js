import { TASKS, taskById, buildProgram } from "../js/practice/tasks.js?v=20261220a";
import { checkSignature, runCase, needsRandomCall } from "../js/practice/judge.js?v=20261220a";
import { GOLDENS } from "../js/practice/goldens.js?v=20261220a";
import { defineThemes, registerLanguage, registerCompletion } from "../js/language.js?v=20261220a";
import { dialectOf } from "../js/dialect.js?v=20261220a";
import { clampFont, readFontSize, accumulateZoom } from "../js/font-zoom.js?v=20261220a";
import { renderReferenceInto } from "../js/reference-view.js?v=20261220a";
import { caseRow } from "../js/practice/case-view.js?v=20261220a";

const el = (id) => document.getElementById(id);
const dom = {
  list: el("task-list"), count: el("count"), progress: el("progress"), difficulty: el("difficulty"),
  listNote: el("list-note"), listHint: el("list-hint"),
  tabAll: el("tab-all"), tabWrong: el("tab-wrong"), wrongCount: el("wrong-count"),
  theme: el("theme"), empty: el("empty"), task: el("task"), title: el("task-title"), meta: el("task-meta"),
  requirement: el("task-requirement"), prompt: el("task-prompt"), answer: el("task-answer"),
  taskFiles: el("task-files"),
  showAnswer: el("show-answer"), editor: el("editor"), check: el("check"), clear: el("clear"),
  verdict: el("verdict"), cases: el("cases"),
  taskCard: el("task-card"), taskToggle: el("task-toggle"),
  casesArea: el("cases-area"), resultToggle: el("result-toggle"),
  resizer: el("pane-resizer"),
  taskHead: document.querySelector("#task-card .task-head"),
  actions: document.querySelector("#task .actions"),
  split: el("split"), sidebarToggle: el("sidebar-toggle"),
  fontIn: el("font-in"), fontOut: el("font-out"), fontPx: el("font-px"),
  referenceToggle: el("reference-toggle"), reference: el("reference"),
  referenceBody: el("reference-body"), referenceClose: el("reference-close"),
};

const STORE = {
  solved: "pseudocode9618.practice.solved",
  wrong: "pseudocode9618.practice.wrong",
  draft: (id) => `pseudocode9618.practice.draft.${id}`,
  theme: "pseudocode9618.theme",
  fontSize: "pseudocode9618.practice.fontSize",
  sidebar: "pseudocode9618.practice.sidebar",
  taskFolded: "pseudocode9618.practice.taskFolded",
  resultFolded: "pseudocode9618.practice.resultFolded",
  splitRatio: "pseudocode9618.practice.splitRatio",
};

const ORDER = new Map(
  [...TASKS]
    .sort((a, b) => a.difficulty - b.difficulty || a.id.localeCompare(b.id))
    .map((task, index) => [task.id, index + 1]),
);
const state = {
  current: null, solved: readSolved(), wrong: readWrong(), wrongOnly: false, sidebar: readSidebar(),
  taskFolded: readFlag(STORE.taskFolded), resultFolded: readFlag(STORE.resultFolded),
  splitRatio: readSplitRatio(),
};
let editor = null;
let model = null;

function readFlag(key) {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}
function saveFlag(key, value) {
  try { localStorage.setItem(key, value ? "1" : "0"); } catch { /* private mode */ }
}

function readSplitRatio() {
  try {
    const value = parseFloat(localStorage.getItem(STORE.splitRatio) || "");
    return Number.isFinite(value) && value > 0.05 && value < 0.95 ? value : null;
  } catch { return null; }
}
function saveSplit(ratio) {
  try {
    if (ratio === null) localStorage.removeItem(STORE.splitRatio);
    else localStorage.setItem(STORE.splitRatio, String(ratio));
  } catch { /* private mode */ }
}

function readWrong() {
  try { return JSON.parse(localStorage.getItem(STORE.wrong) || "{}"); } catch { return {}; }
}
function saveWrong() {
  try { localStorage.setItem(STORE.wrong, JSON.stringify(state.wrong)); } catch { /* private mode */ }
}
function recordWrong(id) {
  const previous = state.wrong[id];
  state.wrong[id] = {
    attempts: (previous ? previous.attempts : 0) + 1,
    last: Date.now(),
    // Once a question has been answered correctly its tick is sticky: a later
    // experimental submission is not the same thing as never having solved it.
    resolved: previous ? previous.resolved === true : false,
  };
  saveWrong();
}
// Passing keeps the entry: a mistake worth reviewing stays worth reviewing even
// after it is fixed, so only the student removes it.
function markCorrected(id) {
  const entry = state.wrong[id];
  if (entry === undefined || entry.resolved) return;
  entry.resolved = true;
  entry.fixedAt = Date.now();
  saveWrong();
}
function forgetWrong(id) {
  if (state.wrong[id] === undefined) return;
  delete state.wrong[id];
  saveWrong();
  renderList();
}
function wrongCount() {
  return Object.keys(state.wrong).length;
}
function wrongState(id) {
  const entry = state.wrong[id];
  if (entry === undefined) return "none";
  return entry.resolved ? "corrected" : "open";
}

function readSolved() {
  try { return JSON.parse(localStorage.getItem(STORE.solved) || "{}"); } catch { return {}; }
}
function markSolved(id) {
  state.solved[id] = true;
  try { localStorage.setItem(STORE.solved, JSON.stringify(state.solved)); } catch { /* private mode */ }
}

// Prompts use `code` and **bold**; render them instead of showing the markers.
function renderInline(text) {
  const fragment = document.createDocumentFragment();
  const pattern = /(`([^`\n]+)`|\*\*([^*\n]+)\*\*)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) fragment.append(text.slice(last, match.index));
    if (match[2] !== undefined) {
      const code = document.createElement("code");
      code.textContent = match[2];
      fragment.append(code);
    } else {
      const strong = document.createElement("strong");
      strong.textContent = match[3];
      fragment.append(strong);
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) fragment.append(text.slice(last));
  return fragment;
}

function isTableRow(line) { return /^\s*\|.*\|\s*$/.test(line); }
function isBullet(line) { return /^\s*[-*]\s+/.test(line); }
function isNumbered(line) { return /^\s*\d+\.\s+/.test(line); }

function cellText(cell) {
  return cell.trim();
}

function buildTable(rows) {
  const table = document.createElement("table");
  const parsed = rows.map((row) => row.replace(/^\s*\||\|\s*$/g, "").split("|").map(cellText));
  const separator = parsed.length > 1 && parsed[1].every((cell) => /^:?-{2,}:?$/.test(cell));
  const header = parsed[0];
  const body = separator ? parsed.slice(2) : parsed.slice(1);
  const head = document.createElement("tr");
  for (const cell of header) {
    const th = document.createElement("th");
    th.appendChild(renderInline(cell));
    head.appendChild(th);
  }
  table.appendChild(head);
  for (const row of body) {
    const tr = document.createElement("tr");
    for (const cell of row) {
      const td = document.createElement("td");
      td.appendChild(renderInline(cell));
      tr.appendChild(td);
    }
    table.appendChild(tr);
  }
  return table;
}

// Prompts carry tables, bullet lists and numbered steps; render them as blocks
// instead of showing the markdown.
// Prompts were hard-wrapped at the source; join a broken sentence back up but keep
// breaks that carry meaning: after a colon and around short data lines.
function looksLikeData(line) {
  const text = line.trim();
  if (!text || text.length > 24) return false;
  if (/^[\d\s.,:;*#=+\-]+$/.test(text) && !/\.$/.test(text)) return true;
  if (/\s/.test(text)) return false;
  // A wrapped plain word ("suitable / message") is prose, not data.
  if (/^[a-z]+[.,;:]?$/.test(text)) return false;
  return !/[.,;:!?]$/.test(text);
}

// A sample line made only of inline-code spans, e.g. `MyOutput("cat", TRUE)`
// or `10 : Invalid identifier name`; consecutive ones are separate lines of
// output or calls and must not be run together.
function isPureInlineCode(line) {
  const text = line.trim();
  return /^(`[^`]+`\s*)+$/.test(text) || /^`[^`]+`[.,;:]?$/.test(text);
}

// Labelled sample lines: "Before: `...`" / "After: `...`".
function isLabelledSample(line) {
  return /^(Before|After|Input|Output|Example)\b[^`]*:/i.test(line.trim());
}

// Numbered steps written as prose ("step 1 – ...").
function isStepLabel(line) {
  return /^step\s+\d+\s*[–—-]/i.test(line.trim());
}

function joinSoft(lines) {
  let out = "";
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (i > 0) {
      const previous = lines[i - 1].trim();
      const keepBreak = previous.endsWith(":")
        || looksLikeData(previous)
        || looksLikeData(line)
        || (isPureInlineCode(previous) && isPureInlineCode(line))
        || (isLabelledSample(previous) && isLabelledSample(line))
        || isStepLabel(line);
      out += keepBreak ? "\n" : " ";
    }
    out += line;
  }
  return out;
}

// Bullets can wrap onto indented continuation lines and hold nested bullets.
function parseBullets(lines, i) {
  const list = document.createElement("ul");
  while (i < lines.length && isBullet(lines[i])) {
    const indent = lines[i].match(/^\s*/)[0].length;
    const itemLines = [lines[i].replace(/^\s*[-*]\s+/, "")];
    i += 1;
    let nested = null;
    while (i < lines.length) {
      const next = lines[i];
      if (next.trim() === "" || /^\s*```/.test(next)) break;
      const nextIndent = next.match(/^\s*/)[0].length;
      if (nextIndent <= indent) break;
      if (isBullet(next)) {
        const [sub, after] = parseBullets(lines, i);
        nested = sub;
        i = after;
        continue;
      }
      itemLines.push(next.replace(/^\s+/, ""));
      i += 1;
    }
    const li = document.createElement("li");
    li.appendChild(renderInline(joinSoft(itemLines)));
    if (nested) li.appendChild(nested);
    list.appendChild(li);
  }
  return [list, i];
}

function renderPrompt(text) {
  const fragment = document.createDocumentFragment();
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isTableRow(line)) {
      const rows = [];
      while (i < lines.length && isTableRow(lines[i])) rows.push(lines[i++]);
      fragment.appendChild(buildTable(rows));
      continue;
    }
    if (/^\s*```/.test(line)) {
      i += 1;
      const code = [];
      while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i += 1; }
      if (i < lines.length) i += 1;
      const pre = document.createElement("pre");
      pre.className = "code-block";
      pre.textContent = code.join("\n");
      fragment.appendChild(pre);
      continue;
    }
    if (isBullet(line)) {
      const [list, after] = parseBullets(lines, i);
      fragment.appendChild(list);
      i = after;
      continue;
    }
    if (isNumbered(line)) {
      const list = document.createElement("ol");
      while (i < lines.length && isNumbered(lines[i])) {
        const indent = lines[i].match(/^\s*/)[0].length;
        const itemLines = [lines[i].replace(/^\s*\d+\.\s+/, "")];
        i += 1;
        while (i < lines.length) {
          const next = lines[i];
          if (next.trim() === "" || /^\s*```/.test(next) || isNumbered(next) || isBullet(next)) break;
          if (next.match(/^\s*/)[0].length <= indent) break;
          itemLines.push(next.replace(/^\s+/, ""));
          i += 1;
        }
        const li = document.createElement("li");
        li.appendChild(renderInline(joinSoft(itemLines)));
        list.appendChild(li);
      }
      fragment.appendChild(list);
      continue;
    }
    if (line.trim() === "") { i += 1; continue; }
    const paragraph = [];
    while (i < lines.length && lines[i].trim() !== "" && !isTableRow(lines[i]) && !isBullet(lines[i]) && !isNumbered(lines[i]) && !/^\s*```/.test(lines[i])) {
      paragraph.push(lines[i]);
      i += 1;
    }
    const p = document.createElement("p");
    p.appendChild(renderInline(joinSoft(paragraph)));
    fragment.appendChild(p);
  }
  return fragment;
}

function stars(level) {
  return "★".repeat(level) + "☆".repeat(3 - level);
}

function detectTheme() {
  const stored = localStorage.getItem(STORE.theme);
  if (stored === "dark" || stored === "light") return stored;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function applyTheme(name) {
  document.documentElement.setAttribute("data-theme", name);
  if (window.monaco) monaco.editor.setTheme(`pc-${name}`);
}

/* ---------------------------------------------------------- font size */

const FONT = { min: 10, max: 26, fallback: 14 };
let fontSize = loadFontSize();

function loadFontSize() {
  try {
    return readFontSize(localStorage.getItem(STORE.fontSize), FONT);
  } catch {
    return FONT.fallback;
  }
}

function renderFontPx() {
  if (!dom.fontPx) return;
  dom.fontPx.textContent = `${fontSize}px`;
  dom.fontIn.disabled = fontSize >= FONT.max;
  dom.fontOut.disabled = fontSize <= FONT.min;
}

function setFontSize(px) {
  fontSize = clampFont(px, FONT.min, FONT.max);
  try { localStorage.setItem(STORE.fontSize, String(fontSize)); } catch { /* private mode */ }
  if (editor) editor.updateOptions({ fontSize });
  renderFontPx();
}

function wireFontSize() {
  renderFontPx();
  dom.fontIn.addEventListener("click", () => setFontSize(fontSize + 1));
  dom.fontOut.addEventListener("click", () => setFontSize(fontSize - 1));

  let carry = 0;
  dom.editor.addEventListener("wheel", (event) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    const step = accumulateZoom(carry, event);
    carry = step.carry;
    if (step.whole) setFontSize(fontSize + step.whole);
  }, { capture: true, passive: false });
}

/* ------------------------------------------------------------ sidebar */

function readSidebar() {
  try {
    return localStorage.getItem(STORE.sidebar) === "hidden" ? false : true;
  } catch {
    return true;
  }
}

// Collapsing the list hands the full width to the editor; the grid goes to a
// single column and the pane is removed from the layout instead of merely
// being emptied, so the editor resizes on its own.
function applySidebar() {
  dom.split.classList.toggle("list-hidden", !state.sidebar);
  dom.sidebarToggle.setAttribute("aria-expanded", String(state.sidebar));
  if (editor) requestAnimationFrame(() => editor.layout());
}

function wireSidebar() {
  applySidebar();
  dom.sidebarToggle.addEventListener("click", () => {
    state.sidebar = !state.sidebar;
    try { localStorage.setItem(STORE.sidebar, state.sidebar ? "shown" : "hidden"); } catch { /* private mode */ }
    applySidebar();
  });
}

/* ------------------------------------------------------- foldable panes */

// Both panes remember being folded: a long prompt is dealt with by folding it
// once and moving on, and the result list follows the same idea. Folding only
// hides content — the state that produced it stays in the DOM, so unfolding
// shows the same rows without re-running the check.
function applyTaskFold() {
  dom.taskCard.classList.toggle("folded", state.taskFolded);
  dom.taskToggle.setAttribute("aria-expanded", String(!state.taskFolded));
  dom.taskToggle.textContent = state.taskFolded ? "展开题目" : "收起题目";
  clampAndApplySplit();
  if (editor) requestAnimationFrame(() => editor.layout());
}

function applyResultFold() {
  dom.casesArea.classList.toggle("folded", state.resultFolded);
  dom.resultToggle.setAttribute("aria-expanded", String(!state.resultFolded));
  dom.resultToggle.textContent = state.resultFolded ? "展开结果" : "收起结果";
  clampAndApplySplit();
  if (editor) requestAnimationFrame(() => editor.layout());
}

function hasResults() {
  return dom.cases.children.length > 0 || dom.verdict.textContent.trim().length > 0;
}

function syncResults() {
  const shown = hasResults();
  dom.casesArea.hidden = !shown;
  dom.resultToggle.hidden = !shown;
  applyResultFold();
}

function wireFolds() {
  applyTaskFold();
  applyResultFold();
  dom.taskToggle.addEventListener("click", () => {
    state.taskFolded = !state.taskFolded;
    saveFlag(STORE.taskFolded, state.taskFolded);
    applyTaskFold();
  });
  dom.resultToggle.addEventListener("click", () => {
    state.resultFolded = !state.resultFolded;
    saveFlag(STORE.resultFolded, state.resultFolded);
    applyResultFold();
  });
}

/* ------------------------------------------------------- draggable split */

// The prompt card and the editor row share the space left over by the action
// bar and the result panel. Dragging the handle stores their ratio; flex-grow
// then keeps that ratio when the window resizes or the result panel folds.
const MIN_TASK_HEIGHT = 72;
const MIN_WORK_HEIGHT = 180;

function splitAvailable() {
  if (!dom.task || dom.task.hidden) return 0;
  return dom.task.clientHeight
    - dom.actions.offsetHeight
    - dom.casesArea.offsetHeight
    - dom.resizer.offsetHeight;
}

function splitBounds(avail) {
  const headHeight = dom.taskHead ? dom.taskHead.offsetHeight : 0;
  const minTask = Math.min(avail, Math.max(MIN_TASK_HEIGHT, headHeight + 20));
  const maxTask = Math.max(minTask, avail - MIN_WORK_HEIGHT);
  return { minTask, maxTask };
}

function applySplit(ratio) {
  dom.task.classList.add("custom-split");
  dom.task.style.setProperty("--task-grow", String(ratio));
  dom.task.style.setProperty("--work-grow", String(1 - ratio));
  dom.resizer.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
  if (editor) requestAnimationFrame(() => editor.layout());
}

// Keep the stored ratio as the preference; only the rendered ratio is clamped,
// so folding/unfolding the result panel or resizing the window restores the
// student's split as soon as there is room for it again.
function clampAndApplySplit() {
  if (state.splitRatio === null) return;
  if (dom.task.hidden || dom.taskCard.classList.contains("folded")) return;
  const avail = splitAvailable();
  if (avail <= 0) return;
  const { minTask, maxTask } = splitBounds(avail);
  const height = Math.min(maxTask, Math.max(minTask, state.splitRatio * avail));
  applySplit(height / avail);
}

function resetSplit() {
  state.splitRatio = null;
  saveSplit(null);
  dom.task.classList.remove("custom-split");
  dom.task.style.removeProperty("--task-grow");
  dom.task.style.removeProperty("--work-grow");
  dom.resizer.removeAttribute("aria-valuenow");
  if (editor) requestAnimationFrame(() => editor.layout());
}

function wireResizer() {
  const handle = dom.resizer;
  let drag = null;

  const finish = (event) => {
    if (!drag) return;
    drag = null;
    handle.classList.remove("dragging");
    document.body.classList.remove("resizing");
    if (event && handle.hasPointerCapture && handle.hasPointerCapture(event.pointerId)) {
      handle.releasePointerCapture(event.pointerId);
    }
    saveSplit(state.splitRatio);
  };

  handle.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (dom.task.hidden || dom.taskCard.classList.contains("folded")) return;
    const avail = splitAvailable();
    if (avail <= 0) return;
    event.preventDefault();
    drag = { y: event.clientY, startH: dom.taskCard.offsetHeight, avail };
    handle.classList.add("dragging");
    document.body.classList.add("resizing");
    handle.setPointerCapture(event.pointerId);
  });

  handle.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const { minTask, maxTask } = splitBounds(drag.avail);
    const next = Math.min(maxTask, Math.max(minTask, drag.startH + event.clientY - drag.y));
    state.splitRatio = next / drag.avail;
    applySplit(state.splitRatio);
  });

  handle.addEventListener("pointerup", finish);
  handle.addEventListener("pointercancel", finish);
  handle.addEventListener("dblclick", resetSplit);

  handle.addEventListener("keydown", (event) => {
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const avail = splitAvailable();
    if (avail <= 0) return;
    const { minTask, maxTask } = splitBounds(avail);
    const current = dom.taskCard.offsetHeight;
    const next = event.key === "ArrowUp" ? current - 24
      : event.key === "ArrowDown" ? current + 24
      : event.key === "Home" ? minTask : maxTask;
    state.splitRatio = Math.min(maxTask, Math.max(minTask, next)) / avail;
    saveSplit(state.splitRatio);
    applySplit(state.splitRatio);
    event.preventDefault();
  });

  window.addEventListener("resize", () => clampAndApplySplit());
  if (state.splitRatio !== null) clampAndApplySplit();
}

/* ---------------------------------------------------------- reference */

function renderReference() {
  renderReferenceInto(dom.referenceBody, "9618");
}

function setReference(open) {
  dom.reference.hidden = !open;
  dom.referenceToggle.setAttribute("aria-expanded", String(open));
  dom.referenceToggle.classList.toggle("active", open);
}

function wireReference() {
  renderReference();
  dom.referenceToggle.addEventListener("click", () => setReference(dom.reference.hidden));
  dom.referenceClose.addEventListener("click", () => setReference(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !dom.reference.hidden) setReference(false);
  });
}

function visibleTasks() {
  return TASKS
    .filter((task) => !state.difficulty || task.difficulty === state.difficulty)
    .filter((task) => !state.wrongOnly || state.wrong[task.id] !== undefined)
    .sort((a, b) => a.difficulty - b.difficulty || a.id.localeCompare(b.id));
}

function renderList() {
  dom.list.textContent = "";
  const tasks = visibleTasks();
  dom.count.textContent = `${tasks.length} / ${TASKS.length} 题`;
  const mistakes = wrongCount();
  const open = Object.values(state.wrong).filter((entry) => !entry.resolved).length;
  // The scope is a tab pair, not a toggle: "全部题目" and "错题本" are two views of
  // the same list, so one of them is always on and there is no hidden third state.
  dom.tabAll.classList.toggle("active", !state.wrongOnly);
  dom.tabWrong.classList.toggle("active", state.wrongOnly);
  dom.tabAll.setAttribute("aria-selected", String(!state.wrongOnly));
  dom.tabWrong.setAttribute("aria-selected", String(state.wrongOnly));
  dom.wrongCount.hidden = mistakes === 0;
  dom.wrongCount.textContent = String(mistakes);
  dom.tabWrong.title = mistakes
    ? `共 ${mistakes} 道错题${open ? `,其中 ${open} 道还没做对` : ",都已做对"}`
    : "错题本还是空的";
  dom.listNote.hidden = !(state.wrongOnly && tasks.length === 0);
  dom.listNote.textContent = state.wrongOnly && tasks.length === 0
    ? "错题本是空的。第一次提交做错就会收进来,做对之后会留在这里,由你自己删。"
    : "";
  dom.listHint.hidden = !(state.wrongOnly && tasks.length > 0);
  dom.listHint.textContent = "做对的题不会自动移出,点右侧 ✕ 自己删。";
  const solved = TASKS.filter((task) => state.solved[task.id]).length;
  if (dom.progress) dom.progress.textContent = `已通过 ${solved} / ${TASKS.length}`;
  for (const task of tasks) {
    const item = document.createElement("li");
    if (state.current && state.current.id === task.id) item.classList.add("active");
    if (state.solved[task.id]) item.classList.add("done");
    const wrong = wrongState(task.id);
    if (wrong !== "none") item.classList.add("mistake", wrong);
    const row = document.createElement("div");
    row.className = "row";
    const no = document.createElement("span");
    no.className = "no";
    no.textContent = String(ORDER.get(task.id) || "").padStart(2, "0");
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = task.title;
    const right = document.createElement("span");
    right.className = "right";
    const star = document.createElement("span");
    star.className = "stars";
    star.textContent = stars(task.difficulty);
    const marks = document.createElement("span");
    marks.className = "marks";
    marks.textContent = `${task.marks} marks`;
    right.append(star, marks);
    row.append(no, name, right);
    if (wrong !== "none" && state.wrongOnly) {
      // Removing an entry is a notebook operation, so the control only exists
      // while the notebook is open. Showing it in the full list made every
      // mistaken row look like it had a stray close button.
      const forget = document.createElement("button");
      forget.className = "forget";
      forget.title = "从错题本移除";
      forget.setAttribute("aria-label", `从错题本移除 ${task.title}`);
      forget.textContent = "✕";
      forget.addEventListener("click", (event) => {
        event.stopPropagation();
        forgetWrong(task.id);
      });
      row.append(forget);
    }
    item.append(row);
    item.addEventListener("click", () => select(task.id));
    dom.list.appendChild(item);
  }
}

function renderTaskFiles(files) {
  dom.taskFiles.textContent = "";
  const names = Object.keys(files || {});
  if (!names.length) { dom.taskFiles.hidden = true; return; }
  dom.taskFiles.hidden = false;
  const heading = document.createElement("h3");
  heading.textContent = "题目给的文件";
  dom.taskFiles.appendChild(heading);
  for (const name of names) {
    const block = document.createElement("div");
    block.className = "file";
    const label = document.createElement("span");
    label.className = "file-name";
    label.textContent = name;
    const body = document.createElement("pre");
    body.textContent = Array.isArray(files[name]) ? files[name].join("\n") : String(files[name]);
    block.append(label, body);
    dom.taskFiles.appendChild(block);
  }
}

function select(id) {
  const task = taskById(id);
  if (!task) return;
  state.current = task;
  dom.empty.hidden = true;
  dom.task.hidden = false;
  dom.title.textContent = task.title;
  dom.meta.textContent = `第 ${ORDER.get(task.id) || "?"} 题 · ${task.source} · ${task.marks} marks · ${stars(task.difficulty)}`;
  dom.requirement.textContent = task.requirement;
  dom.prompt.textContent = "";
  dom.prompt.appendChild(renderPrompt(task.prompt));
  dom.answer.textContent = task.model;
  lockAnswer();
  dom.verdict.textContent = "";
  dom.verdict.className = "verdict";
  dom.cases.textContent = "";
  syncResults();
  renderTaskFiles(task.files || (task.cases[0] && task.cases[0].files));
  model.setValue(localStorage.getItem(STORE.draft(task.id)) || "");
  renderList();
  applyTaskFold();
  const url = new URL(location.href);
  url.searchParams.set("task", task.id);
  history.replaceState(null, "", url);
  editor.focus();
}

function forbiddenHit(task, code) {
  for (const name of task.forbidden || []) {
    if (new RegExp(`\\b${name}\\s*\\(`).test(code)) return name;
  }
  return null;
}

// The reference answer unlocks only once every case passes, so it stays a
// reward rather than the first thing a stuck student reaches for.
function lockAnswer() {
  dom.showAnswer.hidden = true;
  dom.answer.hidden = true;
  dom.showAnswer.textContent = "查看参考答案";
}

function check() {
  const task = state.current;
  if (!task) return;
  const code = model.getValue();
  const goldens = GOLDENS[task.id] || [];
  // A blank editor is not an attempt: an accidental click should not fill the
  // notebook with 195 entries. Anything the student actually wrote counts.
  const attempted = code.trim().length > 0;
  if (!attempted) {
    dom.verdict.textContent = "编辑器还是空的,先写点代码再检查。";
    dom.verdict.className = "verdict bad";
    dom.cases.textContent = "";
    lockAnswer();
    syncResults();
    return;
  }

  const blocked = forbiddenHit(task, code);
  if (blocked) {
    dom.verdict.textContent = `这道题不允许使用 ${blocked}()`;
    dom.verdict.className = "verdict bad";
    dom.cases.textContent = "";
    lockAnswer();
    if (attempted) recordWrong(task.id);
    renderList();
    syncResults();
    return;
  }

  const randomMiss = needsRandomCall(task, code);
  if (randomMiss) {
    dom.verdict.textContent = randomMiss;
    dom.verdict.className = "verdict bad";
    dom.cases.textContent = "";
    lockAnswer();
    if (attempted) recordWrong(task.id);
    renderList();
    syncResults();
    return;
  }

  const sig = checkSignature(task, code);
  const rows = task.cases.map((entry, index) => {
    if (!sig.ok) return { entry, ok: false, note: sig.note, index, ran: false };
    const run = runCase(task, entry, code);
    const predicate = typeof entry.check === "function";
    const ok = run.ok === null ? run.value === goldens[index] : run.ok;
    // A case that never produced output — a syntax error, a missing routine —
    // has nothing to compare. Flagging that separately keeps the panel from
    // claiming "输出与预期完全一致" about two empty strings.
    const errored = run.value === null;
    // Both sides are kept so the panel can put them side by side: a bare
    // "输出与预期不符" tells a student nothing about which line went wrong.
    const expected = predicate ? (entry.expect || "") : goldens[index];
    return { entry, ok, note: run.note || (ok ? "" : "输出与预期不符"), index, ran: true, errored, actual: run.value, expected, program: buildProgram(task, entry, code) };
  });
  if (!rows.length) rows.push({ entry: { label: task.requirement }, ok: sig.ok, note: sig.note, index: 0, ran: false });
  const passed = rows.filter((row) => row.ok).length;

  dom.cases.textContent = "";
  for (const row of rows) dom.cases.appendChild(caseRow(task, row));

  const all = passed === rows.length;
  if (all) dom.showAnswer.hidden = false;
  else lockAnswer();
  if (all) markCorrected(task.id);
  else if (attempted) recordWrong(task.id);
  const kept = all && wrongState(task.id) !== "none";
  dom.verdict.textContent = all
    ? `全部通过（${rows.length} 组用例）${kept ? " · 保留在错题本" : ""}`
    : `通过 ${passed} / ${rows.length} 组`;
  dom.verdict.className = `verdict ${all ? "ok" : "bad"}`;
  if (all) markSolved(task.id);
  renderList();
  syncResults();
}

function boot() {
  defineThemes();
  registerLanguage(() => dialectOf("9618"));
  registerCompletion(() => dialectOf("9618"));
  applyTheme(detectTheme());

  model = monaco.editor.createModel("", "pseudocode");
  editor = monaco.editor.create(dom.editor, {
    model,
    fontFamily: '"JetBrains Mono", "SFMono-Regular", Consolas, "Liberation Mono", monospace',
    fontSize,
    minimap: { enabled: false },
    automaticLayout: true,
    scrollBeyondLastLine: false,
    tabSize: 4,
    insertSpaces: true,
    padding: { top: 8 },
  });

  wireFontSize();
  wireSidebar();
  wireFolds();
  wireResizer();
  wireReference();
  renderList();

  model.onDidChangeContent(() => {
    if (!state.current) return;
    try { localStorage.setItem(STORE.draft(state.current.id), model.getValue()); } catch { /* private mode */ }
  });

  dom.tabAll.addEventListener("click", () => {
    if (!state.wrongOnly) return;
    state.wrongOnly = false;
    renderList();
  });
  dom.tabWrong.addEventListener("click", () => {
    if (state.wrongOnly) return;
    state.wrongOnly = true;
    renderList();
  });
  dom.difficulty.addEventListener("change", () => {
    state.difficulty = Number(dom.difficulty.value);
    renderList();
  });
  dom.theme.addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    localStorage.setItem(STORE.theme, next);
    applyTheme(next);
  });
  dom.showAnswer.addEventListener("click", () => {
    dom.answer.hidden = !dom.answer.hidden;
    dom.showAnswer.textContent = dom.answer.hidden ? "查看参考答案" : "收起参考答案";
  });
  dom.check.addEventListener("click", check);
  dom.clear.addEventListener("click", () => {
    if (!state.current) return;
    if (!model.getValue().trim() || confirm("清空这道题的代码?")) model.setValue("");
  });
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, check);

  const wanted = new URL(location.href).searchParams.get("task");
  if (wanted && taskById(wanted)) select(wanted);
}

window.require.config({ paths: { vs: "../vendor/monaco/vs" } });
window.require(["vs/editor/editor.main"], boot);
