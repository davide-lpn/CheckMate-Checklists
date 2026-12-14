import { RangeSetBuilder } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { Editor, editorInfoField, TFile } from "obsidian";
import { isHeading, isTopTask, itemEnd, moveItem, sectionBefore, SortOptions, taskStatus } from "./sort";

export interface ListHost {
	isListNote(file: TFile): boolean;
	sortOptions(file: TFile | null): SortOptions;
	/** Sorts the note in the editor. `known` lists line indices of items that are not new. */
	sortEditor(editor: Editor, file: TFile | null, known?: Set<number>): boolean;
	noteSeen(file: TFile): void;
	toggleSectionAZ(file: TFile, section: "todo" | "done"): Promise<void>;
	/** Checks every item of the open section, or unchecks every item of the checked section. */
	setSectionChecked(editor: Editor, file: TFile, section: "todo" | "done"): void;
}

/** Replaces only the lines that differ, and keeps the cursor on the line it was on (via lineMap). */
export function applyLines(editor: Editor, oldText: string, newText: string, lineMap: number[]) {
	const oldLines = oldText.split("\n");
	const newLines = newText.split("\n");
	const minLen = Math.min(oldLines.length, newLines.length);
	let prefix = 0;
	while (prefix < minLen && oldLines[prefix] === newLines[prefix]) prefix++;
	prefix = Math.min(prefix, minLen - 1);
	let suffix = 0;
	while (
		suffix < minLen - 1 - prefix &&
		oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
	)
		suffix++;
	const oldLast = oldLines.length - 1 - suffix;
	const newLast = newLines.length - 1 - suffix;

	const cursor = editor.getCursor();
	let line = lineMap[cursor.line] ?? -1;
	if (line < 0) line = Math.min(cursor.line, newLines.length - 1);
	const ch = Math.min(cursor.ch, newLines[line].length);

	editor.transaction({
		changes: [
			{
				from: { line: prefix, ch: 0 },
				to: { line: oldLast, ch: oldLines[oldLast].length },
				text: newLines.slice(prefix, newLast + 1).join("\n"),
			},
		],
		selection: { from: { line, ch } },
	});
}

class HandleWidget extends WidgetType {
	constructor(private readonly onStart: (el: HTMLElement, e: PointerEvent) => void) {
		super();
	}
	eq(other: WidgetType) {
		return other instanceof HandleWidget;
	}
	toDOM() {
		const el = createSpan({ cls: "checkmate-checklists-handle", text: "⠿" });
		el.setAttribute("aria-label", "Drag to move");
		el.addEventListener("pointerdown", (e) => this.onStart(el, e));
		return el;
	}
	ignoreEvent() {
		return true;
	}
}

/** The "A–Z" switch drawn at the end of each section heading. */
class AzWidget extends WidgetType {
	constructor(
		private readonly section: "todo" | "done",
		private readonly on: boolean,
		private readonly onToggle: (section: "todo" | "done") => void,
	) {
		super();
	}
	eq(other: WidgetType) {
		return other instanceof AzWidget && other.section === this.section && other.on === this.on;
	}
	toDOM() {
		const el = createSpan({ cls: "checkmate-checklists-az", text: "A–Z" });
		el.toggleClass("is-on", this.on);
		el.setAttribute(
			"aria-label",
			this.on ? "Sorted A to Z. Tap to keep your own order." : "Your own order. Tap to sort A to Z.",
		);
		el.addEventListener("mousedown", (e) => e.preventDefault());
		el.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.onToggle(this.section);
		});
		return el;
	}
	ignoreEvent() {
		return true;
	}
}

/** The "Check all" / "Uncheck all" button drawn at the end of each section heading. */
class AllWidget extends WidgetType {
	constructor(
		private readonly section: "todo" | "done",
		private readonly onClick: (section: "todo" | "done") => void,
	) {
		super();
	}
	eq(other: WidgetType) {
		return other instanceof AllWidget && other.section === this.section;
	}
	toDOM() {
		const label = this.section === "todo" ? "Check all" : "Uncheck all";
		const el = createSpan({ cls: "checkmate-checklists-all", text: label });
		el.setAttribute(
			"aria-label",
			this.section === "todo" ? "Check every item in this section" : "Uncheck every item in this section",
		);
		el.addEventListener("mousedown", (e) => e.preventDefault());
		el.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.onClick(this.section);
		});
		return el;
	}
	ignoreEvent() {
		return true;
	}
}

interface DragState {
	from: number; // 0-based line index of the dragged item
	handle: HTMLElement;
	indicator: HTMLElement;
	drop: { insertAt: number; section: "todo" | "done" } | null;
	cleanup: () => void;
}

/**
 * The editor side of the plugin:
 * - sorts right away when a checkbox is ticked or unticked, and sorts other edits once the cursor
 *   leaves the edited line or the editor loses focus, so the line you are typing on doesn't jump;
 * - remembers which items already existed, so new items can go to the top of unsorted sections;
 * - draws a drag handle on each item, to move it anywhere in the list, also to the other section.
 */
export function buildEditorExtension(host: ListHost) {
	return ViewPlugin.fromClass(
		class {
			dirty = false;
			scheduled = false;
			lastLine: number;
			known: number[] = []; // document positions of the starts of known item lines
			decorations: DecorationSet = Decoration.none;
			drag: DragState | null = null;
			handle: HandleWidget;

			constructor(readonly view: EditorView) {
				this.lastLine = view.state.doc.lineAt(view.state.selection.main.head).number;
				this.handle = new HandleWidget((el, e) => this.startDrag(el, e));
				this.resetKnown();
				this.decorations = this.buildDecorations();
			}

			destroy() {
				this.drag?.cleanup();
			}

			file(): TFile | null {
				return this.view.state.field(editorInfoField, false)?.file ?? null;
			}

			isList(): boolean {
				const file = this.file();
				return !!file && host.isListNote(file);
			}

			resetKnown() {
				const doc = this.view.state.doc;
				this.known = [];
				for (let i = 1; i <= doc.lines; i++) {
					const line = doc.line(i);
					const status = isTopTask(line.text) ? taskStatus(line.text) : null;
					// Empty items stay "new" so they still go to the top once they get text.
					if (status !== null && line.text.replace(/^[-*+] \[.\]/, "").trim() !== "") this.known.push(line.from);
				}
			}

			knownLines(): Set<number> {
				const doc = this.view.state.doc;
				const set = new Set<number>();
				for (const pos of this.known) {
					if (pos > doc.length) continue;
					const line = doc.lineAt(pos);
					if (line.from === pos) set.add(line.number - 1);
				}
				return set;
			}

			update(update: ViewUpdate) {
				let toggled = false;
				if (update.docChanged) {
					const big = update.changes.length > 0 && update.startState.doc.length > 0 &&
						countDeleted(update) > update.startState.doc.length * 0.3;
					if (big) {
						// The whole note was replaced (e.g. reloaded from disk): treat everything as known.
						window.setTimeout(() => this.resetKnown(), 0);
					} else {
						this.known = this.known.map((p) => update.changes.mapPos(p, 1));
					}
				}
				for (const tr of update.transactions) {
					if (!tr.docChanged || tr.isUserEvent("undo") || tr.isUserEvent("redo")) continue;
					this.dirty = true;
					tr.changes.iterChanges((fromA, toA, fromB, toB) => {
						const oldLine = tr.startState.doc.lineAt(fromA);
						const newLine = tr.state.doc.lineAt(fromB);
						if (toA > oldLine.to || toB > newLine.to) return;
						const before = taskStatus(oldLine.text);
						const after = taskStatus(newLine.text);
						if (before !== null && after !== null && (before === " ") !== (after === " ")) toggled = true;
					});
				}
				const reconfigured = update.transactions.some((tr) => tr.reconfigured);
				if (update.docChanged || update.viewportChanged || update.focusChanged || reconfigured) {
					this.decorations = this.buildDecorations();
				}
				if (this.drag) return;
				const state = update.state;
				const line = state.doc.lineAt(state.selection.main.head).number;
				const leftLine = line !== this.lastLine;
				const blurred = update.focusChanged && !update.view.hasFocus;
				this.lastLine = line;
				if (this.dirty && (toggled || leftLine || blurred)) this.schedule();
			}

			schedule() {
				if (this.scheduled) return;
				this.scheduled = true;
				// Changes can't be dispatched from inside an update, so run right after it.
				window.setTimeout(() => this.run(), 0);
			}

			run() {
				this.scheduled = false;
				const view = this.view;
				if (view.composing || this.drag) {
					// Wait for the phone keyboard to finish composing a word, or for the drag to end.
					this.scheduled = true;
					window.setTimeout(() => this.run(), 300);
					return;
				}
				if (!view.state.selection.main.empty) return; // keep dirty; sort after the selection ends
				const editor = view.state.field(editorInfoField, false)?.editor;
				this.dirty = false;
				if (!editor || !this.isList()) return;
				host.sortEditor(editor, this.file(), this.knownLines());
				this.resetKnown();
			}

			buildDecorations(): DecorationSet {
				const file = this.file();
				if (!file || !host.isListNote(file)) return Decoration.none;
				host.noteSeen(file);
				const doc = this.view.state.doc;
				const lines = doc.toString().split("\n");
				const opts = host.sortOptions(file);
				const toggle = (section: "todo" | "done") => void host.toggleSectionAZ(file, section);
				const setAll = (section: "todo" | "done") => this.setAll(section);
				const builder = new RangeSetBuilder<Decoration>();
				for (const { from, to } of this.view.visibleRanges) {
					for (let pos = from; pos <= to; ) {
						const line = doc.lineAt(pos);
						if (isTopTask(line.text) && sectionBefore(lines, line.number - 1, opts)) {
							builder.add(line.from, line.from, Decoration.widget({ widget: this.handle, side: -1 }));
						} else if (isHeading(line.text)) {
							const section = sectionBefore(lines, line.number, opts);
							if (section) {
								const on = section === "todo" ? !!opts.todoAZ : !!opts.doneAZ;
								const widget = new AzWidget(section, on, toggle);
								builder.add(line.to, line.to, Decoration.widget({ widget, side: 1 }));
								const all = new AllWidget(section, setAll);
								builder.add(line.to, line.to, Decoration.widget({ widget: all, side: 2 }));
							}
						}
						pos = line.to + 1;
					}
				}
				return builder.finish();
			}

			setAll(section: "todo" | "done") {
				const file = this.file();
				const editor = this.view.state.field(editorInfoField, false)?.editor;
				if (!file || !editor) return;
				host.setSectionChecked(editor, file, section);
				this.resetKnown();
				this.dirty = false;
			}

			startDrag(handle: HTMLElement, e: PointerEvent) {
				if (e.button !== 0 || this.drag) return;
				e.preventDefault();
				e.stopPropagation();
				const view = this.view;
				const from = view.state.doc.lineAt(view.posAtDOM(handle)).number - 1;
				const indicator = view.dom.ownerDocument.body.createDiv({ cls: "checkmate-checklists-drop-indicator" });
				const onMove = (ev: PointerEvent) => this.moveDrag(ev);
				const onUp = (ev: PointerEvent) => this.endDrag(ev, true);
				const onCancel = (ev: PointerEvent) => this.endDrag(ev, false);
				handle.setPointerCapture(e.pointerId);
				handle.addEventListener("pointermove", onMove);
				handle.addEventListener("pointerup", onUp);
				handle.addEventListener("pointercancel", onCancel);
				view.dom.addClass("checkmate-checklists-dragging");
				this.drag = {
					from,
					handle,
					indicator,
					drop: null,
					cleanup: () => {
						handle.removeEventListener("pointermove", onMove);
						handle.removeEventListener("pointerup", onUp);
						handle.removeEventListener("pointercancel", onCancel);
						indicator.remove();
						view.dom.removeClass("checkmate-checklists-dragging");
					},
				};
			}

			moveDrag(e: PointerEvent) {
				const drag = this.drag;
				if (!drag) return;
				e.preventDefault();
				const view = this.view;
				// Scroll when the finger or mouse is near the top or bottom edge.
				const box = view.scrollDOM.getBoundingClientRect();
				if (e.clientY < box.top + 40) view.scrollDOM.scrollTop -= 12;
				else if (e.clientY > box.bottom - 40) view.scrollDOM.scrollTop += 12;

				const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
				const doc = view.state.doc;
				const lines = doc.toString().split("\n");
				const line = doc.lineAt(pos);
				const block = view.lineBlockAt(line.from);
				const top = view.documentTop + block.top;
				const before = e.clientY < top + block.height / 2;
				drag.drop = dropTarget(lines, line.number - 1, before, drag.from, host.sortOptions(this.file()));
				if (!drag.drop) {
					drag.indicator.removeClass("is-visible");
					return;
				}
				const at = drag.drop.insertAt;
				const y =
					at < doc.lines
						? view.documentTop + view.lineBlockAt(doc.line(at + 1).from).top
						: view.documentTop + view.lineBlockAt(doc.length).bottom;
				const content = view.contentDOM.getBoundingClientRect();
				drag.indicator.setCssProps({
					"--checkmate-checklists-top": `${y}px`,
					"--checkmate-checklists-left": `${content.left}px`,
					"--checkmate-checklists-width": `${content.width}px`,
				});
				drag.indicator.addClass("is-visible");
			}

			endDrag(e: PointerEvent, drop: boolean) {
				const drag = this.drag;
				if (!drag) return;
				e.preventDefault();
				drag.cleanup();
				this.drag = null;
				if (!drop || !drag.drop) return;
				const editor = this.view.state.field(editorInfoField, false)?.editor;
				if (!editor) return;
				const text = editor.getValue();
				const moved = moveItem(text, drag.from, drag.drop.insertAt, drag.drop.section);
				if (!moved) return;
				applyLines(editor, text, moved.text, moved.lineMap);
				// The item was placed on purpose: it counts as known, and A to Z sections are re-sorted.
				this.resetKnown();
				host.sortEditor(editor, this.file());
				this.resetKnown();
				this.dirty = false;
			}
		},
		{ decorations: (v) => v.decorations },
	);
}

function countDeleted(update: ViewUpdate): number {
	let n = 0;
	update.changes.iterChangedRanges((fromA, toA) => (n += toA - fromA));
	return n;
}

/** Where a dragged item would land when dropped on line `idx` (above it when `before`). */
function dropTarget(
	lines: string[],
	idx: number,
	before: boolean,
	from: number,
	opts: SortOptions,
): { insertAt: number; section: "todo" | "done" } | null {
	let insertAt: number;
	const text = lines[idx] ?? "";
	if (isTopTask(text)) {
		insertAt = before ? idx : itemEnd(lines, idx) + 1;
	} else if (/^\s+\S/.test(text)) {
		// A child line: drop after its parent item.
		let parent = idx;
		while (parent > 0 && !isTopTask(lines[parent])) parent--;
		insertAt = itemEnd(lines, parent) + 1;
	} else if (isHeading(text) && !before) {
		insertAt = idx + 1; // top of that section
	} else {
		insertAt = idx;
		while (insertAt > 0 && lines[insertAt - 1].trim() === "") insertAt--;
	}
	const end = itemEnd(lines, from);
	if (insertAt >= from && insertAt <= end + 1) return null;
	const section = sectionBefore(lines, insertAt, opts);
	return section ? { insertAt, section } : null;
}
