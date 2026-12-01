# Campaigns: scanning a whole city or province

Back to the [README](../README.md).

## The problem

One scan is one circle. To cover a city or a province you used to start many scans by hand: they all ran at once and loaded the machine, a business on the border of two scans was found twice, and there was no single place to see how far you got.

## What a campaign is

A **campaign** is one large area scanned as several smaller scans ("chunks"). It has one entry in the list, one progress line, one set of Pause, Resume and Cancel buttons, one map, one coverage report and one export. Chunks run through a queue, so a campaign of fifty chunks runs only as many at a time as you allow (**Settings → Plugins → Scans at once**, default 1).

Shapes, chunking, scheduling and de-duplication are exact maths: no AI, no network except the place-name lookup.

## Using it

**In the app:** open **Campaigns**, enter a name and keywords, then either type a place (the outline comes from OpenStreetMap, and you see it on the map before anything starts) or load a GeoJSON file. The app shows how many chunks it needs, how many tile searches that is, and roughly how long it would take. Press **Start campaign**.

**From an AI agent (MCP):**

| Tool | What it does |
|---|---|
| `plan_campaign` | Look up a place, cover it with chunks and report the size and time. Starts nothing. |
| `start_campaign` | Start from a place name, or from circles you chose (centre + radius up to 50 km). |
| `list_campaigns`, `get_campaign` | Progress of every chunk. |
| `campaign_coverage` | How completely the chunks covered the area, and where there may be gaps. |
| `export_campaign` | One CSV: each business once, only those inside the outline, with a chunk column. |
| `pause_campaign`, `resume_campaign`, `cancel_campaign` | Control every chunk at once. |

## How it works

- **Outline to chunks.** `campaign-planner.ts` picks a chunk radius from the number of tile searches a circle makes (default about 400), staying below the scan's own tile cap so tiles keep their natural overlapping size. `scraper/geometry.ts` then covers the outline with circles on a hexagonal lattice, the tightest pattern that leaves no gaps, and keeps the circles that touch the area, centre first. A small area gets one circle sized to fit.
- **Queue.** `scraper/slot-queue.ts` is a first-in, first-out limit. New scans, Resume and the automatic resume after a Google block all go through it.
- **One outline, stored once.** The area is saved in a `campaigns` table in `jobs.db`. Chunk jobs carry only their campaign's id, name, chunk label and position.
- **Less repeated work.** A chunk reuses the emails and phones another chunk of the same campaign already found for a business, instead of visiting its website again.
- **One clean export.** Merged leads keep one copy of each business (the one with an email, if only one has it) and leave out leads that lie outside the outline.
- **Coverage.** Tiles planned, finished and unfinished across all chunks, plus the full tiles that were never split any finer, where businesses may be hiding.

## Limits to know

- Google answers one search with about 100 places and pushes back when asked too fast. A whole province is hundreds of thousands of square kilometres, which is far more than 200 chunks at the default size, so the app refuses it and asks for a smaller area. Start with a city, check the results, then add the larger towns.
- The time estimate counts the base tile searches only, at about 2 seconds each (from one measured run). Busy tiles are searched again in finer pieces, so real time is longer.
- Outlines are simplified to within about 100 m, so a lead very close to the border may be kept or dropped by that much.
- A scrape can only return what Google lists. Report the gaps (no email, no phone); do not guess.

## Decided against, for now

- **A separate density pre-pass per chunk.** The scan already adapts tile by tile (it re-plans a crowded area finer and splits a full tile in four). A pre-pass would double the searches sent to Google to pick a strategy the scan largely picks for itself.
- **AI keyword suggestions and relevance filtering.** They need a language-model service and key, and nothing in the core needs one. For now, filter by category with the existing `query_leads` category filter.
- **Drawing a polygon on the map.** It needs a drawing library; a place name or a GeoJSON file covers the same need without a new dependency.
