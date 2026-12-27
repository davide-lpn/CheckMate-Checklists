import {
	App,
	Editor,
	MarkdownView,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	SettingDefinitionItem,
	TAbstractFile,
	TFile,
} from "obsidian";
import { applyLines, buildEditorExtension } from "./editor";
import { hasSections, mergeDuplicates, setSectionChecked, sortChecklist, SortOptions } from "./sort";
import { ExistingItemSuggest } from "./suggest";

interface SortedChecklistsSettings {
	todoHeading: string;
	doneHeading: string;
	propertyKey: string;
	propertyValue: string;
	locale: string;
}

/** Note properties that switch A to Z sorting on for one section of one note. */
export const SORT_PROPS = { todo: "sort-todo", done: "sort-done" } as const;
export type SectionName = keyof typeof SORT_PROPS;

const DEFAULT_SETTINGS: SortedChecklistsSettings = {
	todoHeading: "To do",
	doneHeading: "Done",
	propertyKey: "list",
	propertyValue: "sorted",
	locale: "",
};

export default class SortedChecklistsPlugin extends Plugin {
	settings: SortedChecklistsSettings = { ...DEFAULT_SETTINGS };
	// Last seen A to Z choice per note path, to notice when it changes.
	private seenFlags = new Map<string, string>();

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new SortedChecklistsSettingTab(this.app, this));

		this.registerEditorExtension(buildEditorExtension(this));
		this.registerEditorSuggest(new ExistingItemSuggest(this.app, this));

		this.addCommand({
			id: "sort-current-note",
			name: "Sort this list now",
			editorCheckCallback: (checking, editor, ctx) => {
				const file = ctx.file;
				if (!file || !this.isListNote(file)) return false;
				if (!checking) this.sortEditor(editor, file);
				return true;
			},
		});

		this.addCommand({
			id: "make-sorted-list",
			name: "Turn this note into a sorted list",
			editorCallback: async (editor, ctx) => {
				const file = ctx.file;
				if (!file) return;
				await this.makeListNote(file, editor);
			},
		});

		this.addRibbonIcon("list-checks", "Turn this note into a sorted list", () => {
			const view = this.app.workspace.getActiveViewOfType(MarkdownView);
			if (!view?.file) {
				new Notice("Open a note first.");
				return;
			}
			void this.makeListNote(view.file, view.getMode() === "source" ? view.editor : null);
		});

		// Files changed while not open in an editor (Reading view clicks, sync, other plugins).
		this.registerEvent(this.app.vault.on("modify", (file) => void this.sortClosedFile(file)));

		// The A to Z choice of a note changed (heading button, Properties panel, sync): re-sort it.
		this.registerEvent(this.app.metadataCache.on("changed", (file) => this.onMetadataChanged(file)));
	}

	/** Whether a section of a note is sorted A to Z (off unless its property is true). */
	sectionAZ(file: TFile | null, section: SectionName): boolean {
		if (!file) return false;
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
		const v: unknown = fm?.[SORT_PROPS[section]];
		return v === true || (typeof v === "string" && ["true", "yes", "a-z", "az"].includes(v.trim().toLowerCase()));
	}

	sortOptions(file: TFile | null = null): SortOptions {
		return {
			todoHeading: this.settings.todoHeading.trim() || DEFAULT_SETTINGS.todoHeading,
			doneHeading: this.settings.doneHeading.trim() || DEFAULT_SETTINGS.doneHeading,
			locale: this.settings.locale.trim() || undefined,
			todoAZ: this.sectionAZ(file, "todo"),
			doneAZ: this.sectionAZ(file, "done"),
		};
	}

	private flagsOf(file: TFile): string {
		return `${this.sectionAZ(file, "todo")},${this.sectionAZ(file, "done")}`;
	}

	/** Remembers a note's current A to Z choice, so a later change can be noticed. */
	noteSeen(file: TFile) {
		if (!this.seenFlags.has(file.path)) this.seenFlags.set(file.path, this.flagsOf(file));
	}

	async toggleSectionAZ(file: TFile, section: SectionName) {
		const on = this.sectionAZ(file, section);
		this.noteSeen(file);
		await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
			fm[SORT_PROPS[section]] = !on;
		});
	}

	private onMetadataChanged(file: TFile) {
		if (!this.isListNote(file)) return;
		const flags = this.flagsOf(file);
		const before = this.seenFlags.get(file.path);
		this.seenFlags.set(file.path, flags);
		if (before === undefined || before === flags) return;
		let open = false;
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			const view = leaf.view;
			if (view instanceof MarkdownView && view.file === file && view.getMode() === "source") {
				open = true;
				this.sortEditor(view.editor, file);
			}
		}
		if (!open) void this.sortClosedFile(file);
		// Redraw the A to Z buttons next to the headings.
		this.app.workspace.updateOptions();
	}

	isListNote(file: TFile): boolean {
		if (file.extension !== "md") return false;
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
		const key = this.settings.propertyKey.trim();
		if (!fm || !key) return false;
		const wanted = this.settings.propertyValue.trim().toLowerCase();
		const value: unknown = fm[key];
		const values: unknown[] = Array.isArray(value) ? value : [value];
		return values.some(
			(v) =>
				(typeof v === "string" || typeof v === "number" || typeof v === "boolean") &&
				`${v}`.trim().toLowerCase() === wanted,
		);
	}

	/**
	 * Sorts the note in an editor, changing only the lines that moved and keeping the cursor on its item.
	 * `known` lists the line indices of items that are not new; leave it out to treat all as known.
	 */
	sortEditor(editor: Editor, file: TFile | null, known?: Set<number>): boolean {
		const oldText = editor.getValue();
		const opts = this.sortOptions(file);
		// A new item typed with the same text as an existing one replaces the existing one (no duplicates).
		const merged = known ? mergeDuplicates(oldText, opts, known) : null;
		const cursorLine = editor.getCursor().line;
		const keepLine = merged ? merged.lineMap[cursorLine] : cursorLine;
		const result = sortChecklist(merged?.text ?? oldText, opts, merged?.known ?? known, keepLine);
		if (result.text === oldText) return false;
		const lineMap = merged ? merged.lineMap.map((m) => (m >= 0 ? (result.lineMap[m] ?? -1) : -1)) : result.lineMap;
		applyLines(editor, oldText, result.text, lineMap);
		return true;
	}

	setSectionChecked(editor: Editor, file: TFile, section: SectionName) {
		const oldText = editor.getValue();
		const result = setSectionChecked(oldText, section, this.sortOptions(file));
		if (result.changed) applyLines(editor, oldText, result.text, result.lineMap);
	}

	private isOpenInEditor(file: TFile): boolean {
		return this.app.workspace
			.getLeavesOfType("markdown")
			.some((leaf) => leaf.view instanceof MarkdownView && leaf.view.file === file && leaf.view.getMode() === "source");
	}

	private async sortClosedFile(file: TAbstractFile) {
		if (!(file instanceof TFile) || !this.isListNote(file) || this.isOpenInEditor(file)) return;
		const opts = this.sortOptions(file);
		const current = await this.app.vault.read(file);
		if (!sortChecklist(current, opts).changed) return;
		await this.app.vault.process(file, (data) => sortChecklist(data, opts).text);
	}

	/** Adds the property and, when missing, the two section headings. Pass an editor when the note is open for editing. */
	async makeListNote(file: TFile, editor: Editor | null) {
		if (this.isListNote(file)) {
			new Notice("This note is already a sorted list.");
			return;
		}
		const key = this.settings.propertyKey.trim() || DEFAULT_SETTINGS.propertyKey;
		const value = this.settings.propertyValue.trim() || DEFAULT_SETTINGS.propertyValue;
		await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
			fm[key] = value;
			// Show both A to Z switches in the Properties panel, off by default.
			for (const prop of Object.values(SORT_PROPS)) if (!(prop in fm)) fm[prop] = false;
		});
		this.noteSeen(file);
		const opts = this.sortOptions();
		const block = (before: string) => {
			const lead = before.trim() === "" ? "" : before.endsWith("\n") ? "\n" : "\n\n";
			return `${lead}## ${opts.todoHeading}\n- [ ] \n\n## ${opts.doneHeading}\n`;
		};
		if (editor) {
			if (!hasSections(editor.getValue(), opts)) {
				const lastLine = editor.lastLine();
				const lastText = editor.getLine(lastLine);
				editor.replaceRange(block(lastText), { line: lastLine, ch: lastText.length });
				const firstItem = editor.lastLine() - 3;
				editor.setCursor({ line: firstItem, ch: editor.getLine(firstItem).length });
				editor.focus();
			}
		} else {
			await this.app.vault.process(file, (data) => (hasSections(data, opts) ? data : data + block(data)));
		}
		new Notice("This note is now a sorted list.");
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) as Partial<SortedChecklistsSettings>);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

class SortedChecklistsSettingTab extends PluginSettingTab {
	plugin: SortedChecklistsPlugin;

	constructor(app: App, plugin: SortedChecklistsPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	/** Declarative settings (Obsidian 1.13+), so they show up in settings search. */
	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			{
				type: "group",
				heading: "Which notes",
				items: [
					{
						name: "Property name",
						desc: "Notes are sorted only when they have this property with the value below.",
						control: { type: "text", key: "propertyKey", defaultValue: DEFAULT_SETTINGS.propertyKey },
					},
					{
						name: "Property value",
						control: { type: "text", key: "propertyValue", defaultValue: DEFAULT_SETTINGS.propertyValue },
					},
				],
			},
			{
				type: "group",
				heading: "Sections",
				items: [
					{
						name: "Open items heading",
						desc: "Unchecked items are kept under this heading.",
						control: { type: "text", key: "todoHeading", defaultValue: DEFAULT_SETTINGS.todoHeading },
					},
					{
						name: "Checked items heading",
						desc: "Checked items are moved under this heading.",
						control: { type: "text", key: "doneHeading", defaultValue: DEFAULT_SETTINGS.doneHeading },
					},
				],
			},
			{
				type: "group",
				heading: "Sorting",
				items: [
					{
						name: "Language for sorting",
						desc: "A language code such as en or it. Leave empty to use the device language.",
						aliases: ["locale", "alphabetical"],
						control: { type: "text", key: "locale", placeholder: "Device language" },
					},
				],
			},
		];
	}

	getControlValue(key: string): unknown {
		return this.plugin.settings[key as keyof SortedChecklistsSettings];
	}

	async setControlValue(key: string, value: unknown) {
		if (key in DEFAULT_SETTINGS && typeof value === "string") {
			this.plugin.settings[key as keyof SortedChecklistsSettings] = value;
			await this.plugin.saveSettings();
		}
	}

	/** Fallback for Obsidian versions before 1.13, which don't use getSettingDefinitions(). */
	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl).setName("Which notes").setHeading();
		new Setting(containerEl)
			.setName("Property name")
			.setDesc("Notes are sorted only when they have this property with the value below.")
			.addText((text) =>
				text.setValue(this.plugin.settings.propertyKey).onChange(async (v) => {
					this.plugin.settings.propertyKey = v;
					await this.plugin.saveSettings();
				}),
			);
		new Setting(containerEl).setName("Property value").addText((text) =>
			text.setValue(this.plugin.settings.propertyValue).onChange(async (v) => {
				this.plugin.settings.propertyValue = v;
				await this.plugin.saveSettings();
			}),
		);

		new Setting(containerEl).setName("Sections").setHeading();
		new Setting(containerEl)
			.setName("Open items heading")
			.setDesc("Unchecked items are kept under this heading.")
			.addText((text) =>
				text.setValue(this.plugin.settings.todoHeading).onChange(async (v) => {
					this.plugin.settings.todoHeading = v;
					await this.plugin.saveSettings();
				}),
			);
		new Setting(containerEl)
			.setName("Checked items heading")
			.setDesc("Checked items are moved under this heading.")
			.addText((text) =>
				text.setValue(this.plugin.settings.doneHeading).onChange(async (v) => {
					this.plugin.settings.doneHeading = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl).setName("Sorting").setHeading();
		new Setting(containerEl)
			.setName("Language for sorting")
			.setDesc("A language code such as en or it. Leave empty to use the device language.")
			.addText((text) =>
				text
					.setPlaceholder("Device language")
					.setValue(this.plugin.settings.locale)
					.onChange(async (v) => {
						this.plugin.settings.locale = v;
						await this.plugin.saveSettings();
					}),
			);
	}
}
