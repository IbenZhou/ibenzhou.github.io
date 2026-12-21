const DATA_LINE_MAX = 24;

// Prompts were hard-wrapped at the source; join a broken sentence back up but keep
// breaks that carry meaning: after a colon and around short data lines.
function looksLikeData(line) {
  const text = line.trim();
  if (!text || text.length > DATA_LINE_MAX) return false;
  if (/^[\d\s.,:;*#=+\-]+$/.test(text) && !/\.$/.test(text)) return true;
  if (/\s/.test(text)) return false;
  // A wrapped plain word ("suitable / message") is prose, not data.
  if (/^[a-z]+[.,;:]?$/.test(text)) return false;
  return !/[.,;:!?]$/.test(text);
}

// A sample line made only of inline-code spans, e.g. `Student(StudentID)`; consecutive
// ones are separate lines of output or calls and must not be run together.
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
  let out = '';
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (i > 0) {
      const previous = lines[i - 1].trim();
      const keepBreak = previous.endsWith(':')
        || looksLikeData(previous)
        || looksLikeData(line)
        || (isPureInlineCode(previous) && isPureInlineCode(line))
        || (isLabelledSample(previous) && isLabelledSample(line))
        || isStepLabel(line);
      out += keepBreak ? '\n' : ' ';
    }
    out += line;
  }
  return out;
}

const INLINE = /(`([^`\n]+)`|\*\*([^*\n]+)\*\*)/g;

function inlineNodes(text) {
  const fragment = document.createDocumentFragment();
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > last) fragment.append(text.slice(last, match.index));
    if (match[2] !== undefined) {
      const code = document.createElement('code');
      code.textContent = match[2];
      fragment.append(code);
    } else {
      const strong = document.createElement('strong');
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

function buildTable(rows) {
  const table = document.createElement('table');
  const parsed = rows.map((row) => row.replace(/^\s*\||\|\s*$/g, '').split('|').map((cell) => cell.trim()));
  const separator = parsed.length > 1 && parsed[1].every((cell) => /^:?-{2,}:?$/.test(cell));
  const header = parsed[0];
  const body = separator ? parsed.slice(2) : parsed.slice(1);
  const head = document.createElement('tr');
  for (const cell of header) {
    const th = document.createElement('th');
    th.appendChild(inlineNodes(cell));
    head.appendChild(th);
  }
  table.appendChild(head);
  for (const row of body) {
    const tr = document.createElement('tr');
    for (const cell of row) {
      const td = document.createElement('td');
      td.appendChild(inlineNodes(cell));
      tr.appendChild(td);
    }
    table.appendChild(tr);
  }
  return table;
}

// Bullets can wrap onto indented continuation lines and hold nested bullets.
function parseBullets(lines, i) {
  const list = document.createElement('ul');
  while (i < lines.length && isBullet(lines[i])) {
    const indent = lines[i].match(/^\s*/)[0].length;
    const itemLines = [lines[i].replace(/^\s*[-*]\s+/, '')];
    i += 1;
    let nested = null;
    while (i < lines.length) {
      const next = lines[i];
      if (next.trim() === '' || /^\s*```/.test(next)) break;
      const nextIndent = next.match(/^\s*/)[0].length;
      if (nextIndent <= indent) break;
      if (isBullet(next)) {
        const [sub, after] = parseBullets(lines, i);
        nested = sub;
        i = after;
        continue;
      }
      itemLines.push(next.replace(/^\s+/, ''));
      i += 1;
    }
    const li = document.createElement('li');
    li.appendChild(inlineNodes(joinSoft(itemLines)));
    if (nested) li.appendChild(nested);
    list.appendChild(li);
  }
  return [list, i];
}

// Prompts carry tables, bullet lists and numbered steps; render them as blocks
// instead of showing the markdown.
export function renderPrompt(text) {
  const fragment = document.createDocumentFragment();
  const lines = String(text ?? '').split('\n');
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
      const pre = document.createElement('pre');
      pre.className = 'code-block';
      pre.textContent = code.join('\n');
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
      const list = document.createElement('ol');
      while (i < lines.length && isNumbered(lines[i])) {
        const indent = lines[i].match(/^\s*/)[0].length;
        const itemLines = [lines[i].replace(/^\s*\d+\.\s+/, '')];
        i += 1;
        while (i < lines.length) {
          const next = lines[i];
          if (next.trim() === '' || /^\s*```/.test(next) || isNumbered(next) || isBullet(next)) break;
          if (next.match(/^\s*/)[0].length <= indent) break;
          itemLines.push(next.replace(/^\s+/, ''));
          i += 1;
        }
        const li = document.createElement('li');
        li.appendChild(inlineNodes(joinSoft(itemLines)));
        list.appendChild(li);
      }
      fragment.appendChild(list);
      continue;
    }

    if (!line.trim()) { i += 1; continue; }

    const paragraph = [];
    while (i < lines.length && lines[i].trim() !== '' && !isTableRow(lines[i]) && !isBullet(lines[i]) && !isNumbered(lines[i]) && !/^\s*```/.test(lines[i])) {
      paragraph.push(lines[i]);
      i += 1;
    }
    const p = document.createElement('p');
    p.appendChild(inlineNodes(joinSoft(paragraph)));
    fragment.appendChild(p);
  }

  return fragment;
}
