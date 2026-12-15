// Rendering for one progress-check case.
//
// Kept apart from practice.js so the page keeps nothing but wiring, and so this
// can be exercised without Monaco. Everything here builds DOM nodes and nothing
// else: `row` carries the verdict, the value that actually came out, and the
// value the bank expected.

// `row` shape, as assembled by the caller:
//   { entry, ok, note, index, ran, errored, actual, expected, program }
// `ran` is false when the signature check failed and nothing was executed — there
// is no actual value then, so the row shows the reason and no panel.
// `errored` is true when the case did run but threw: `actual` is then null, and
// comparing null against a golden line would print a nonsense diff.

export function caseRow(task, row) {
  const li = document.createElement("li");
  const head = document.createElement("div");
  head.className = "case-head";

  const mark = document.createElement("span");
  mark.className = row.ok ? "pass" : "fail";
  mark.textContent = row.ok ? "✓" : "✗";

  const label = document.createElement("span");
  label.className = "label";
  label.textContent = row.entry.label;

  head.append(mark, label);
  if (row.note) {
    const note = document.createElement("span");
    note.className = "note";
    note.textContent = row.note;
    head.appendChild(note);
  }
  li.appendChild(head);
  if (!row.ran) return li;

  // Under the head, not inside it: a flex row would squeeze the expanded body
  // onto the case line instead of letting it take its own width.
  const title = row.errored ? "运行报错" : (row.ok ? "运行详情" : "实际 / 预期");
  li.appendChild(disclosure(title, (body) => {
    if (row.errored) {
      // Nothing ran to completion, so there is no output to compare. The error
      // itself is the debugging information here.
      body.appendChild(detailBlock("报错信息", row.note || "运行失败", "bad"));
      appendContext(body, task, row);
      if (row.program) body.appendChild(copyRow(row.program));
      return;
    }
    const same = String(row.actual) === String(row.expected);
    if (typeof row.entry.check === "function") {
      // A predicate case has no golden text: the requirement is the expectation.
      body.appendChild(detailBlock("本题要求", row.expected || row.entry.expect || "", null));
      body.appendChild(detailBlock(`实际输出${emptyHint(row.actual)}`, row.actual ?? "", row.ok ? "ok" : "bad"));
    } else {
      body.appendChild(detailBlock(`实际输出${emptyHint(row.actual)}`, row.actual ?? "", same ? "ok" : "bad"));
      body.appendChild(detailBlock(`预期输出${emptyHint(row.expected)}`, row.expected ?? "", same ? "ok" : "bad"));
      if (!same) body.appendChild(diffBlock(row.actual ?? "", row.expected ?? ""));
    }

    appendContext(body, task, row);

    if (row.program) body.appendChild(copyRow(row.program));
  }, !row.ok));

  return li;
}

// The inputs and files a case was run against: without them the numbers in the
// comparison cannot be reproduced by hand.
function appendContext(body, task, row) {
  const inputs = row.entry.inputs || [];
  if (inputs.length) {
    body.appendChild(detailBlock(`输入（${inputs.length} 行）`, inputs.join("\n"), null));
  }

  const files = row.entry.files || task.files;
  const names = Object.keys(files || {});
  if (names.length) {
    const text = names.map((name) => {
      const lines = files[name];
      const content = Array.isArray(lines) ? lines.join("\n") : String(lines);
      return `── ${name} ──\n${content}`;
    }).join("\n\n");
    body.appendChild(detailBlock("题目文件", text, null));
  }
}

function emptyHint(value) {
  return value === "" ? "（空）" : "";
}

// Native <details> keeps its own open state, so re-checking does not fight the
// student's expand/collapse choices.
function disclosure(text, fill, open) {
  const wrap = document.createElement("details");
  wrap.className = "case-detail";
  wrap.open = !!open;
  const summary = document.createElement("summary");
  summary.textContent = text;
  wrap.appendChild(summary);
  const body = document.createElement("div");
  body.className = "case-body";
  fill(body);
  wrap.appendChild(body);
  return wrap;
}

function detailBlock(title, text, tone) {
  const block = document.createElement("div");
  block.className = "case-block";
  const heading = document.createElement("span");
  heading.className = "case-block-title";
  heading.textContent = title;
  const pre = document.createElement("pre");
  pre.textContent = text;
  if (tone) pre.classList.add(tone);
  block.append(heading, pre);
  return block;
}

// Line by line, because "输出与预期不符" on its own says nothing about which line
// went wrong. Only differing lines are listed, with the first one called out.
export function diffBlock(actual, expected) {
  const got = String(actual).split("\n");
  const want = String(expected).split("\n");
  const count = Math.max(got.length, want.length);
  const lines = [];
  let firstBad = -1;
  for (let i = 0; i < count; i += 1) {
    const a = got[i];
    const b = want[i];
    if (a === b) continue;
    if (firstBad === -1) firstBad = i;
    lines.push(`第 ${i + 1} 行`);
    lines.push(`  实际: ${a === undefined ? "（没有这一行）" : JSON.stringify(a)}`);
    lines.push(`  预期: ${b === undefined ? "（没有这一行）" : JSON.stringify(b)}`);
  }
  if (!lines.length) return detailBlock("逐行对比", "实际输出与预期输出完全一致。", "ok");
  return detailBlock(
    `逐行对比（共 ${count} 行，第 1 处差异在第 ${firstBad + 1} 行）`,
    lines.join("\n"),
    "bad",
  );
}

// Reproducing a failing case needs the wrapper exactly as the judge built it,
// setup and check block included. This copies; it never writes into the editor,
// because that would discard the attempt being debugged.
function copyRow(program) {
  const bar = document.createElement("div");
  bar.className = "case-copy";
  const button = document.createElement("button");
  const lineCount = String(program).replace(/\s+$/, "").split("\n").length;
  const label = () => { button.textContent = `复制完整程序（${lineCount} 行）`; };
  label();
  button.addEventListener("click", async () => {
    const done = (text) => { button.textContent = text; setTimeout(label, 1600); };
    try {
      await navigator.clipboard.writeText(program);
      done("已复制到剪贴板");
    } catch {
      // No clipboard permission, or an insecure context: select the text rather
      // than leaving the click with no visible effect. Reuse the block rather
      // than stacking another one on each click.
      let pre = bar.querySelector(".case-clipboard");
      if (!pre) {
        pre = document.createElement("pre");
        pre.className = "case-clipboard";
        bar.appendChild(pre);
      }
      pre.textContent = program;
      const range = document.createRange();
      range.selectNodeContents(pre);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      done("已选中，按 Ctrl/Cmd+C 复制");
    }
  });
  bar.appendChild(button);
  return bar;
}
