---
name: Parakeet
description: Notes on your podcasts
colors:
  cover-yellow: "#ffd60a"
  cover-deep: "#e0b800"
  highlighter-wash: "#fff4b8"
  ink: "#141414"
  ink-soft: "#3a3a3a"
  paper: "#ffffff"
  paper-shade: "#f7f7f6"
  wash-gray: "#efefed"
  hairline: "#e2e2df"
  field-line: "#cdcdc9"
  quiet-gray: "#a3a39e"
  placeholder-gray: "#6e6e69"
  caption-gray: "#55554f"
  body-gray: "#3f3f3b"
  error-ink: "oklch(50.5% 0.213 27.518)"
  error-wash: "oklch(93.6% 0.032 17.717)"
  success-ink: "oklch(52.7% 0.154 150.069)"
typography:
  display:
    fontFamily: "Barlow Condensed, Barlow, ui-sans-serif, sans-serif"
    fontSize: "3.75rem"
    fontWeight: 800
    lineHeight: 0.9
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Barlow Condensed, Barlow, ui-sans-serif, sans-serif"
    fontSize: "3rem"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.025em"
  numeral:
    fontFamily: "Barlow Condensed, Barlow, ui-sans-serif, sans-serif"
    fontSize: "3.75rem"
    fontWeight: 800
    lineHeight: 0.8
  title:
    fontFamily: "Barlow Condensed, Barlow, ui-sans-serif, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 700
    lineHeight: 1.25
  section:
    fontFamily: "Barlow Condensed, Barlow, ui-sans-serif, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "-0.025em"
  reading:
    fontFamily: "Literata, ui-serif, Georgia, serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.7
  body:
    fontFamily: "Barlow, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "\"tnum\" 1"
  body-small:
    fontFamily: "Barlow, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.43
  label:
    fontFamily: "Barlow, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.33
rounded:
  sm: "4px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "32px"
  xl: "40px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    typography: "{typography.body-small}"
    rounded: "{rounded.sm}"
    padding: "8px 16px"
  button-primary-hover:
    backgroundColor: "{colors.ink-soft}"
  button-compact:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
  button-secondary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.body-small}"
    rounded: "{rounded.sm}"
    padding: "8px 16px"
  button-secondary-hover:
    backgroundColor: "{colors.paper-shade}"
  nav-link:
    backgroundColor: "{colors.cover-yellow}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "8px 12px"
  nav-link-active:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.cover-yellow}"
  tab:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.caption-gray}"
    typography: "{typography.body}"
    padding: "8px 16px"
  tab-selected:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
  input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.body-small}"
    rounded: "{rounded.sm}"
    padding: "8px 12px"
  badge:
    textColor: "{colors.body-gray}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "2px 8px"
  badge-failed:
    backgroundColor: "{colors.error-wash}"
    textColor: "{colors.error-ink}"
  takeaways:
    backgroundColor: "{colors.highlighter-wash}"
    textColor: "{colors.ink}"
    typography: "{typography.reading}"
    rounded: "{rounded.sm}"
    padding: "8px 12px"
---

# Design System: Parakeet

## Overview

**Creative North Star: "The Study Guide"**

Parakeet is a study guide to your own shows: each night's episodes condensed into chapters you read straight through. A solid cover-yellow frame holds plain white pages of near-black ink. Titles are set big in a heavy condensed grotesque, the reading text in a calm book serif, and the interface in a plain grotesque that stays out of the way. The one flourish is the highlighter: the yellow of the cover comes back inside a page only to mark what matters.

The system refuses the SaaS dashboard (stat tiles, cards, charts) and the news feed. It is not decorative and has no bird theme, whatever the product's name suggests. Structure comes from rules, not containers: a heavy ink rule opens each chapter and section, hairlines separate list entries, and nothing on a page floats on a shadow.

**Key Characteristics:**
- A cover-yellow frame (rail on desktop, top bar on phone) with black lettering; white pages inside.
- Condensed heavy titles, Literata for reading, Barlow for everything else.
- Numbered chapters with large condensed numerals in the margin.
- Ink rules and hairlines instead of cards; flat pages.
- Yellow inside a page means "highlighted", never "selected".

## Colors

One loud color held at the edges, a sober ink-and-paper interior, and warm neutral greys that read as paper rather than screen.

### Primary
- **Cover Yellow** (#ffd60a): the frame only: the navigation rail, the phone top bar and its menu, the sign-in cover. Also the text color of the active nav item (on ink), search-match `<mark>`s, text selection, and Ask's well-supported citation markers.
- **Cover Deep** (#e0b800): the yellow underline of links and of hovered titles.
- **Highlighter Wash** (#fff4b8): the highlighter: a summary's Takeaways section, the transcript's current segment.

### Neutral
- **Ink** (#141414): all text, primary buttons, heavy rules, selected tabs, the active nav item, the focus outline.
- **Ink Soft** (#3a3a3a): primary button hover.
- **Paper** (#ffffff): every page surface; the running head's background.
- **Paper Shade** (#f7f7f6): secondary button, unselected-option and list-row hover.
- **Wash Gray** (#efefed): the hover of every outlined and text button, tab hover, active filters, notices on the Ask page, the reader's own question in Ask, queued badge, tag chips, selected choice card.
- **Hairline** (#e2e2df): the default border on everything: list separators, inputs, popovers.
- **Field Line** (#cdcdc9): date and text inputs that need a firmer edge; suggestion buttons.
- **Quiet Gray** (#a3a39e): the border of outlined buttons, active filters and notices; outlined status badges; empty progress dots.
- **Placeholder Gray** (#6e6e69): placeholders, help text.
- **Caption Gray** (#55554f): the show name under a title, dates, counts, unselected tabs.
- **Body Gray** (#3f3f3b): secondary prose and form labels.
- **Error Ink** and **Error Wash** (Tailwind red-700 / red-100): error messages, failed badges, flagged citations.
- **Success Ink** (Tailwind green-700): "queued" and "saved" notices only.

### Named Rules
**The Highlighter Rule.** Inside a page, yellow marks what matters (Takeaways, search matches, the transcript's current segment, Ask's well-supported citation markers) and the underline of links. Selection, toggles, filters, notices, badges, buttons and their hovers use ink and greys.

**The Frame Rule.** Solid Cover Yellow belongs to the frame. A page never sets a yellow panel, yellow button or yellow background behind interface.

## Typography

**Display Font:** Barlow Condensed 700/800 (fallback Barlow, ui-sans-serif): heavy, low-contrast, condensed; page titles, episode titles, chapter numerals, section heads.
**Reading Font:** Literata 400/600 with italics (fallback ui-serif, Georgia): summaries, synopses and long text the reader reads in full.
**UI Font:** Barlow 400/500/600 (fallback ui-sans-serif, system-ui), with tabular figures set on the whole document.

All three are self-hosted woff2 files in `frontend/public/fonts`, split latin / latin-ext so French accents render in the same face.

### Hierarchy
- **Display** (800, 3.75rem, 3rem on phone, line-height 0.9, -0.025em, uppercase): the home page title ("Today's notes").
- **Headline** (800, 3rem, 2.25rem on phone, line-height 0.95, -0.025em, uppercase): every other page title.
- **Numeral** (800, 3.75rem, line-height 0.8): the chapter number in the home page margin.
- **Title** (700, 1.875rem, 1.75rem on phone; 2.25rem on episode pages, line-height 1.25, balanced, sentence case): episode and post titles, which keep their own capitalization.
- **Section** (700, 1.25rem, uppercase, -0.025em): section heads such as Contents, Earlier, Last daily run.
- **Reading** (400, 17px, line-height 1.7, 65ch measure): summary text; its bold-line headings switch to Barlow Condensed 700 at 1.25rem.
- **Body** (400, 15px): rail links, tabs, list titles, link rows.
- **Body Small** (400, 0.875rem): forms, buttons, metadata lines. The workhorse of the admin pages.
- **Label** (500, 0.75rem): badges, language toggle, help text. The smallest size in the system.

**The Two Voices Rule.** Condensed uppercase is for the guide's own furniture (page titles, section heads); content titles stay in sentence case at title size. Neither is ever set small and letterspaced above another heading.

## Layout

Desktop (from 1024px): a 224px sticky yellow rail on the left, the page beside it with 32px gutters. Phone: a sticky yellow top bar with a 4px ink bottom rule and a dropdown menu; 16px gutters (from 640px, 32px). Pages sit left-aligned in a column capped at 56rem (home) and 48rem to 65ch for reading; the reading measure is 65ch.

Home is a sequence: title block, a numbered contents list, then chapters. Each chapter is a two-column grid (a 4.5rem numeral margin, then the text) from 640px, opened by a 2px ink rule with 32px above and below. List entries sit 10px apart between hairlines. Machinery (last daily run, job links, export) comes last as end matter.

While reading, a running head sticks under the bar (top 66px on phone, 0 on desktop): chapter "n / total", the episode title truncated, and a link back to Contents, on paper with a 2px ink rule below.

## Elevation & Depth

Pages are flat. Depth comes from rules: a 4px ink rule under the phone bar, 2px ink rules opening chapters, sections and tab rows, 1px hairlines between entries.

**Shadow Vocabulary**
- **Overlay** (`0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)`): floating popovers only (Ask's citation popover, a podcast's actions menu), so they separate from the text they cover.

**The Flat Page Rule.** Nothing that sits in the page flow carries a shadow.

## Shapes

Corners are barely softened (4px) on buttons, inputs, badges, tabs (top corners only), the highlighter block and nav items. Fully round shapes are reserved for progress bars and the step dots on an episode page. The one boxed element on the home page, the "Waiting to be summarized" notice, is drawn with a 2px ink border, never filled.

Icons are authored SVG at one 1.75 stroke, round caps and joins, sized to 1em of the text beside them (`components/Icons.jsx`: arrow left, arrow up-right, close).

## Components

### Buttons
Black and plain. **Primary**: ink fill, white text, 4px corners, 8px 16px (6px 12px in compact rows), hover Ink Soft, disabled at 50% opacity. **Secondary**: paper with a hairline border, hover Paper Shade. **Outlined** (compact rows of actions, the home page's Export): paper with a Quiet Gray or ink border, hover Wash Gray. **Text actions** in tables and lists: ink text with no border, hover Wash Gray. Focus everywhere is a 2px ink outline offset 2px.

### Links
**Link**: ink text, a 2px Cover Deep underline 3px below; on hover the underline turns ink. **Title link**: ink, no underline until hover, then the same yellow underline. Used for every list title and contents entry.

### Navigation
The rail holds the PARAKEET wordmark (Barlow Condensed 800, uppercase), the tagline, a 6px ink bar, reading links (Today, Podcasts, Search, Ask, Posts), a 2px ink separator, then setup links. Items are 15px Barlow 500, 8px 12px; hover is ink at 10%; the active item is an ink block with yellow lettering. The signed-in user sits at the bottom above a 2px ink rule.

### Tabs
A row on a 2px ink baseline. Unselected: Caption Gray text, hover Wash Gray. Selected: ink block, white text, top corners rounded. Full ARIA tabs keyboard pattern.

### Badges and toggles
Status badges are outlined or tinted in greys (downloaded and transcribed outlined in Quiet Gray, running outlined in ink, queued on Wash Gray, done as plain text); only failed is red. The language toggle is a bordered two-segment control, selected segment ink with white text.

### Inputs
Hairline border, 4px corners, 8px 12px, focus ring 2px ink. Labels in Body Small 500, Body Gray; help in Label, Placeholder Gray.

### Chapter (signature)
Numeral in the margin, title link, show name in Caption Gray, the summary in Reading type with the Takeaways section on Highlighter Wash (bleeding 12px past the text column), then a row of links (Episode page, Transcript).

### Running head (signature)
Sticky reading position bar on paper with a 2px ink rule: numeral-style "n / total", truncated title, Contents link.

## Do's and Don'ts

### Do:
- **Do** keep Cover Yellow (#ffd60a) solid and confined to the frame: rail, phone bar, sign-in cover.
- **Do** mark what matters with Highlighter Wash (#fff4b8): Takeaways, the transcript's current segment.
- **Do** separate entries with hairlines (#e2e2df) and open sections with a 2px ink rule.
- **Do** set reading text in Literata at 17px, line-height 1.7, within 65ch.
- **Do** use ink buttons with white text and 4px corners for every action.
- **Do** draw icons as authored SVG with a 1.75 stroke.

### Don't:
- **Don't** build stat tiles, dashboard cards or charts; say the library's state in one sentence.
- **Don't** use yellow for interface state (selected filters, active toggles, button hovers, notices, chat bubbles); use ink and greys (hover and active fills #efefed).
- **Don't** put a shadow on anything in the page flow.
- **Don't** set a small uppercase label above a heading.
- **Don't** add decoration that slows reading, or any bird imagery.
- **Don't** use glyph or emoji icons, or an icon package.
- **Don't** set text below 12px (0.75rem).
