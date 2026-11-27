/**
 * File exporters: CSV (the full 42-column format, Excel-friendly), JSON and
 * NDJSON. All stream from the checkpoint DB page by page.
 */
import fs from "fs";
import { escapeCsvField } from "../../scraper/csv-writer";
import { CSV_HEADERS, entryToCsvRow, type Entry } from "../../scraper/entry";
import { toLead } from "../lead";
import type { ExportContext, ExporterPlugin, ExportResult, LeadSource } from "../types";

const ALL: ExporterPlugin["meta"]["platforms"] = ["darwin", "win32", "linux"];

async function streamToFile(
  source: LeadSource,
  ctx: ExportContext,
  o: { head?: string; tail?: string; row: (e: Entry, index: number) => string }
): Promise<ExportResult> {
  if (!ctx.filePath) throw new Error("No destination file chosen.");
  const out = fs.createWriteStream(ctx.filePath, { encoding: "utf-8" });
  const write = async (chunk: string) => {
    if (!out.write(chunk)) await new Promise<void>((r) => out.once("drain", () => r()));
  };
  let n = 0;
  try {
    if (o.head) await write(o.head);
    for await (const batch of source.batches(1000)) {
      if (ctx.signal?.aborted) throw new Error("Export cancelled");
      await write(batch.map((e) => o.row(e, n++)).join(""));
      ctx.onProgress?.(n, source.total);
    }
    if (o.tail) await write(o.tail);
  } finally {
    await new Promise<void>((resolve, reject) =>
      out.end((err?: Error | null) => (err ? reject(err) : resolve()))
    );
  }
  return { exported: n, location: ctx.filePath };
}

export const csvExporter: ExporterPlugin = {
  meta: {
    id: "csv",
    kind: "exporter",
    name: "CSV file",
    description:
      "All 42 columns. UTF-8 with BOM so Excel opens Arabic and accented text correctly.",
    licence: "built-in",
    platforms: ALL,
  },
  target: "file",
  fileExtension: "csv",
  configFields: [],
  status: () => ({ available: true }),
  validate: () => null,
  export: (source, ctx) =>
    streamToFile(source, ctx, {
      head: "﻿" + CSV_HEADERS.map(escapeCsvField).join(",") + "\n",
      row: (e) => entryToCsvRow(e).map(escapeCsvField).join(",") + "\n",
    }),
};

export const jsonExporter: ExporterPlugin = {
  meta: {
    id: "json",
    kind: "exporter",
    name: "JSON file",
    description:
      "An array of compact lead objects (name, contact details, socials, rating, coordinates).",
    licence: "built-in",
    platforms: ALL,
  },
  target: "file",
  fileExtension: "json",
  configFields: [
    {
      key: "full",
      label: "Include every field (reviews, images, hours)",
      type: "boolean",
      default: false,
    },
  ],
  status: () => ({ available: true }),
  validate: () => null,
  export: (source, ctx) =>
    streamToFile(source, ctx, {
      head: "[\n",
      tail: "\n]\n",
      row: (e, i) => (i > 0 ? ",\n" : "") + JSON.stringify(ctx.config.full ? e : toLead(e)),
    }),
};

export const ndjsonExporter: ExporterPlugin = {
  meta: {
    id: "ndjson",
    kind: "exporter",
    name: "NDJSON file",
    description: "One full lead per line, for jq, BigQuery, DuckDB or a data pipeline.",
    licence: "built-in",
    platforms: ALL,
  },
  target: "file",
  fileExtension: "ndjson",
  configFields: [],
  status: () => ({ available: true }),
  validate: () => null,
  export: (source, ctx) => streamToFile(source, ctx, { row: (e) => JSON.stringify(e) + "\n" }),
};
