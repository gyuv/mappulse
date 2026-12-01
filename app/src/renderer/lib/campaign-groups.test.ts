import { describe, expect, it } from "vitest";
import type { Job } from "@/lib/wails";
import { campaignStatus, chunkProgress, groupJobs } from "./campaign-groups";

function job(id: string, status: string, data: Record<string, unknown> = {}): Job {
  return { id, name: id, date: "2026-01-01T00:00:00Z", status, data } as unknown as Job;
}
const chunk = (id: string, status: string, index: number, campaign = "c1") =>
  job(id, status, {
    campaign_id: campaign,
    campaign_name: campaign === "c1" ? "Riyadh IT" : "Dubai cafes",
    campaign_chunk: id,
    campaign_index: index,
  });

describe("groupJobs", () => {
  it("leaves ordinary jobs as they are", () => {
    const rows = groupJobs([job("a", "completed"), job("b", "running")]);
    expect(rows.map((r) => r.kind)).toEqual(["job", "job"]);
  });

  it("collapses a campaign's jobs into one row, chunks in planned order", () => {
    const rows = groupJobs([
      chunk("c", "queued", 2),
      chunk("a", "running", 0),
      chunk("b", "queued", 1),
    ]);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.kind).toBe("campaign");
    if (row.kind === "campaign") {
      expect(row.name).toBe("Riyadh IT");
      expect(row.jobs.map((j) => j.id)).toEqual(["a", "b", "c"]);
    }
  });

  it("keeps the list's order, with each campaign where its first job appears", () => {
    const rows = groupJobs([
      job("solo-1", "completed"),
      chunk("a", "running", 0),
      job("solo-2", "completed"),
      chunk("b", "queued", 1),
      chunk("x", "completed", 0, "c2"),
    ]);
    expect(
      rows.map((r) => (r.kind === "job" ? r.job.id : `campaign:${r.id}:${r.jobs.length}`))
    ).toEqual(["solo-1", "campaign:c1:2", "solo-2", "campaign:c2:1"]);
  });

  it("handles jobs with no data", () => {
    const j = { id: "z", name: "z", date: "", status: "completed" } as unknown as Job;
    expect(groupJobs([j])).toEqual([{ kind: "job", job: j }]);
  });
});

describe("campaignStatus", () => {
  it("is running while any chunk is running or waiting", () => {
    expect(campaignStatus([chunk("a", "completed", 0), chunk("b", "queued", 1)])).toBe("running");
    expect(campaignStatus([chunk("a", "pending", 0)])).toBe("running");
  });
  it("is completed only when every chunk is", () => {
    expect(campaignStatus([chunk("a", "completed", 0), chunk("b", "completed", 1)])).toBe(
      "completed"
    );
  });
  it("is paused when a chunk is paused or interrupted and none is running", () => {
    expect(campaignStatus([chunk("a", "completed", 0), chunk("b", "paused", 1)])).toBe("paused");
    expect(campaignStatus([chunk("a", "interrupted", 0)])).toBe("paused");
  });
  it("is failed or cancelled otherwise", () => {
    expect(campaignStatus([chunk("a", "completed", 0), chunk("b", "failed", 1)])).toBe("failed");
    expect(campaignStatus([chunk("a", "completed", 0), chunk("b", "cancelled", 1)])).toBe(
      "cancelled"
    );
  });
});

describe("chunkProgress", () => {
  it("counts finished chunks", () => {
    expect(chunkProgress([chunk("a", "completed", 0), chunk("b", "running", 1)])).toBe(
      "1 of 2 chunks done"
    );
    expect(chunkProgress([chunk("a", "queued", 0)])).toBe("0 of 1 chunk done");
  });
});
