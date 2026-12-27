# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Mostly one owner who knows the tool well and runs it on their own Mac. Other accounts can exist (an admin and users with their own library and settings), but the design serves the owner first.

The main moment is reading: catching up on what their shows said, often on a phone, often in the morning after the daily run has fetched, transcribed and summarized the night's episodes. Asking questions across the library, writing posts from episodes and tending the library (adding shows, watching jobs, fixing failures) come after.

## Product Purpose

Parakeet turns podcasts and YouTube videos into transcripts, structured summaries and written content, entirely on the owner's own machine. It exists so the owner can keep up with more shows than they could ever listen to, find what was said, and reuse it in their own writing. Success: the owner opens it, reads what is new, and knows what their shows said without pressing play.

## Positioning

Everything runs locally on an Apple Silicon Mac: transcription (Parakeet, Whisper), speakers, summaries (a local LLM by default), and Ask, which answers only from the owner's own library with each claim cited to a transcript moment. The library is the owner's chosen shows, processed once a day on a schedule they set.

## Operating Context

- A daily run (per user, at a chosen time, 04:00 by default) fetches every followed show, transcribes and summarizes new episodes, optionally drafts LinkedIn posts and exports a digest, then emails a report.
- Read on a phone through a reverse proxy, or at a desk in a browser; a desktop window app also exists.
- Work is slow and serial (one job at a time on a 16 GB machine), so many states are "queued", "running" or "failed".
- Bilingual: every digest exists in English and Quebec French; a user reads in English, French, or each episode's own language.

## Capabilities and Constraints

- Sources: RSS feeds, Apple Podcasts links, YouTube channels, videos and playlists; Apple's directory for discovery; OPML import.
- Per episode: transcript with named speakers, summary (sections ending in Takeaways), topics, themes, quotes, companies, an on-demand long synopsis, posts written from it.
- Episode status words: downloaded, transcribed, processed (shown as "Summarized").
- Ask: questions with cited passages, threads, filters by show and date, optional web search, ratings and flags.
- Writing: LinkedIn posts per episode and graded blog posts from a day's digests, each with a Quebec French version, in the user's own tone.
- Summaries and answers carry light Markdown (bold title lines, lists, emphasis).
- Name on screen: Parakeet. The code, CLI and repository keep "P3".
- The frontend is React, Vite and Tailwind v4, served by the FastAPI app from `frontend/dist`.

## Brand Commitments

- Product name on screen: Parakeet.
- Quebec French, not France French, wherever French is shown.

## Evidence on Hand

A real library of about 30 shows and 400+ processed episodes (tech, AI, business, hockey, health, French-language shows) with summaries, transcripts and posts. Show artwork is not stored yet. No testimonials, users or metrics to quote; do not invent any.

## Product Principles

1. Reading comes first: what is new and what it said is the front door; the machinery stays out of the way until it needs attention.
2. Every claim leads back to its source: a summary to its episode, an answer to the transcript moment.
3. Calm about slow work: queued, running and failed states are plain and honest, never alarming.
4. Both languages are first-class: nothing reads as a translation afterthought.

## Accessibility & Inclusion

WCAG AA contrast and full keyboard use (focus outline, skip link, labelled fields, ARIA tabs). Text must read comfortably on a phone.
