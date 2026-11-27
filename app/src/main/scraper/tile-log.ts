/**
 * Per-tile diagnostics log: one JSON line per tile search, written next to
 * the job's CSV as `<jobId>.tiles.jsonl`.
 *
 * This is the data needed to answer "why did this job fail / get blocked?":
 * every tile's outcome, HTTP status, bytes, latency, attempts and transport.
 * Writes are serialized through a promise chain so lines never interleave.
 */
import fsp from "fs/promises";
import type { CellAttemptLog, CellOutcome, SearchTransportKind } from "./cell-search";

export interface TileLogRecord {
  ts: string;
  jobId: string;
  keyword: string;
  tile: number;
  phase: "base" | "refine" | "retry";
  depth: number;
  lat: number;
  lon: number;
  zoom: number;
  transport: SearchTransportKind;
  outcome: CellOutcome;
  results: number;
  newResults: number;
  attempts: CellAttemptLog[];
  failureSample?: string;
}

export class TileLog {
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  append(rec: TileLogRecord): void {
    const line = JSON.stringify(rec) + "\n";
    this.chain = this.chain
      .then(() => fsp.appendFile(this.filePath, line, "utf-8"))
      .catch(() => {});
  }

  flush(): Promise<void> {
    return this.chain;
  }
}

export interface TileLogSummary {
  tiles: number;
  byOutcome: Record<string, number>;
  requests: number;
  bytes: number;
  avgLatencyMs: number;
  /** Tile index of the first block outcome, or null if never blocked. */
  firstBlockAtTile: number | null;
}

/** Aggregate tile records (used by the probe CLI and tests). */
export function summarizeTiles(
  records: TileLogRecord[],
  blockOutcomes: ReadonlySet<CellOutcome>
): TileLogSummary {
  const byOutcome: Record<string, number> = {};
  let requests = 0;
  let bytes = 0;
  let latency = 0;
  let firstBlockAtTile: number | null = null;
  records.forEach((r, i) => {
    byOutcome[r.outcome] = (byOutcome[r.outcome] ?? 0) + 1;
    for (const a of r.attempts) {
      requests++;
      bytes += a.bytes;
      latency += a.latencyMs;
      if (firstBlockAtTile === null && blockOutcomes.has(a.outcome)) firstBlockAtTile = i + 1;
    }
  });
  return {
    tiles: records.length,
    byOutcome,
    requests,
    bytes,
    avgLatencyMs: requests ? Math.round(latency / requests) : 0,
    firstBlockAtTile,
  };
}
