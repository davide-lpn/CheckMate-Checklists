# CheckMate Checklists

Turn any note into a reusable checklist with two sections: **To do** and **Done**. Check an item and it moves to Done; uncheck it and it comes back. Each section can be kept A to Z or in your own order, and typing an item that already exists brings back the old one instead of adding a duplicate. Made for shopping lists and anything else you go through again and again.

Prefer a plain checklist? Keep A to Z off (the default) and use it like any normal checklist, dragging items into whatever order you like.

<!-- screenshot.gif goes here -->

## Highlights

- **Both sections stay tidy.** Not only the open items: the Done section is sorted too, so next week's shopping list is easy to scan.
- **A to Z or your own order, per section and per note.** A small "A–Z" button next to each heading switches sorting on or off, just for that section of that note.
- **No duplicates.** While you type a new item, the plugin suggests items already in the list (in either section). Pick one and the existing item moves to where you are, with its sub-items. Typing the exact same text merges it too.
- **Drag and drop anywhere,** even across sections: dropping an item into Done checks it, dropping it into To do unchecks it.
- **Check all / Uncheck all** buttons for each section: finish a list in one tap, or reset it for the next trip.
- **Works the same on desktop and mobile,** with touch-friendly drag handles.
- **Or just a normal checklist.** With A to Z off (the default), nothing is reordered for you: items stay where you put them, and you move them by dragging.
- **Plain Markdown.** Your note stays a normal checklist with two headings and two properties. Turn the plugin off and nothing is lost.

## How it looks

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

## Details

- **Sorting:** A to Z ignores case and accents, and numbers sort naturally (2 before 10). The choice is saved in the note's properties `sort-todo` and `sort-done` (`true` = A to Z).
- **Your own order:** with A to Z off, the plugin keeps the order you set. New items, and items arriving from the other section, go to the top.
- **Sub-items** always move with their parent item.
- **Always ready to type:** an empty section always shows one empty item, so you can start typing (with suggestions) straight away. Other empty items are tidied away.
- **No jumping while you type:** a new or edited item is placed when you leave the line.
- **Undo:** check all, uncheck all and every move can be undone with Ctrl/Cmd+Z.
- **Safe:** notes without the list property are never touched.

## Usage

1. Open a note and run **Turn this note into a sorted list** from the command palette, or click the checklist icon in the ribbon.
2. Write your items as checkboxes under `## To do`.
3. Use the buttons next to the headings to switch A to Z on or off, or to check or uncheck everything.

**Sort this list now** re-sorts the current note on demand.

## Settings

- **Which notes:** the property name and value that mark a list note (default `list: sorted`).
- **Sections:** the headings for open and checked items (default "To do" and "Done").
- **Sorting:** the language used for A to Z (default: your device's language).

## Installing

**From Obsidian:** Settings → Community plugins → Browse → search "CheckMate Checklists".

**Beta with BRAT:** install the BRAT plugin, choose "Add beta plugin" and paste `https://github.com/davide-lpn/CheckMate-Checklists`.

**Manually:** download `main.js`, `manifest.json` and `styles.css` from the latest release into `<vault>/.obsidian/plugins/checkmate-checklists/`.

## Privacy

The plugin makes no network requests, collects no data, and only edits notes that have the list property.

## Support

The plugin is free. If it helps you, you can [buy me a coffee via PayPal](https://paypal.me/davidealpini).

## License

[MIT](LICENSE)
