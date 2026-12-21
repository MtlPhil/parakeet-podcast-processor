---
version: 1
slug: "frontend-src-pages-dashboard-jsx"
primary_target: "frontend/src/pages/Dashboard.jsx"
related_targets: ["frontend/src/components/Layout.jsx","frontend/src/pages/EpisodeDetail.jsx"]
---

# Home: the morning edition

Scope: the home page (Dashboard) first, then the frame (navigation rail, page titles, buttons, links) across every page; the episode page's Summary tab is the second surface.
Mode: Read.
Audience: the owner, reading every new summary in full, usually on a phone in the morning after the daily run.
Job: read what each new episode said, in order, without opening each one; reach the episode, transcript or Ask from there.
Proof: the real summaries themselves (sections ending in Takeaways), in English or French.
Constraints: no decoration that slows reading; no bird theme; every feature keeps working; WCAG AA; English and Quebec French.

## Direction contract

THESIS: Parakeet is a study guide to your own shows: each night's episodes condensed into chapters you read straight through. It refuses the SaaS dashboard (stat tiles, cards, charts) and the news feed.

OWN-WORLD: Cover yellow (#FFD60A) owns the frame: the navigation rail on desktop, the top bar on phone, solid, black lettering. Inside, plain white pages, near-black ink, neutral greys. Titles in a heavy condensed grotesque, Barlow Condensed 700/800 (amended from Archivo at condensed width: Archivo's condensed cut needs the variable width axis, which the self-hosted static fonts do not carry; Barlow Condensed is the same heavy, low-contrast condensed voice as static files), UI text in Barlow, reading text in Literata. Black buttons with white text; links in ink with a yellow underline. The highlighter: cover yellow marks what matters (Takeaways, search matches, the transcript's current segment, Ask's well-supported citation markers), nowhere else inside a page; interface states (selected tab, badges, chips) use ink and greys. Icons are authored SVG in one 1.75 stroke. Hairline rules between entries; no cards, no shadows.

STORY: The reader opens Parakeet, sees today's date and how many chapters are new, reads each summary in full in order, and jumps to an episode's transcript, posts or Ask when something deserves more. Machinery is end matter: the last daily run and a plain line to the job log with its failed jobs. Only episodes waiting to be summarized, which the reader can act on, are promoted above the contents, in an ink-ruled box, never yellow. While reading, a running head shows the chapter number and title with a link back to Contents.

FIRST VIEWPORT: Yellow rail (desktop) or bar (phone) with the Parakeet wordmark. Page title "Today's notes" ("Notes" when the newest digests are from an earlier day) in condensed black at display size, with the date and the chapter count below it; a numbered contents list of the chapters; below it, chapter 1 begins: large condensed numeral in the margin, episode title, then the show (amended from show above title: a label above a heading is banned by the craft floor; the edition date covers every chapter), then the summary text at a 65ch measure.

FORM: Study guide, the IMPECCABLE'S PICK card (grounded candidate 1 of 7; the roll assigned candidate 6), seed:411f061c234a9b6f.

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
