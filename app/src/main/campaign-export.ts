/**
 * One CSV for a whole campaign: every business once, from every chunk, with a
 * column saying which chunk found it. Shared by the app's Export button and
 * the MCP `export_campaign` tool.
 */
import fs from "fs";
import path from "path";
import type { MergedLeads } from "./campaign-service";
import { escapeCsvField } from "./scraper/csv-writer";
import { CSV_HEADERS, entryToCsvRow } from "./scraper/entry";

export const CAMPAIGN_CSV_HEADERS = [...CSV_HEADERS, "campaign_chunk"];

/** A filesystem-safe file name stem from a campaign name. */
export function fileStem(name: string): string {
  const stem = name
    .normalize("NFKD")
    .replace(/[^\w\s.-]+/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60);
  return stem || "campaign";
}

/** The CSV text: a UTF-8 byte-order mark first, so Excel reads Arabic and accents correctly. */
export function leadsToCsv(leads: MergedLeads["leads"]): string {
  const lines = [CAMPAIGN_CSV_HEADERS.map(escapeCsvField).join(",")];
  for (const { entry, chunk } of leads)
    lines.push([...entryToCsvRow(entry), chunk].map(escapeCsvField).join(","));
  return "﻿" + lines.join("\n") + "\n";
}

/** Write the campaign's merged leads to `filePath` (folders are created). Returns the path. */
export function writeCampaignCsv(filePath: string, leads: MergedLeads["leads"]): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, leadsToCsv(leads), "utf-8");
  return filePath;
}
