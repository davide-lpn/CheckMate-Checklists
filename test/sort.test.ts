import { test } from "node:test";
import assert from "node:assert/strict";
import { sortChecklist } from "../src/sort.ts";

const opts = { todoHeading: "To do", doneHeading: "Done" };
const s = (t: string) => sortChecklist(t, opts).text;

test("sorts both sections and moves items", () => {
  const input = [
    "---", "list: sorted", "---", "# Spesa", "", "## To do",
    "- [ ] pane", "- [x] Burro", "- [ ] àcqua", "- [ ] Zucchine", "- [ ] 10 uova", "- [ ] 2 limoni", "",
    "## Done", "- [x] latte", "- [ ] Mele", "- [x] caffè", "",
  ].join("\n");
  const expected = [
    "---", "list: sorted", "---", "# Spesa", "", "## To do",
    "- [ ] 2 limoni", "- [ ] 10 uova", "- [ ] àcqua", "- [ ] Mele", "- [ ] pane", "- [ ] Zucchine", "",
    "## Done", "- [x] Burro", "- [x] caffè", "- [x] latte", "",
  ].join("\n");
  assert.equal(s(input), expected);
  assert.equal(s(expected), expected); // idempotent
});

test("children move with parent, empty item at cursor stays last, extras kept", () => {
  const input = ["## To do", "- [ ] ", "- [ ] b", "  - note on b", "- [ ] a", "", "Some text", "", "## Done", ""].join("\n");
  assert.equal(sortChecklist(input, opts, undefined, 1).text,
    ["## To do", "- [ ] a", "- [ ] b", "  - note on b", "- [ ] ", "", "Some text", "", "## Done", "- [x] ", ""].join("\n"));
  // Not at the cursor: the empty item is tidied away.
  assert.equal(s(input), ["## To do", "- [ ] a", "- [ ] b", "  - note on b", "", "Some text", "", "## Done", "- [x] ", ""].join("\n"));
});

test("empty sections get one ready empty item, extra empties collapse", () => {
  assert.equal(s("## To do\n\n## Done\n- [x] a"), "## To do\n- [ ] \n\n## Done\n- [x] a");
  assert.equal(s("## To do\n- [ ] \n- [ ] \n\n## Done\n- [x] a"), "## To do\n- [ ] \n\n## Done\n- [x] a");
  const ready = "## To do\n- [ ] \n\n## Done\n- [x] ";
  assert.equal(s(ready), ready);
});

test("creates Done section when missing", () => {
  assert.equal(s("## To do\n- [x] b\n- [ ] a"), "## To do\n- [ ] a\n\n## Done\n- [x] b");
});

test("creates To do section when missing", () => {
  assert.equal(s("# T\n\n## Done\n- [x] b\n- [ ] a\n"), "# T\n\n## To do\n- [ ] a\n\n## Done\n- [x] b\n");
});

test("no headings: untouched", () => {
  const t = "- [x] b\n- [ ] a";
  assert.equal(sortChecklist(t, opts).changed, false);
});

test("other sections untouched, line map", () => {
  const input = "## To do\n- [ ] b\n- [ ] a\n\n## Done\n\n## Notes\n- [ ] z\n- [ ] y";
  const r = sortChecklist(input, opts);
  assert.equal(r.text, "## To do\n- [ ] a\n- [ ] b\n\n## Done\n- [x] \n\n## Notes\n- [ ] z\n- [ ] y");
  assert.equal(r.lineMap[1], 2);
  assert.equal(r.lineMap[2], 1);
});

const manual = { todoHeading: "To do", doneHeading: "Done", todoAZ: false, doneAZ: false };

test("manual: arrivals go to the top, others keep order", () => {
  const input = ["## To do", "- [ ] c", "- [x] b", "- [ ] a", "", "## Done", "- [x] z", "- [ ] y", "- [x] m"].join("\n");
  assert.equal(sortChecklist(input, manual).text,
    ["## To do", "- [ ] y", "- [ ] c", "- [ ] a", "", "## Done", "- [x] b", "- [x] z", "- [x] m"].join("\n"));
});

test("manual: new items go to the top, empty item stays, known items keep order", () => {
  const input = ["## To do", "- [ ] c", "- [ ] a", "- [ ] new", "- [ ] ", "", "## Done"].join("\n");
  const known = new Set([1, 2]);
  assert.equal(sortChecklist(input, manual, known, 4).text,
    ["## To do", "- [ ] new", "- [ ] c", "- [ ] a", "- [ ] ", "", "## Done", "- [x] "].join("\n"));
});

test("mixed: To do A-Z, Done manual", () => {
  const input = ["## To do", "- [ ] c", "- [x] b", "- [ ] a", "", "## Done", "- [x] z", "- [x] m"].join("\n");
  assert.equal(sortChecklist(input, { ...manual, todoAZ: true }).text,
    ["## To do", "- [ ] a", "- [ ] c", "", "## Done", "- [x] b", "- [x] z", "- [x] m"].join("\n"));
});

import { moveItem, sectionBefore } from "../src/sort.ts";

test("moveItem across sections ticks and carries children", () => {
  const t = ["## To do", "- [ ] a", "  - child", "- [ ] b", "", "## Done", "- [x] c"].join("\n");
  const r = moveItem(t, 1, 7, "done")!;
  assert.equal(r.text, ["## To do", "- [ ] b", "", "## Done", "- [x] c", "- [x] a", "  - child"].join("\n"));
  assert.equal(moveItem(t, 1, 3, "todo"), null);
  const back = moveItem(t, 6, 1, "todo")!;
  assert.equal(back.text, ["## To do", "- [ ] c", "- [ ] a", "  - child", "- [ ] b", "", "## Done"].join("\n"));
  assert.equal(sectionBefore(t.split("\n"), 6, opts), "done");
  assert.equal(sectionBefore(t.split("\n"), 5, opts), "todo");
});

import { setSectionChecked } from "../src/sort.ts";

test("check all / uncheck all per section", () => {
  const t = ["## To do", "- [ ] b", "  - [ ] child", "- [ ] a", "", "## Done", "- [x] c", "", "## Notes", "- [ ] z"].join("\n");
  const all = setSectionChecked(t, "todo", manual);
  assert.equal(all.text, ["## To do", "- [ ] ", "", "## Done", "- [x] b", "  - [ ] child", "- [x] a", "- [x] c", "", "## Notes", "- [ ] z"].join("\n"));
  const back = setSectionChecked(all.text, "done", manual);
  assert.equal(back.text, ["## To do", "- [ ] b", "  - [ ] child", "- [ ] a", "- [ ] c", "", "## Done", "- [x] ", "", "## Notes", "- [ ] z"].join("\n"));
  const az = setSectionChecked(t, "todo", { ...manual, doneAZ: true });
  assert.equal(az.text.split("\n").slice(4, 8).join("|"), "- [x] a|- [x] b|  - [ ] child|- [x] c");
});

import { findMatches, pullExisting, mergeDuplicates } from "../src/sort.ts";

test("findMatches ignores case/accents, ranks exact first", () => {
  const t = ["## To do", "- [ ] Latte intero", "- [ ] new", "", "## Done", "- [x] latte", "- [x] caffè"].join("\n");
  const m = findMatches(t, "LAT", 2, opts);
  assert.deepEqual(m.map((x) => x.text), ["latte", "Latte intero"]);
  assert.equal(findMatches(t, "latte", 2, opts)[0].exact, true);
  assert.deepEqual(findMatches(t, "caffe", 2, opts).map((x) => x.section), ["done"]);
});

test("pullExisting moves item from Done to the typing line, unchecked", () => {
  const t = ["## To do", "- [ ] pane", "- [ ] lat", "", "## Done", "- [x] latte", "  - parzialmente scremato"].join("\n");
  const r = pullExisting(t, 2, 5, opts)!;
  assert.equal(r.text, ["## To do", "- [ ] pane", "- [ ] latte", "  - parzialmente scremato", "", "## Done"].join("\n"));
  assert.equal(r.at, 2);
});

test("mergeDuplicates: typed exact duplicate replaced by the existing one", () => {
  const t = ["## To do", "- [ ] Latte", "- [ ] pane", "", "## Done", "- [x] latte"].join("\n");
  const r = mergeDuplicates(t, manual, new Set([2, 5]));
  assert.equal(r.text, ["## To do", "- [ ] latte", "- [ ] pane", "", "## Done"].join("\n"));
  assert.deepEqual([...r.known], [2]);
  const none = mergeDuplicates(t, manual, new Set([1, 2, 5]));
  assert.equal(none.text, t);
});
