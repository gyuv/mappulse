/**
 * Group the flat jobs list for the Jobs view: jobs that belong to the same
 * campaign (one big area scanned in chunks) collapse under one row, other jobs
 * stay as they are. Pure functions, so they are easy to test.
 */
import type { Job } from "@/lib/wails";

export type JobRow =
  { kind: "job"; job: Job } | { kind: "campaign"; id: string; name: string; jobs: Job[] };

const LIVE = new Set(["pending", "queued", "running"]);

/**
 * Keeps the list's order: a campaign sits where its newest job was, and its
 * chunks are listed in the order they were planned.
 */
export function groupJobs(jobs: Job[]): JobRow[] {
  const byCampaign = new Map<string, Job[]>();
  for (const j of jobs) {
    const id = j.data?.campaign_id;
    if (!id) continue;
    byCampaign.set(id, [...(byCampaign.get(id) ?? []), j]);
  }
  const rows: JobRow[] = [];
  const placed = new Set<string>();
  for (const j of jobs) {
    const id = j.data?.campaign_id;
    if (!id) {
      rows.push({ kind: "job", job: j });
      continue;
    }
    if (placed.has(id)) continue;
    placed.add(id);
    const children = [...byCampaign.get(id)!].sort(
      (a, b) => (a.data?.campaign_index ?? 0) - (b.data?.campaign_index ?? 0)
    );
    rows.push({
      kind: "campaign",
      id,
      name: children[0].data?.campaign_name ?? "Campaign",
      jobs: children,
    });
  }
  return rows;
}

/** One status for the whole campaign, from its chunks. */
export function campaignStatus(jobs: Job[]): string {
  const n = (s: string) => jobs.filter((j) => j.status === s).length;
  if (jobs.some((j) => LIVE.has(j.status))) return "running";
  if (n("completed") === jobs.length) return "completed";
  if (n("paused") + n("interrupted") > 0) return "paused";
  if (n("failed") > 0) return "failed";
  if (n("cancelled") + n("completed") === jobs.length) return "cancelled";
  return "paused";
}

/** "3 of 12 chunks done" */
export function chunkProgress(jobs: Job[]): string {
  const done = jobs.filter((j) => j.status === "completed").length;
  return `${done} of ${jobs.length} chunk${jobs.length === 1 ? "" : "s"} done`;
}
