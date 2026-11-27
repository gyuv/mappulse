import { AlertTriangle, ChevronRight, Loader2, MapPin } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useJobs } from "@/hooks/use-jobs";
import { openJob } from "@/lib/live-scan";
import { RESUMABLE, StatusBadge } from "@/views/jobs-view";
import { api } from "@/lib/wails";
import type { View } from "@/lib/navigation";
import { relativeTime, cn } from "@/lib/utils";

/** One figure on the board. `hero` gets the scale; the rest stay a row. */
function Figure({ label, value, hero = false }: { label: string; value: number; hero?: boolean }) {
  return (
    <div className="min-w-0">
      <dd
        className={cn(
          "num font-semibold leading-none tracking-[-0.02em] text-foreground",
          hero ? "text-[2rem]" : "text-xl"
        )}
      >
        {value}
      </dd>
      <dt className={cn("text-xs text-[var(--color-muted)]", hero ? "mt-1.5" : "mt-1")}>{label}</dt>
    </div>
  );
}

export function DashboardView({ onNavigate }: { onNavigate: (view: View) => void }) {
  const { data: jobs, isLoading } = useJobs(true);
  const [playwrightMissing, setPlaywrightMissing] = useState(false);

  useEffect(() => {
    api
      .checkPlaywrightInstalled()
      .then((installed) => setPlaywrightMissing(!installed))
      .catch(() => {});
  }, []);

  const total = jobs?.length ?? 0;
  const completed = jobs?.filter((j) => j.status === "completed").length ?? 0;
  const running = jobs?.filter((j) => j.status === "running" || j.status === "pending").length ?? 0;
  const resumable = jobs?.filter((j) => RESUMABLE.has(j.status)).length ?? 0;
  const recent = (jobs ?? []).slice(0, 5);

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-4xl px-6 py-8">
        <div className="mb-6 flex items-end justify-between gap-4">
          <h1 className="text-2xl">Dashboard</h1>
          <Button onClick={() => onNavigate("map")}>
            <MapPin />
            New Scrape
          </Button>
        </div>

        {playwrightMissing && (
          <div className="mb-6 flex items-center gap-3 rounded-[var(--radius-card)] bg-[var(--tint-warning)] px-4 py-3 text-[var(--text-warning)]">
            <AlertTriangle className="h-[15px] w-[15px] shrink-0" />
            <p className="flex-1 text-sm">
              No browser found. Install Google Chrome (recommended), or the built-in browser from
              Settings.
            </p>
            <Button variant="outline" size="sm" onClick={() => onNavigate("settings")}>
              Install
            </Button>
          </div>
        )}

        {/* One card, one figure at scale, the rest a row */}
        <dl className="mb-6 rounded-[var(--radius-card)] bg-card p-5 shadow-[var(--shadow-card)]">
          <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
            <Figure label="Jobs" value={total} hero />
            <div className="flex flex-1 flex-wrap gap-x-8 gap-y-4 border-l border-[var(--color-rule)] pl-8">
              <Figure label="Completed" value={completed} />
              <Figure label="Running" value={running} />
              <Figure label="Resumable" value={resumable} />
            </div>
          </div>
        </dl>

        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-base">Recent jobs</h2>
          <Button variant="link" size="sm" onClick={() => onNavigate("jobs")} className="px-0">
            View all
          </Button>
        </div>

        {isLoading ? (
          <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 motion-safe:animate-spin" />
            Loading jobs
          </div>
        ) : recent.length === 0 ? (
          <div className="flex flex-col items-start gap-3 rounded-[var(--radius-card)] border border-dashed border-[var(--color-ink-rule)] px-5 py-8">
            <p className="text-sm font-semibold">No scrapes yet</p>
            <p className="text-sm text-[var(--color-muted)]">
              Pick a location on the map and start extracting data.
            </p>
            <Button variant="outline" size="sm" onClick={() => onNavigate("map")}>
              <MapPin />
              Open the map
            </Button>
          </div>
        ) : (
          <ul className="overflow-hidden rounded-[var(--radius-card)] bg-card shadow-[var(--shadow-card)]">
            {recent.map((job) => (
              <li key={job.id} className="border-b border-[var(--color-rule)] last:border-b-0">
                <button
                  type="button"
                  className="group flex w-full cursor-pointer items-center gap-4 px-4 py-3 text-left transition-colors duration-[var(--dur-micro)] hover:bg-[var(--color-fill-1)]"
                  title="Show on map"
                  onClick={() => {
                    void openJob(job).then(() => onNavigate("map"));
                  }}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {job.name || "Untitled"}
                    </span>
                    <span className="block text-xs text-[var(--color-muted)]">
                      {relativeTime(job.date)}
                    </span>
                  </span>
                  <StatusBadge status={job.status} />
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--color-label-tertiary)] transition-transform duration-[var(--dur-micro)] group-hover:translate-x-0.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
