import {
	App,
	Editor,
	EditorPosition,
	EditorSuggest,
	EditorSuggestContext,
	EditorSuggestTriggerInfo,
	TFile,
} from "obsidian";
import { applyLines } from "./editor";
import { ExistingItem, findMatches, pullExisting, sectionBefore, SortOptions } from "./sort";

interface Host {
	isListNote(file: TFile): boolean;
	sortOptions(file: TFile | null): SortOptions;
}

type Suggestion = { kind: "new"; text: string } | { kind: "existing"; item: ExistingItem };

const ITEM_PREFIX = /^([-*+] \[.\] )/;

/**
 * While you type an item in a list note, suggests items that already exist in either section.
 * Picking one moves that item to where you are typing instead of creating a duplicate.
 */
export class ExistingItemSuggest extends EditorSuggest<Suggestion> {
	constructor(
		app: App,
		private readonly host: Host,
	) {
		super(app);
		this.limit = 9;
	}

	onTrigger(cursor: EditorPosition, editor: Editor, file: TFile | null): EditorSuggestTriggerInfo | null {
		if (!file || !this.host.isListNote(file)) return null;
		const line = editor.getLine(cursor.line);
		const m = ITEM_PREFIX.exec(line);
		if (!m || cursor.ch < m[1].length) return null;
		const query = line.slice(m[1].length, cursor.ch);
		if (query.trim().length < 2) return null;
		const lines = editor.getValue().split("\n");
		if (!sectionBefore(lines, cursor.line, this.host.sortOptions(file))) return null;
		return { start: { line: cursor.line, ch: m[1].length }, end: { line: cursor.line, ch: line.length }, query };
	}

	getSuggestions(ctx: EditorSuggestContext): Suggestion[] {
		const opts = this.host.sortOptions(ctx.file);
		const matches = findMatches(ctx.editor.getValue(), ctx.query, ctx.start.line, opts);
		if (!matches.length) return [];
		const out: Suggestion[] = matches.map((item) => ({ kind: "existing", item }));
		// Without an exact match you can still add what you typed as a new item.
		if (!matches.some((m) => m.exact)) out.unshift({ kind: "new", text: ctx.query.trim() });
		return out;
	}

	renderSuggestion(s: Suggestion, el: HTMLElement) {
		el.addClass("checkmate-checklists-suggestion");
		if (s.kind === "new") {
			el.createDiv({ text: `New item: ${s.text}` });
			return;
		}
		const opts = this.host.sortOptions(this.context?.file ?? null);
		el.createDiv({ text: s.item.text });
		el.createDiv({
			cls: "checkmate-checklists-suggestion-section",
			text: s.item.section === "done" ? opts.doneHeading : opts.todoHeading,
		});
	}

	selectSuggestion(s: Suggestion) {
		const ctx = this.context;
		if (!ctx) return;
		const editor = ctx.editor;
		const lineNo = ctx.start.line;
		const line = editor.getLine(lineNo);
		this.close();
		if (s.kind === "new") {
			// Same as pressing Enter at the end of the item: start the next item.
			const prefix = (ITEM_PREFIX.exec(line)?.[1] ?? "- [ ] ").replace(/\[.\]/, "[ ]");
			editor.replaceRange(`\n${prefix}`, { line: lineNo, ch: line.length });
			editor.setCursor({ line: lineNo + 1, ch: prefix.length });
			return;
		}
		const text = editor.getValue();
		const result = pullExisting(text, lineNo, s.item.line, this.host.sortOptions(ctx.file));
		if (!result) return;
		applyLines(editor, text, result.text, result.lineMap);
		editor.setCursor({ line: result.at, ch: editor.getLine(result.at).length });
	}
}
