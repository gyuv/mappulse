import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";
import { CAMPAIGN_CSV_HEADERS, fileStem, leadsToCsv, writeCampaignCsv } from "./campaign-export";
import { emptyEntry } from "./scraper/entry";

const lead = (title: string, chunk: string) => ({
  entry: { ...emptyEntry(), title, category: "Software company", emails: ["a@b.sa"] },
  chunk,
});

describe("leadsToCsv", () => {
  it("starts with a byte-order mark and the headers, then one row per lead with its chunk last", () => {
    const csv = leadsToCsv([lead("شركة برمجيات", "Chunk 1"), lead("Acme, Inc.", "Chunk 2")]);
    expect(csv.startsWith("﻿")).toBe(true);
    const lines = csv.slice(1).trimEnd().split("\n");
    expect(lines[0]).toBe(CAMPAIGN_CSV_HEADERS.join(","));
    expect(lines).toHaveLength(3);
    expect(lines[1]!.endsWith(",Chunk 1")).toBe(true);
    expect(lines[1]).toContain("شركة برمجيات");
    expect(lines[2]).toContain('"Acme, Inc."'); // commas are quoted
  });

  it("is just the header for no leads", () => {
    expect(leadsToCsv([]).slice(1).trimEnd()).toBe(CAMPAIGN_CSV_HEADERS.join(","));
  });
});

describe("fileStem", () => {
  it("makes a safe file name", () => {
    expect(fileStem("Riyadh IT / software: 2026")).toBe("Riyadh-IT-software-2026");
    expect(fileStem("   ")).toBe("campaign");
    expect(fileStem("../../etc/passwd")).not.toContain("/");
  });
});

describe("writeCampaignCsv", () => {
  it("creates the folder and writes the file", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cexp-")), "a", "b.csv");
    expect(writeCampaignCsv(file, [lead("X", "Chunk 1")])).toBe(file);
    expect(fs.readFileSync(file, "utf-8")).toContain("Chunk 1");
  });
});
