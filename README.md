# Sorted Checklists

Turn a note into a two-section checklist: open items under **To do**, checked items under **Done**. Each section can be kept sorted A to Z or in your own order, and you can drag items where you want them. Great for shopping lists you reuse every week.

<!-- screenshot.gif goes here -->

## What it does

```markdown
---
list: sorted
sort-todo: true
sort-done: true
---
## To do
- [ ] Apples
- [ ] Bread

## Done
- [x] Milk
```

- **Check an item** and it moves to **Done**. Uncheck it and it goes back to **To do**.
- **A to Z or your own order, per section and per note.** Click the "A–Z" button at the end of the To do or Done heading to switch sorting on or off for that section. The choice is saved in the note's properties (`sort-todo`, `sort-done`).
  - With A to Z on, the section is sorted alphabetically. Case and accents are ignored, and numbers sort naturally (2 before 10).
  - With A to Z off, the section keeps your order. New items, and items arriving from the other section, go to the top.
- **Check all / Uncheck all:** the "Check all" button next to the To do heading checks every item and moves it to Done. The "Uncheck all" button next to Done moves everything back to To do, handy for starting the next shopping trip. Both can be undone with Ctrl/Cmd+Z.
- **Drag and drop:** grab the ⠿ handle before an item and drop it anywhere in either section. Dropping it in the other section checks or unchecks it. Works with mouse and touch.
- Sub-items move with their parent item.
- A new or edited item is placed when you leave the line, so nothing jumps while you type.
- Notes without the list property are never touched.

Works on desktop and mobile.

## Usage

1. Open a note and run **Turn this note into a sorted list** from the command palette, or click the checklist icon in the ribbon. This adds the properties (with A to Z off in both sections).
2. Write your items as checkboxes under `## To do`.
3. Turn A to Z on or off with the buttons next to the headings.

**Sort this list now** re-sorts the current note on demand.

## Settings

- **Which notes:** the property name and value that mark a list note (default `list: sorted`).
- **Sections:** the headings for open and checked items (default "To do" and "Done").
- **Sorting:** the language used for A to Z (default: your device's language).

## Installing

**From Obsidian:** Settings → Community plugins → Browse → search "Sorted Checklists".

**Beta with BRAT:** install the BRAT plugin, choose "Add beta plugin" and paste `https://github.com/davide-lpn/sorted-checklists`.

**Manually:** download `main.js`, `manifest.json` and `styles.css` from the latest release into `<vault>/.obsidian/plugins/sorted-checklists/`.

## Privacy

The plugin makes no network requests, collects no data, and only edits notes that have the list property.

## Support

The plugin is free. If it helps you, you can [buy me a coffee via PayPal](https://paypal.me/davidealpini).

## License

[MIT](LICENSE)
