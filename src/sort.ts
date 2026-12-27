// Pure sorting logic for sorted checklist notes. No Obsidian imports, so it can be tested in Node.

export interface SortOptions {
	todoHeading: string; // heading text without the leading #'s, e.g. "To do"
	doneHeading: string; // e.g. "Done"
	locale?: string; // BCP 47 tag; empty or undefined = system default
	todoAZ?: boolean; // sort the open items A to Z (default true)
	doneAZ?: boolean; // sort the checked items A to Z (default true)
}

export interface SortResult {
	text: string;
	changed: boolean;
	// For each line index of the input, the line index it has in the output (or -1 if dropped).
	lineMap: number[];
}

interface Line {
	text: string;
	orig: number; // original line index, or -1 for lines we created
}

interface Item {
	lines: Line[]; // first line is the checkbox line, the rest are its indented children
	done: boolean;
	key: string;
}

const TASK_RE = /^[-*+] \[(.)\]/;
const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;

/** Checkbox status of a task line ("x", " ", ...), or null when the line is not a task. */
export function taskStatus(line: string): string | null {
	const m = /^\s*[-*+] \[(.)\]/.exec(line);
	return m ? m[1] : null;
}

function isDone(status: string): boolean {
	return status !== " ";
}

/** Text used for sorting: the item text without leading markdown decoration. */
function sortKey(line: string): string {
	return line
		.replace(/^[-*+] \[.\]\s*/, "")
		.replace(/^[\s*_~=`>!["'(]+/, "")
		.trim();
}

function normalize(s: string): string {
	return s.trim().replace(/\s+/g, " ").toLowerCase();
}

function makeCollator(locale?: string): Intl.Collator {
	try {
		return new Intl.Collator(locale || undefined, { sensitivity: "base", numeric: true });
	} catch {
		return new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
	}
}

interface Section {
	headingIdx: number; // index of the heading line in `lines`
	end: number; // exclusive end index (next heading or end of file)
}

function findSection(lines: Line[], start: number, name: string): Section | null {
	const wanted = normalize(name);
	for (let i = start; i < lines.length; i++) {
		const m = HEADING_RE.exec(lines[i].text);
		if (m && normalize(m[2]) === wanted) {
			let end = i + 1;
			while (end < lines.length && !HEADING_RE.test(lines[end].text)) end++;
			return { headingIdx: i, end };
		}
	}
	return null;
}

interface ParsedBody {
	preamble: Line[]; // lines before the first item
	items: Item[];
	extras: Line[]; // non-item lines found after the first item
	trailingBlanks: number;
}

function parseBody(body: Line[]): ParsedBody {
	let trailingBlanks = 0;
	let last = body.length;
	while (last > 0 && body[last - 1].text.trim() === "") {
		last--;
		trailingBlanks++;
	}
	const preamble: Line[] = [];
	const items: Item[] = [];
	const extras: Line[] = [];
	let i = 0;
	while (i < last && !TASK_RE.test(body[i].text)) preamble.push(body[i++]);
	let current: Item | null = null;
	for (; i < last; i++) {
		const line = body[i];
		const m = TASK_RE.exec(line.text);
		if (m) {
			current = { lines: [line], done: isDone(m[1]), key: sortKey(line.text) };
			items.push(current);
		} else if (line.text.trim() === "") {
			// Blank lines inside the list are dropped, unless they separate indented children.
			const next = body[i + 1];
			if (current && next && /^\s+\S/.test(next.text)) current.lines.push(line);
			else current = null;
		} else if (current && /^\s/.test(line.text)) {
			current.lines.push(line);
		} else {
			current = null;
			extras.push(line);
		}
	}
	return { preamble, items, extras, trailingBlanks };
}

function sortItems(items: Item[], collator: Intl.Collator): Item[] {
	const filled = items.filter((it) => it.key !== "");
	const empty = items.filter((it) => it.key === "");
	filled.sort((a, b) => collator.compare(a.key, b.key) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
	// Empty items (one you've just started typing) stay at the end until they get text.
	return filled.concat(empty);
}

function renderBody(p: ParsedBody, items: Item[], hasNextSection: boolean): Line[] {
	const out: Line[] = [...p.preamble];
	for (const it of items) out.push(...it.lines);
	if (p.extras.length) {
		if (out.length) out.push({ text: "", orig: -1 });
		out.push(...p.extras);
	}
	let blanks = p.trailingBlanks;
	if (hasNextSection && blanks === 0 && out.length) blanks = 1;
	for (let b = 0; b < blanks; b++) out.push({ text: "", orig: -1 });
	return out;
}

/** Returns true when the text has at least one of the two section headings. */
export function hasSections(text: string, opts: SortOptions): boolean {
	const lines = text.split("\n").map((t, i) => ({ text: t, orig: i }));
	return !!(findSection(lines, 0, opts.todoHeading) || findSection(lines, 0, opts.doneHeading));
}

/** An item with no text and no children: the line you are about to type in. */
function isBlankItem(it: Item): boolean {
	return it.key === "" && it.lines.length === 1;
}

/**
 * Keeps exactly one empty item in a section that has no items (adding one when needed), so you
 * can start typing right away. In a section with items, drops empty items except the one at the
 * cursor (`keepLine`).
 */
function withReadyItem(items: Item[], status: string, keepLine?: number): Item[] {
	const atCursor = (it: Item) => keepLine !== undefined && it.lines[0].orig === keepLine;
	if (items.some((it) => !isBlankItem(it))) return items.filter((it) => !isBlankItem(it) || atCursor(it));
	if (items.length) return [items.find(atCursor) ?? items[0]];
	return [{ lines: [{ text: `- [${status}] `, orig: -1 }], done: status !== " ", key: "" }];
}

/**
 * Order for a section that is not sorted A to Z: items that just arrived from the other section
 * and new items (not in `known`) go to the top, everything else keeps its order.
 * Empty items stay where they are until they get text.
 */
function manualOrder(stayers: Item[], arrivals: Item[], known?: Set<number>): Item[] {
	const isNew = (it: Item) => known !== undefined && it.key !== "" && !known.has(it.lines[0].orig);
	const top = [...arrivals, ...stayers.filter(isNew)];
	return top.concat(stayers.filter((it) => !isNew(it)));
}

/**
 * Sorts a checklist note.
 * `known` holds the line indices of items that already existed at the last sort; any other item
 * counts as new. Leave it out to treat every item as known.
 * `keepLine` is the line the cursor is on: an empty item there is kept even when its section has
 * other items (you are about to type in it). Other empty items are removed, except that a section
 * with no items always keeps (or gets) one empty item, ready to type in.
 */
export function sortChecklist(text: string, opts: SortOptions, known?: Set<number>, keepLine?: number): SortResult {
	const input = text.split("\n");
	const identity = input.map((_, i) => i);
	const lines: Line[] = input.map((t, i) => ({ text: t, orig: i }));

	// Skip frontmatter when looking for headings.
	let start = 0;
	if (lines[0]?.text === "---") {
		const close = lines.findIndex((l, i) => i > 0 && (l.text === "---" || l.text === "..."));
		if (close > 0) start = close + 1;
	}

	const todo = findSection(lines, start, opts.todoHeading);
	const done = findSection(lines, start, opts.doneHeading);
	if (!todo && !done) return { text, changed: false, lineMap: identity };

	const collator = makeCollator(opts.locale);
	const todoBody = todo ? parseBody(lines.slice(todo.headingIdx + 1, todo.end)) : null;
	const doneBody = done ? parseBody(lines.slice(done.headingIdx + 1, done.end)) : null;

	const inTodo = todoBody?.items ?? [];
	const inDone = doneBody?.items ?? [];
	const openItems =
		opts.todoAZ === false
			? manualOrder(inTodo.filter((it) => !it.done), inDone.filter((it) => !it.done), known)
			: sortItems([...inTodo, ...inDone].filter((it) => !it.done), collator);
	const doneItems =
		opts.doneAZ === false
			? manualOrder(inDone.filter((it) => it.done), inTodo.filter((it) => it.done), known)
			: sortItems([...inTodo, ...inDone].filter((it) => it.done), collator);
	const openList = withReadyItem(openItems, " ", keepLine);
	const doneList = withReadyItem(doneItems, "x", keepLine);

	const out: Line[] = [];
	const emptyBody: ParsedBody = { preamble: [], items: [], extras: [], trailingBlanks: 0 };

	const todoHeadingLine = (): Line => ({ text: `## ${opts.todoHeading}`, orig: -1 });
	const doneHeadingLine = (): Line => ({ text: `## ${opts.doneHeading}`, orig: -1 });

	if (todo && done) {
		const [first, second] = todo.headingIdx < done.headingIdx ? [todo, done] : [done, todo];
		const firstIsTodo = first === todo;
		out.push(...lines.slice(0, first.headingIdx + 1));
		out.push(
			...renderBody(firstIsTodo ? todoBody! : doneBody!, firstIsTodo ? openList : doneList, true),
		);
		out.push(...lines.slice(first.end, second.headingIdx + 1));
		out.push(
			...renderBody(
				firstIsTodo ? doneBody! : todoBody!,
				firstIsTodo ? doneList : openList,
				second.end < lines.length,
			),
		);
		out.push(...lines.slice(second.end));
	} else if (todo) {
		// Only "To do" exists: create "Done" right after it when something is checked.
		const hasNext = todo.end < lines.length;
		out.push(...lines.slice(0, todo.headingIdx + 1));
		if (doneList.length) {
			out.push(...renderBody(todoBody!, openList, true));
			out.push(doneHeadingLine());
			out.push(...renderBody(emptyBody, doneList, hasNext));
		} else {
			out.push(...renderBody(todoBody!, openList, hasNext));
		}
		out.push(...lines.slice(todo.end));
	} else if (done) {
		// Only "Done" exists: create "To do" just before it when something is unchecked.
		out.push(...lines.slice(0, done.headingIdx));
		if (openList.length) {
			if (out.length && out[out.length - 1].text.trim() !== "") out.push({ text: "", orig: -1 });
			out.push(todoHeadingLine());
			out.push(...renderBody(emptyBody, openList, true));
		}
		out.push(lines[done.headingIdx]);
		out.push(...renderBody(doneBody!, doneList, done.end < lines.length));
		out.push(...lines.slice(done.end));
	}

	const newText = out.map((l) => l.text).join("\n");
	const lineMap = new Array<number>(input.length).fill(-1);
	out.forEach((l, i) => {
		if (l.orig >= 0) lineMap[l.orig] = i;
	});
	return { text: newText, changed: newText !== text, lineMap };
}

/** True for a top-level checkbox line ("- [ ] ..."). */
export function isTopTask(line: string): boolean {
	return TASK_RE.test(line);
}

export function isHeading(line: string): boolean {
	return HEADING_RE.test(line);
}

/**
 * Which list section a position belongs to: the nearest heading above line index `idx`
 * (exclusive), or null when that heading is neither section.
 */
export function sectionBefore(lines: string[], idx: number, opts: SortOptions): "todo" | "done" | null {
	let fmEnd = 0;
	if (lines[0] === "---") {
		const close = lines.findIndex((l, i) => i > 0 && (l === "---" || l === "..."));
		if (close > 0) fmEnd = close + 1;
	}
	for (let i = Math.min(idx, lines.length) - 1; i >= fmEnd; i--) {
		const m = HEADING_RE.exec(lines[i]);
		if (!m) continue;
		const name = normalize(m[2]);
		if (name === normalize(opts.todoHeading)) return "todo";
		if (name === normalize(opts.doneHeading)) return "done";
		return null;
	}
	return null;
}

/** Last line index of the item starting at `idx` (the item plus its indented children). */
export function itemEnd(lines: string[], idx: number): number {
	let end = idx;
	while (end + 1 < lines.length && /^\s+\S/.test(lines[end + 1])) end++;
	return end;
}

/**
 * Moves the item at `from` so it sits before line index `insertAt`, and sets its checkbox to
 * match the section it lands in. Returns null when the move changes nothing.
 */
export function moveItem(
	text: string,
	from: number,
	insertAt: number,
	target: "todo" | "done",
): { text: string; lineMap: number[] } | null {
	const lines = text.split("\n");
	const end = itemEnd(lines, from);
	if (insertAt >= from && insertAt <= end + 1) return null;
	const idx = lines.map((_, i) => i);
	const block = idx.slice(from, end + 1);
	const rest = idx.filter((i) => i < from || i > end);
	const at = insertAt > end ? insertAt - block.length : insertAt;
	const order = [...rest.slice(0, at), ...block, ...rest.slice(at)];
	const out = order.map((i) => lines[i]);
	const first = order.indexOf(from);
	out[first] = out[first].replace(/^([-*+] \[)(.)(\])/, (_m, a: string, s: string, b: string) => {
		const done = s !== " ";
		if (target === "todo" && done) return `${a} ${b}`;
		if (target === "done" && !done) return `${a}x${b}`;
		return `${a}${s}${b}`;
	});
	const lineMap = new Array<number>(lines.length);
	order.forEach((orig, i) => (lineMap[orig] = i));
	return { text: out.join("\n"), lineMap };
}

/**
 * Ticks every item in the open section (section "todo") or unticks every item in the checked
 * section (section "done"), then sorts, which moves them all to the other section.
 */
export function setSectionChecked(text: string, section: "todo" | "done", opts: SortOptions): SortResult {
	const lines = text.split("\n");
	const out = lines.map((line, i) => {
		if (!TASK_RE.test(line) || sectionBefore(lines, i, opts) !== section) return line;
		return line.replace(/^([-*+] \[)(.)(\])/, (_m, a: string, s: string, b: string) => {
			if (section === "todo") return s === " " ? `${a}x${b}` : `${a}${s}${b}`;
			return `${a} ${b}`;
		});
	});
	const result = sortChecklist(out.join("\n"), opts);
	return { ...result, changed: result.text !== text };
}

/** Text of an item for matching: lower case, no accents, single spaces. */
export function matchKey(line: string): string {
	return sortKey(line)
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/\s+/g, " ")
		.trim();
}

export interface ExistingItem {
	line: number; // 0-based line index
	text: string; // item text without the checkbox
	section: "todo" | "done";
	exact: boolean;
}

/** Items in the two sections whose text contains `query` (exact and prefix matches first). */
export function findMatches(text: string, query: string, skipLine: number, opts: SortOptions, limit = 8): ExistingItem[] {
	const q = matchKey(`- [ ] ${query}`);
	if (!q) return [];
	const lines = text.split("\n");
	const found: (ExistingItem & { rank: number })[] = [];
	lines.forEach((line, i) => {
		if (i === skipLine || !TASK_RE.test(line)) return;
		const section = sectionBefore(lines, i, opts);
		if (!section) return;
		const key = matchKey(line);
		if (!key) return;
		const at = key.indexOf(q);
		if (at < 0) return;
		const exact = key === q;
		found.push({ line: i, text: sortKey(line), section, exact, rank: exact ? 0 : at === 0 ? 1 : 2 });
	});
	found.sort((a, b) => a.rank - b.rank || a.text.localeCompare(b.text));
	return found.slice(0, limit).map(({ rank: _rank, ...rest }) => rest);
}

/**
 * Replaces the line being typed (`current`) with an existing item (`existing`, with its children),
 * removing the item from where it was. Its checkbox is set to match the section of `current`.
 */
export function pullExisting(
	text: string,
	current: number,
	existing: number,
	opts: SortOptions,
): { text: string; lineMap: number[]; at: number } | null {
	const lines = text.split("\n");
	if (current === existing || !TASK_RE.test(lines[existing])) return null;
	const target = sectionBefore(lines, current, opts);
	if (!target) return null;
	const end = itemEnd(lines, existing);
	if (current > existing && current <= end) return null;
	const block = lines.map((_, i) => i).slice(existing, end + 1);
	const order: number[] = [];
	lines.forEach((_, i) => {
		if (i >= existing && i <= end) return;
		if (i === current) order.push(...block);
		else order.push(i);
	});
	const out = order.map((i) => lines[i]);
	const at = order.indexOf(existing);
	out[at] = out[at].replace(/^([-*+] \[)(.)(\])/, (_m, a: string, _s: string, b: string) =>
		`${a}${target === "done" ? "x" : " "}${b}`,
	);
	const lineMap = new Array<number>(lines.length).fill(-1);
	order.forEach((orig, i) => (lineMap[orig] = i));
	lineMap[current] = at;
	return { text: out.join("\n"), lineMap, at };
}

/**
 * When a new item (not in `known`) has exactly the same text as an existing item, the existing
 * item takes its place instead of keeping a duplicate. Returns the merged text, a line map from
 * the input, and the known set for the result (merged items count as new).
 */
export function mergeDuplicates(
	text: string,
	opts: SortOptions,
	known: Set<number>,
): { text: string; lineMap: number[]; known: Set<number> } {
	let cur = text;
	let map = text.split("\n").map((_, i) => i);
	let kn = new Set(known);
	for (let guard = 0; guard < 100; guard++) {
		const lines = cur.split("\n");
		let merged = false;
		for (let i = 0; i < lines.length && !merged; i++) {
			if (kn.has(i) || !TASK_RE.test(lines[i]) || !sectionBefore(lines, i, opts)) continue;
			const key = matchKey(lines[i]);
			if (!key) continue;
			const twin = lines.findIndex(
				(l, j) => j !== i && kn.has(j) && TASK_RE.test(l) && sectionBefore(lines, j, opts) && matchKey(l) === key,
			);
			if (twin < 0) continue;
			const r = pullExisting(cur, i, twin, opts);
			if (!r) continue;
			const next = new Set<number>();
			kn.forEach((k) => {
				const m = r.lineMap[k];
				if (m >= 0 && k !== twin) next.add(m);
			});
			kn = next;
			map = map.map((m) => (m >= 0 ? r.lineMap[m] : -1));
			cur = r.text;
			merged = true;
		}
		if (!merged) break;
	}
	return { text: cur, lineMap: map, known: kn };
}
