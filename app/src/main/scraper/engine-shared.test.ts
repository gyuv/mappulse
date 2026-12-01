import { describe, expect, it } from "vitest";
import { ScraperEngine } from "./engine";
import { emptyEntry, type Entry } from "./entry";
import type { JobRecord, JobStore } from "../store/jobs";
import { placeKey, ScanStore } from "../store/scan-store";

let nativeAvailable = true;
try {
  new ScanStore(":memory:").close();
} catch {
  nativeAvailable = false;
}

const biz = (over: Partial<Entry> = {}): Entry => ({
  ...emptyEntry(),
  dataId: "0x1:0xabc",
  title: "Acme IT",
  webSite: "https://acme.sa",
  latitude: 24.7,
  longitude: 46.7,
  ...over,
});

describe.skipIf(!nativeAvailable)("a chunk reuses what a sibling chunk learned", () => {
  function setup() {
    const jobs = new Map<string, JobRecord>();
    const add = (id: string, campaign?: string) =>
      jobs.set(id, {
        id,
        name: id,
        date: "2026-01-01T00:00:00Z",
        status: "running",
        data: campaign ? { campaign_id: campaign } : {},
      });
    const jobStore = {
      get: (id: string) => jobs.get(id),
      all: () => [...jobs.values()],
    } as unknown as JobStore;
    const scan = new ScanStore(":memory:");
    const engine = new ScraperEngine("/tmp", () => {}, jobStore, null, null, scan);
    const shared = (jobId: string, e: Entry) =>
      (
        engine as unknown as { sharedEnrichment(j: string, e: Entry): Entry | null }
      ).sharedEnrichment(jobId, e);
    return { add, scan, shared };
  }

  it("finds the emails another chunk of the same campaign already collected", () => {
    const { add, scan, shared } = setup();
    add("c1", "camp");
    add("c2", "camp");
    const done = biz({ emails: ["info@acme.sa"], websitePhones: ["+966111"] });
    scan.addPlace("c1", "IT company", done);
    scan.completePlace("c1", done);

    const found = shared("c2", biz());
    expect(found?.emails).toEqual(["info@acme.sa"]);
    expect(found?.websitePhones).toEqual(["+966111"]);
  });

  it("does nothing for a job outside any campaign, another campaign, or a place not done yet", () => {
    const { add, scan, shared } = setup();
    add("solo");
    add("c1", "camp");
    add("other", "different");
    const e = biz({ emails: ["info@acme.sa"] });
    scan.addPlace("c1", "k", e);
    expect(shared("solo", biz())).toBeNull(); // not in a campaign
    scan.completePlace("c1", e);
    expect(shared("other", biz())).toBeNull(); // another campaign's chunk
    expect(shared("c1", biz())).toBeNull(); // only this job has it
    expect(placeKey(e)).toBe("0x1:0xabc");
  });
});
