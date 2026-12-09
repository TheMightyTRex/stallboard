# Changelog

## Unreleased

- Design system copy refreshed (DASH-717): the store now has the design system's controls in proportion at large text (the header and buttons grow with Text size at 125, 150 and 175 percent), the new Soft dark theme choice in Display and accessibility, the tick boxes with a 44px hit area, the table focus ring and the inert page behind slide-outs. At 100 percent text every page looks exactly as before. The store's own spacing now uses the design system scale (`--space-*`, replacing `--sp-*`), its text sizes and 44px control heights use `--text-*` and `--control-h`, so they grow with Text size, and the plug-in page's "More in" block has its own class (`more-in`) because the design system now has a `more` part. No listing, version or pin changes.
- Two new categories, Books (book-open icon, brown) and Photos (image icon, magenta), with tile colours that pass the contrast check in light, dark and high contrast (DASH-675). Calibre library maker 1.0.1 is listed in Books, reviewed on 30 November 2026, with no memory figure yet because it has not been measured. Photos has no listing yet, so it has no page until the first one. The memory table on each plug-in page now says Memory use and Processor use, the sort choice says Memory use, lowest first, and the store never says "at rest" (a maker's release note that does is shown as "when idle").
- All 33 listings now show the current published version of their plug-in (DASH-675), read again on 30 November 2026 by the owner. Each listing points at the commit of starboard-plugins that holds it, with its older versions from the catalogue. `reviewed.at` may now be later than `listed_at`, because a new version is read again on a later day. The copy of Starboard's manifest check is now v0.41.0 and carries the three modules it newly needs.
- Plug-in cards now end in a footer band with the version and, where measured, the memory use. The Needs Starboard line is gone from the card and shows in the footer only when the chosen Starboard version is too old. The logo has no border, the category and name line up with the top of the logo, and the corners are 6px site wide.
- Plug-in cards no longer have a tall coloured band. A colour edge, the logo and the name share the top, and each kind of text (category, name, one line, media servers, Starboard needed, memory) starts at the same height on every card. Corners across the whole site now match Starboard's: 6px on cards, buttons, chips, inputs and panels, with no pill shapes.
- A new category, AI assistants (DASH-626), with the bot icon from the design system: "Ask an assistant about your server, or let an AI tool manage Starboard, with your own model or key." It is a choice for a listing's `kind`. No plug-in is listed in it yet, so, like every empty category, it has no page, no card on the categories index and no place in the rail until the first listing. Its tile colours pass the contrast check.
- The two-column layout of the home and category pages is now `.store-layout`, so it no longer clashes with the design system's `.shelf` (a row of Discover covers).
- The design system copies in `assets/ds` are current and now come from the design system's own sync tool.
- The Shelf design replaces the Gallery look. It has a slim banner, a rail of categories and filters, poster cards and a facts strip.
- The storefront text now holds facts settled from the plug-ins' code and READMEs and the owner's answers (DASH-576). `python3 tools/open_questions.py` lists what is still unclear.
- Each plug-in page now shows memory, processor and image size measured on a test Starboard with made-up data, and category pages can sort by memory.
- A page for each category and an index of categories, linked from the home page, the menu and every plug-in page, with breadcrumbs.
- Search on the home page and each category page needs every word in a plug-in's name, summary, category or tags. It announces the result count and sends nothing.
- Each plug-in page now says what it does, who it is for, what you will see and what it needs.
- A gallery of real screenshots (made-up data, from a test Starboard) on plug-in pages, with alt text.
- The menu of every page now has Display and accessibility settings, such as theme, text size to 175% and reduce motion. They stay in this browser only.
- The daily refresh now sends a read-only token to GitHub's API only. This fixes the 403 that stopped the Starboard releases refresh on 24 and 25 November 2026.
- The first real Stallboard is built by `tools/build.py` from design concept C. It lists 33 of the owner's own plug-ins, reviewed by TheMightyTRexUK on 23 November 2026.
- Start here: Starboard page, and "Needs Starboard X or later" on every plug-in, worked out from each release's plug-in API.
- Every plug-in page now has What it uses, with declared limits and measured figures kept apart, and cards show a memory line.
- Submissions come by GitHub issue form, with automatic checks, a maintainer's approval and a pull request. A daily refresh updates the snapshots by pull request.
- `catalogue.json` in the schema Starboard's catalogue sources read.
- Snaglist feedback on every page; privacy, accessibility and What Reviewed means pages.
- Tests, an HTML check and the accessibility checks (axe 4 at WCAG 2.2 AA plus best practice, keyboard, zoom, text size, forced colours, no JavaScript).
