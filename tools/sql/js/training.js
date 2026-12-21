import * as engine from './engine.js';
import { police } from './policing.js';
import { checkAnswer } from './checker.js?v=20261221a';
import { registerLanguage, splitStatements } from './lexicon.js';
import { loadTasks } from './tasks.js';
import { formatValue } from './format.js';
import { GROUPS, ENTRIES } from './reference.js';
import { renderPrompt } from './prompt.js?v=20261221a';
// Versioned imports: Cloudflare caches modules for 4 hours, and this deploy changes
// prompt.js, storage.js and checker.js. Bump these queries together with the ?v=
// stamps in the HTML.
import * as store from './storage.js?v=20261221a';
import { clampFont, accumulateZoom } from './font-zoom.js';

const $ = (id) => document.getElementById(id);

const BANDS = [
  { id: 'basic', label: '基础', en: 'Basic' },
  { id: 'advanced', label: '进阶', en: 'Advanced' },
  { id: 'challenge', label: '挑战', en: 'Challenge' },
];

let monaco = null;
let editor = null;
let tasks = [];
let current = null;
let busy = false;
let fontSize = store.loadFontSize();
let done = new Set(store.loadDoneList());
let wrongBook = store.loadWrongBook();
let wrongOnly = false;
let order = new Map();
let sidebarShown = store.loadPref('training.sidebar') !== 'hidden';
let taskFolded = store.loadPref('training.taskFolded') === '1';
let resultFolded = store.loadPref('training.resultFolded') === '1';
let splitRatio = readSplitRatio();

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

// Paths resolve against this module, not the page: the page lives in training/ and the
// task files also live in training/, which would otherwise double the folder name.
const readFromModuleDir = async (rel) => {
  const res = await fetch(new URL(`../${rel}`, import.meta.url), { cache: 'no-cache' });
  return res.ok ? res.text() : null;
};

const oneLine = (sql) => sql.replace(/\s+/g, ' ').trim();

function renderRich(node, text) {
  node.textContent = '';
  node.append(renderPrompt(text));
}

function setBusy(value) {
  busy = value;
  for (const id of ['run', 'reset']) $(id).disabled = value;
  $('check').disabled = value;
}

function bufferKey(task) {
  return `training.${task.id}`;
}

function readSplitRatio() {
  const value = parseFloat(store.loadPref('training.splitRatio') || '');
  return Number.isFinite(value) && value > 0.05 && value < 0.95 ? value : null;
}

function saveSplit(ratio) {
  store.savePref('training.splitRatio', ratio === null ? null : String(ratio));
}

/* ---------------------------------------------------------------- list */

const bandIndex = (id) => BANDS.findIndex(b => b.id === id);
const sortTasks = (list) => [...list].sort((a, b) => bandIndex(a.difficulty) - bandIndex(b.difficulty) || a.id.localeCompare(b.id));

function renderList() {
  const host = $('list');
  host.textContent = '';

  const visible = sortTasks(tasks).filter(t => !wrongOnly || wrongBook[t.id]);
  const mistakes = Object.keys(wrongBook).length;
  const open = Object.values(wrongBook).filter(entry => !entry.resolved).length;

  // The scope is a tab pair, not a toggle: "全部题目" and "错题本" are two views of
  // the same list, so one of them is always on and there is no hidden third state.
  $('tab-all').classList.toggle('active', !wrongOnly);
  $('tab-wrong').classList.toggle('active', wrongOnly);
  $('tab-all').setAttribute('aria-selected', String(!wrongOnly));
  $('tab-wrong').setAttribute('aria-selected', String(wrongOnly));
  const badge = $('wrong-count');
  badge.hidden = mistakes === 0;
  badge.textContent = String(mistakes);
  $('tab-wrong').title = mistakes
    ? `共 ${mistakes} 道错题${open ? `，其中 ${open} 道还没做对` : '，都已做对'}`
    : '错题本还是空的';

  const note = $('list-note');
  note.hidden = !(wrongOnly && visible.length === 0);
  note.textContent = wrongOnly && visible.length === 0
    ? '错题本是空的。第一次提交做错就会收进来，做对之后会留在这里，由你自己删。'
    : '';
  const hint = $('list-hint');
  hint.hidden = !(wrongOnly && visible.length > 0);
  hint.textContent = '做对的题不会自动移出，点右侧 ✕ 自己删。';

  for (const band of BANDS) {
    const group = visible.filter(t => t.difficulty === band.id);
    if (!group.length) continue;

    const box = el('div', 'band');
    const head = el('h3', undefined, `${band.label} · ${band.en} · ${group.filter(t => done.has(t.id)).length}/${group.length}`);
    box.append(head);

    for (const task of group) {
      const wrong = wrongBook[task.id];
      const wrongState = wrong ? (wrong.resolved ? 'corrected' : 'open') : 'none';
      const btn = el('button', `task-item${task.id === current?.id ? ' active' : ''}${done.has(task.id) ? ' passed' : ''}${wrongState !== 'none' ? ` mistake ${wrongState}` : ''}`);
      btn.type = 'button';
      btn.append(el('span', 'no', String(order.get(task.id) ?? '').padStart(2, '0')));
      const name = el('span', 'name', task.title);
      if (done.has(task.id)) name.append(el('span', 'tick', ' ✓'));
      name.append(el('span', 'meta', `${task.source} · ${task.marks} marks` + (wrong ? ` · 错题 ×${wrong.attempts}${wrong.resolved ? ' · 已改正' : ''}` : '')));
      btn.append(name);
      btn.addEventListener('click', () => selectTask(task.id));
      if (wrong && wrongOnly) {
        const row = el('div', 'task-row');
        row.append(btn);
        const forget = el('button', 'forget', '✕');
        forget.type = 'button';
        forget.title = '从错题本移除';
        forget.setAttribute('aria-label', `从错题本移除 ${task.title}`);
        forget.addEventListener('click', (event) => {
          event.stopPropagation();
          wrongBook = store.clearWrong(task.id);
          renderList();
        });
        row.append(forget);
        box.append(row);
      } else {
        box.append(btn);
      }
    }
    host.append(box);
  }
}

function renderProgress() {
  $('progress').textContent = `${done.size} / ${tasks.length} 已完成`;
}

/* -------------------------------------------------------------- task UI */

function renderTaskCard(task) {
  $('task-title').textContent = task.title;
  const band = BANDS.find(b => b.id === task.difficulty);
  const bits = [`第 ${order.get(task.id) ?? '?'} 题`, `§${task.section}`, band ? `${band.label} · ${band.en}` : '', task.source, task.marks ? `${task.marks} marks` : ''];
  $('task-meta').textContent = bits.filter(Boolean).join(' · ');

  const prompt = $('task-prompt');
  renderRich(prompt, task.prompt);
  prompt.hidden = !task.prompt;

  const schema = $('task-schema');
  schema.textContent = task.schema;
  schema.hidden = !task.schema;
}

function renderDiagnostics(findings, run) {
  const host = $('diagnostics');
  host.textContent = '';

  for (const f of findings) {
    const box = el('div', `diag ${f.tier === 'reject' ? 'err' : 'warn'}${f.fix ? ' fix' : ''}`);
    box.append(el('span', 'code', f.code));
    box.append(document.createTextNode(f.en));
    box.append(el('span', 'zh', f.zh));
    host.append(box);
  }

  const failed = run?.results?.find(r => !r.ok);
  if (failed) {
    const box = el('div', 'diag err');
    box.append(el('span', 'code', 'PG-ERROR'));
    box.append(document.createTextNode(failed.error.message));
    box.append(el('span', 'zh', `Statement ${failed.index + 1}: ${oneLine(failed.sql).slice(0, 80)}`));
    host.append(box);
  }

  host.hidden = host.children.length === 0;
  clampAndApplySplit();
}

function renderGrid(container, result) {
  if (!result.fields.length) {
    container.append(el('p', 'empty', result.affected !== null ? `${result.affected} row(s) affected.` : 'Statement executed.'));
    return;
  }
  if (!result.rows.length) {
    container.append(el('p', 'empty', 'No rows returned.'));
    return;
  }
  const table = el('table', 'grid');
  const head = el('tr');
  for (const f of result.fields) head.append(el('th', undefined, String(f.name)));
  table.append(head);
  for (const row of result.rows.slice(0, 200)) {
    const tr = el('tr');
    for (const f of result.fields) {
      const text = formatValue(row[f.name], f.id);
      tr.append(el('td', text === 'NULL' ? 'null' : undefined, text));
    }
    table.append(tr);
  }
  container.append(table);
}

function renderResults(run) {
  const host = $('results');
  host.textContent = '';
  if (!run || !run.results.length) {
    host.append(el('p', 'empty', 'Write your SQL and press Run.'));
    syncResultFold();
    return;
  }
  for (const r of run.results) {
    const box = el('div', `stmt ${r.ok ? 'ok' : 'failed'}`);
    const head = el('div', 'stmt-head');
    head.append(el('span', 'idx', `${r.index + 1}`));
    head.append(el('span', 'sql', oneLine(r.sql)));
    head.append(el('span', undefined, r.ok ? '✓' : '✗'));
    box.append(head);
    if (r.ok) renderGrid(box, r);
    else box.append(el('p', 'affected', r.error.message));
    host.append(box);
  }
  syncResultFold();
}

async function renderTree() {
  const host = $('tree');
  const names = await engine.listTables();
  const show = current && (current.kind === 'ddl' || current.check === 'schema');
  if (!show) { host.hidden = true; return; }
  host.textContent = '';
  host.hidden = false;
  host.append(el('h3', undefined, names.length ? 'Structure created so far · 已创建的结构' : 'Structure · no tables yet'));
  const body = el('div', 'tree-body');
  host.append(body);
  if (!names.length) { body.append(el('p', 'empty', 'This database is empty.')); return; }
  for (const n of names) {
    const s = await engine.describeTable(n);
    const line = `${s.table}(${s.columns.map(c => {
      const len = c.length ? `(${c.length})` : '';
      const pk = s.primaryKey.includes(c.name) ? ' PK' : '';
      const fk = s.foreignKeys.find(f => f.column === c.name);
      return `${c.name} ${c.type}${len}${pk}${fk ? ` FK→${fk.table}.${fk.column2}` : ''}`;
    }).join(', ')})`;
    body.append(el('div', 'col', line));
  }
}

function gridText(grid) {
  if (!grid) return '';
  const fields = grid.fields ?? [];
  const rows = grid.rows ?? [];
  const lines = [];
  if (fields.length) lines.push(fields.join(' | '));
  if (rows.length) lines.push(...rows);
  else lines.push('(no rows)');
  return lines.join('\n');
}

function shapeText(shape) {
  if (!shape || !Array.isArray(shape.columns)) return '';
  const pk = new Set(shape.primaryKey ?? []);
  const fks = new Map((shape.foreignKeys ?? []).map(f => [f.column, `${f.table}.${f.column2}`]));
  return shape.columns.map(c => `${c.name} ${c.type}${c.length ? `(${c.length})` : ''}${pk.has(c.name) ? ' PK' : ''}${fks.has(c.name) ? ` FK→${fks.get(c.name)}` : ''}`).join('\n');
}

function resultText(value, kind) {
  if (value == null) return '';
  if (kind === 'schema') return shapeText(value);
  if (kind === 'catalog') return Array.isArray(value) ? value.join('\n') : String(value);
  return gridText(value);
}

function detailBlock(title, text, tone) {
  const block = el('div', 'case-block');
  block.append(el('span', 'case-block-title', title));
  block.append(el('pre', tone, text));
  return block;
}

function renderVerdict(res) {
  const host = $('verdict');
  host.textContent = '';
  host.hidden = false;
  host.className = `verdict ${res.ok ? 'pass' : 'fail'}`;

  let heading;
  if (res.verdict === 'empty') heading = '编辑器还是空的，先写点 SQL 再检查。';
  else if (res.ok) heading = 'Correct · 答案正确';
  else if (res.verdict === 'error') heading = 'Execution error · 运行出错';
  else heading = `Not yet · ${res.notes.length} issue(s)`;
  host.append(el('h3', undefined, heading));

  if (!res.ok && res.verdict !== 'empty') {
    const list = el('ul');
    for (const n of res.notes.slice(0, 8)) {
      const li = el('li');
      li.append(el('span', 'code', n.code));
      li.append(document.createTextNode(` ${n.en}`));
      li.append(el('span', 'zh', n.zh));
      list.append(li);
    }
    host.append(list);

    const kind = current?.check ?? res.kind ?? 'rows';
    if (res.verdict !== 'error' && res.expected !== undefined) {
      const actual = resultText(res.student, kind);
      const expected = resultText(res.expected, kind);
      if (actual || expected) {
        const details = el('details', 'case-detail');
        details.open = true;
        details.append(el('summary', undefined, '实际 / 预期 · Actual / Expected'));
        const body = el('div', 'case-body');
        body.append(detailBlock('实际结果 · Your result', actual, 'bad'));
        body.append(detailBlock('预期结果 · Expected', expected, 'ok'));
        details.append(body);
        host.append(details);
      }
    }
  } else if (res.ok && current?.answer) {
    const reveal = el('button', undefined, '看参考答案 · Show model answer');
    const answer = el('pre', 'task-schema', current.answer);
    answer.hidden = true;
    reveal.addEventListener('click', () => { answer.hidden = !answer.hidden; });
    host.append(reveal, answer);
  }

  syncResultFold();
}

/* ------------------------------------------------------------ sidebar */

// Collapsing the list hands the full width to the editor; the grid drops to
// two columns and the pane is removed from the layout instead of merely
// being emptied, so the editor resizes on its own.
function applySidebar() {
  document.querySelector('.train').classList.toggle('list-hidden', !sidebarShown);
  $('sidebar-toggle').setAttribute('aria-expanded', String(sidebarShown));
  if (editor) requestAnimationFrame(() => editor.layout());
  clampAndApplySplit();
}

function wireSidebar() {
  applySidebar();
  $('sidebar-toggle').addEventListener('click', () => {
    sidebarShown = !sidebarShown;
    store.savePref('training.sidebar', sidebarShown ? 'shown' : 'hidden');
    applySidebar();
  });
}

/* ------------------------------------------------------- foldable panes */

// Folding hides content only — the state that produced it stays in the DOM, so
// unfolding shows the same prompt or result without running anything again.
function applyTaskFold() {
  $('taskcard').classList.toggle('folded', taskFolded);
  $('task-toggle').setAttribute('aria-expanded', String(!taskFolded));
  $('task-toggle').textContent = taskFolded ? '展开题目' : '收起题目';
  clampAndApplySplit();
  if (editor) requestAnimationFrame(() => editor.layout());
}

function hasOutput() {
  return !$('verdict').hidden || $('results').querySelector('.stmt') !== null;
}

function applyResultFold() {
  $('result-body').hidden = resultFolded;
  $('result-toggle').setAttribute('aria-expanded', String(!resultFolded));
  $('result-toggle').textContent = resultFolded ? '展开结果' : '收起结果';
}

function syncResultFold() {
  $('result-toggle').hidden = !hasOutput();
  applyResultFold();
}

function wireFolds() {
  applyTaskFold();
  applyResultFold();
  $('task-toggle').addEventListener('click', () => {
    taskFolded = !taskFolded;
    store.savePref('training.taskFolded', taskFolded ? '1' : '0');
    applyTaskFold();
  });
  $('result-toggle').addEventListener('click', () => {
    resultFolded = !resultFolded;
    store.savePref('training.resultFolded', resultFolded ? '1' : '0');
    applyResultFold();
  });
}

/* ------------------------------------------------------- draggable split */

// The prompt card and the editor share the space left over by the diagnostics
// bar. Dragging the handle stores their ratio; flex-grow then keeps that ratio
// when the window resizes or the prompt card folds.
const MIN_TASK_HEIGHT = 72;
const MIN_EDITOR_HEIGHT = 140;

function splitAvailable() {
  if (!current) return 0;
  const pane = document.querySelector('.editor-pane');
  if (!pane) return 0;
  return pane.clientHeight - $('pane-resizer').offsetHeight - $('diagnostics').offsetHeight;
}

function splitBounds(avail) {
  const headHeight = document.querySelector('#taskcard .taskcard-head')?.offsetHeight || 0;
  const minTask = Math.min(avail, Math.max(MIN_TASK_HEIGHT, headHeight + 20));
  const maxTask = Math.max(minTask, avail - MIN_EDITOR_HEIGHT);
  return { minTask, maxTask };
}

function applySplit(ratio) {
  const pane = document.querySelector('.editor-pane');
  pane.classList.add('custom-split');
  pane.style.setProperty('--task-grow', String(ratio));
  pane.style.setProperty('--work-grow', String(1 - ratio));
  $('pane-resizer').setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
  if (editor) requestAnimationFrame(() => editor.layout());
}

// Keep the stored ratio as the preference; only the rendered ratio is clamped,
// so folding/unfolding or resizing the window restores the student's split as
// soon as there is room for it again.
function clampAndApplySplit() {
  if (splitRatio === null) return;
  if (!current || $('taskcard').classList.contains('folded')) return;
  const avail = splitAvailable();
  if (avail <= 0) return;
  const { minTask, maxTask } = splitBounds(avail);
  const height = Math.min(maxTask, Math.max(minTask, splitRatio * avail));
  applySplit(height / avail);
}

function resetSplit() {
  splitRatio = null;
  saveSplit(null);
  const pane = document.querySelector('.editor-pane');
  pane.classList.remove('custom-split');
  pane.style.removeProperty('--task-grow');
  pane.style.removeProperty('--work-grow');
  $('pane-resizer').removeAttribute('aria-valuenow');
  if (editor) requestAnimationFrame(() => editor.layout());
}

function wireResizer() {
  const handle = $('pane-resizer');
  let drag = null;

  const finish = (event) => {
    if (!drag) return;
    drag = null;
    handle.classList.remove('dragging');
    document.body.classList.remove('resizing');
    if (event && handle.hasPointerCapture && handle.hasPointerCapture(event.pointerId)) {
      handle.releasePointerCapture(event.pointerId);
    }
    saveSplit(splitRatio);
  };

  handle.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (!current || $('taskcard').classList.contains('folded')) return;
    const avail = splitAvailable();
    if (avail <= 0) return;
    event.preventDefault();
    drag = { y: event.clientY, startH: $('taskcard').offsetHeight, avail };
    handle.classList.add('dragging');
    document.body.classList.add('resizing');
    handle.setPointerCapture(event.pointerId);
  });

  handle.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const { minTask, maxTask } = splitBounds(drag.avail);
    const next = Math.min(maxTask, Math.max(minTask, drag.startH + event.clientY - drag.y));
    splitRatio = next / drag.avail;
    applySplit(splitRatio);
  });

  handle.addEventListener('pointerup', finish);
  handle.addEventListener('pointercancel', finish);
  handle.addEventListener('dblclick', resetSplit);

  handle.addEventListener('keydown', (event) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    if (!current || $('taskcard').classList.contains('folded')) return;
    const avail = splitAvailable();
    if (avail <= 0) return;
    const { minTask, maxTask } = splitBounds(avail);
    const height = $('taskcard').offsetHeight;
    const next = event.key === 'ArrowUp' ? height - 24
      : event.key === 'ArrowDown' ? height + 24
      : event.key === 'Home' ? minTask : maxTask;
    splitRatio = Math.min(maxTask, Math.max(minTask, next)) / avail;
    saveSplit(splitRatio);
    applySplit(splitRatio);
    event.preventDefault();
  });

  window.addEventListener('resize', () => clampAndApplySplit());
  if (splitRatio !== null) clampAndApplySplit();
}

/* ---------------------------------------------------------- reference */

function renderReference() {
  const host = $('reference-body');
  host.textContent = '';
  for (const group of GROUPS) {
    const box = el('div', 'ref-group');
    box.append(el('h3', undefined, `${group.label} · ${group.zh}`));
    for (const item of ENTRIES.filter(e => e.group === group.id)) {
      const row = el('div', 'ref-item');
      const title = el('div', 't');
      title.append(document.createTextNode(item.title));
      title.append(el('span', 'zh', item.zh));
      row.append(title);
      row.append(el('code', undefined, item.syntax));
      if (item.note) row.append(el('p', 'note', item.note));
      box.append(row);
    }
    host.append(box);
  }
}

function setReference(open) {
  $('reference').hidden = !open;
  $('reference-toggle').setAttribute('aria-expanded', String(open));
  $('reference-toggle').classList.toggle('active', open);
}

function wireReference() {
  renderReference();
  $('reference-toggle').addEventListener('click', () => setReference($('reference').hidden));
  $('reference-close').addEventListener('click', () => setReference(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('reference').hidden) setReference(false);
  });
}

/* ------------------------------------------------------------- actions */

function collectFindings(text, task) {
  const suppressed = new Set(task.suppress ?? []);
  const all = [];
  for (const st of splitStatements(text)) {
    for (const f of police(st.text).findings) {
      if (!suppressed.has(f.code)) all.push({ ...f, start: st.start });
    }
  }
  return all;
}

async function seedTask(task) {
  await engine.resetSchema();
  if (task.seed) await engine.exec(task.seed);
}

async function selectTask(id) {
  const task = tasks.find(t => t.id === id);
  if (!task) return;
  if (current) store.saveBuffer(bufferKey(current), editor.getValue());
  current = task;

  renderTaskCard(task);
  renderList();
  editor.setValue(store.loadBuffer(bufferKey(task)) || '');
  $('verdict').hidden = true;
  renderResults(null);
  renderDiagnostics([], null);
  applyTaskFold();

  setBusy(true);
  try {
    await seedTask(task);
    await renderTree();
  } finally {
    setBusy(false);
  }
}

async function run() {
  if (!current || busy) return;
  const text = editor.getValue();
  store.saveBuffer(bufferKey(current), text);
  setBusy(true);
  try {
    const findings = collectFindings(text, current);
    const rejects = findings.filter(f => f.tier === 'reject');
    if (rejects.length) {
      renderDiagnostics(rejects, null);
      renderResults(null);
      return;
    }
    await seedTask(current);
    const result = await engine.runScript(text);
    renderResults(result);
    renderDiagnostics(findings, result);
    await renderTree();
  } finally {
    setBusy(false);
  }
}

async function check() {
  if (!current || busy) return;
  const text = editor.getValue();
  // A blank editor is not an attempt: an accidental click should not fill the
  // notebook with entries. Anything the student actually wrote counts.
  const attempted = text.trim().length > 0;
  store.saveBuffer(bufferKey(current), text);
  if (!attempted) {
    renderVerdict({ ok: false, verdict: 'empty', notes: [], kind: current.check });
    return;
  }
  setBusy(true);
  try {
    const findings = collectFindings(text, current);
    const rejects = findings.filter(f => f.tier === 'reject');
    if (rejects.length) {
      renderDiagnostics(rejects, null);
      renderVerdict({ ok: false, verdict: 'wrong', notes: rejects.map(r => ({ code: r.code, en: r.en, zh: r.zh })), kind: current.check });
      wrongBook = store.recordWrong(current.id);
      renderList();
      return;
    }
    const res = await checkAnswer(current, text);
    renderVerdict(res);
    renderDiagnostics(findings, null);
    if (res.ok) {
      done.add(current.id);
      store.markDone(current.id);
      wrongBook = store.markCorrected(current.id);
      renderProgress();
    } else {
      wrongBook = store.recordWrong(current.id);
    }
    renderList();
    await renderTree();
  } finally {
    setBusy(false);
  }
}

async function reset() {
  if (!current || busy) return;
  setBusy(true);
  try {
    await seedTask(current);
    $('verdict').hidden = true;
    renderResults(null);
    renderDiagnostics([], null);
    await renderTree();
    syncResultFold();
  } finally {
    setBusy(false);
  }
}

/* --------------------------------------------------------------- chrome */

function renderFontSize() {
  $('font-px').textContent = `${fontSize}px`;
  $('font-in').disabled = fontSize >= store.MAX_FONT;
  $('font-out').disabled = fontSize <= store.MIN_FONT;
}

function setFontSize(px) {
  fontSize = clampFont(px, store.MIN_FONT, store.MAX_FONT);
  store.saveFontSize(fontSize);
  editor?.updateOptions({ fontSize });
  renderFontSize();
}

function wireFontSize() {
  renderFontSize();
  $('font-in').addEventListener('click', () => setFontSize(fontSize + 1));
  $('font-out').addEventListener('click', () => setFontSize(fontSize - 1));
  let carry = 0;
  $('editor').addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    e.stopPropagation();
    const step = accumulateZoom(carry, e);
    carry = step.carry;
    if (step.whole) setFontSize(fontSize + step.whole);
  }, { capture: true, passive: false });
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  monaco?.editor.setTheme(theme === 'dark' ? 'vs-dark' : 'vs');
  store.saveTheme(theme);
}

function wireUi() {
  $('run').addEventListener('click', run);
  $('check').addEventListener('click', check);
  $('reset').addEventListener('click', reset);
  $('reset-progress').addEventListener('click', () => {
    const mistakes = Object.keys(wrongBook).length;
    if (!done.size && !mistakes) return;
    const message = `清除本机记录的 ${done.size} 道已通过题目和 ${mistakes} 道错题？草稿不会被删除。`;
    if (!window.confirm(message)) return;
    store.clearDone();
    store.clearWrongBook();
    done = new Set();
    wrongBook = {};
    wrongOnly = false;
    $('verdict').hidden = true;
    renderList();
    renderProgress();
    syncResultFold();
  });
  $('tab-all').addEventListener('click', () => {
    if (!wrongOnly) return;
    wrongOnly = false;
    renderList();
  });
  $('tab-wrong').addEventListener('click', () => {
    if (wrongOnly) return;
    wrongOnly = true;
    renderList();
  });
  $('theme').addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });
  let timer = null;
  editor.onDidChangeModelContent(() => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (current) store.saveBuffer(bufferKey(current), editor.getValue()); }, 250);
  });
}

function failBoot(message) {
  const boot = $('boot');
  boot.hidden = false;
  boot.textContent = '';
  const card = el('div', 'boot-card');
  card.append(el('p', undefined, 'Could not start the training ground'));
  card.append(el('p', 'boot-sub', message));
  boot.append(card);
}

async function start() {
  document.documentElement.dataset.theme = store.loadTheme();

  const vs = new URL('../vendor/monaco/vs', import.meta.url).href.replace(/\/$/, '');
  window.MonacoEnvironment = { getWorkerUrl: () => `${vs}/base/worker/workerMain.js` };
  window.require.config({ paths: { vs } });

  const editorReady = new Promise((resolve) => {
    window.require(['vs/editor/editor.main'], () => {
      monaco = window.monaco;
      registerLanguage(monaco);
      editor = monaco.editor.create($('editor'), {
        value: '',
        language: 'sql9618',
        theme: document.documentElement.dataset.theme === 'dark' ? 'vs-dark' : 'vs',
        automaticLayout: true,
        minimap: { enabled: false },
        fontSize,
        lineNumbersMinChars: 3,
        scrollBeyondLastLine: false,
        wordWrap: 'on',
        renderLineHighlight: 'all',
      });
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, run);
      resolve();
    });
  });

  try {
    await Promise.all([editorReady, engine.boot()]);
    tasks = await loadTasks(readFromModuleDir, 'training');
    order = new Map(sortTasks(tasks).map((task, index) => [task.id, index + 1]));
    done = new Set(store.loadDoneList());

    wireUi();
    wireFontSize();
    wireSidebar();
    wireFolds();
    wireResizer();
    wireReference();
    renderProgress();

    const firstUnfinished = tasks.find(t => !done.has(t.id)) ?? tasks[0];
    await selectTask(firstUnfinished.id);
    $('boot').hidden = true;
  } catch (e) {
    failBoot(String(e?.message ?? e));
  }
}

start();
