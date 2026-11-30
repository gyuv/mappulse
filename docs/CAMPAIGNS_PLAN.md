# Campaigns: scanning a whole city or province

Back to the [README](../README.md).

## The problem

One scan is one circle. To cover a city or a province you start many scans by hand, they all run at once and load the machine, a business on the border of two scans is found twice, and there is no single place to see how far you got.

## The idea

A **campaign** is one large area scanned as several smaller jobs ("chunks"). It has one list entry, one progress line, one set of pause, resume and cancel buttons, and (later) one map and one export. Chunks run through a queue, so a campaign of fifty chunks runs only as many at a time as you allow.

Shapes, chunking, scheduling and duplicate removal are exact maths and need no AI. AI is worth using in two optional places only: suggesting extra keywords (including local-language ones) and filtering off-target results.

## Phases

| Phase | What | Status |
|---|---|---|
| 1a | Global queue: at most N scans at once (default 1), the rest wait; Settings control; "queued" status | **Done** |
| 1b | Campaigns: group of jobs with a shared id; start, list, pause, resume, cancel; grouped Jobs view; MCP tools | **Done** |
| 2 | Area outlines (boundary search, drawn polygon, GeoJSON); tiles clipped to the outline; a chunker that splits by estimated tile count | Planned |
| 3 | Duplicates across chunks (and skipping their email lookups); one merged export; a campaign map; a coverage report | Planned |
| 4 | Per-chunk strategy from a cheap density pre-pass; optional AI keyword and relevance helpers | Planned |

## How phase 1 works

- `app/src/main/scraper/slot-queue.ts`: a first-in, first-out limit. `ScraperEngine.run()` asks for a slot, so a new scan, Resume and the automatic resume after a Google block all obey the same limit. Pausing or cancelling a queued job takes it out of the line.
- `app/src/main/campaign-service.ts`: creates one job per chunk through the same path as a scan started by hand, and tags each job in `jobs.data` with `campaign_id`, `campaign_name`, `campaign_chunk` and `campaign_index`. A campaign is the set of jobs that share an id, so no database migration is needed. A table arrives with phase 2, which has outlines to store.
- Settings → Plugins → **Scans at once** (1 to 8).
- Jobs view: a campaign is one collapsible row with combined leads, emails, tiles and "n of m chunks done", with Pause all, Resume all and Cancel.
- MCP tools: `list_campaigns` and `get_campaign` (read), and `start_campaign`, `pause_campaign`, `resume_campaign`, `cancel_campaign` when scan control is allowed.

## Using it today

A chunk is a circle: a centre and a radius from 100 m to 50 km. Plan the circles so they overlap a little and cover the area, then start a campaign from an MCP client:

```
start_campaign
  name: "Riyadh IT companies"
  keywords: ["IT company", "software company", "IT services"]
  strategy: "standard"
  chunks: [
    { label: "Riyadh centre", lat: 24.7136, lon: 46.6753, radius_m: 15000 },
    { label: "Riyadh north",  lat: 24.85,   lon: 46.70,   radius_m: 15000 },
    ...
  ]
```

Then follow it with `get_campaign`. Until phase 2, a business that sits in two overlapping circles appears in both jobs.

## Limits to know

- Google answers one search with about 100 places and pushes back when asked too fast. A province is a very large number of searches, so start with the city, check the results, then add the larger towns one circle at a time.
- A scrape can only return what Google lists. Report the gaps (no email, no phone); do not guess.

## What is not built yet

Polygon areas, the chunker, cross-chunk duplicate removal, the merged export, the campaign map and coverage report, per-chunk density strategy, and the optional AI helpers. There is also no screen to create a campaign: use an MCP client for now.
