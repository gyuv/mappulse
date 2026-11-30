import { useQueries } from "@tanstack/react-query";
import {
  Download,
  Eye,
  Loader2,
  Map as MapIcon,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ResultsDialog } from "@/components/results-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useDeleteJob, useExportJob, useJobs } from "@/hooks/use-jobs";
import { openJob, REASON_LABEL } from "@/lib/live-scan";
import { api, type Job, type JobSummary } from "@/lib/wails";
import type { View } from "@/lib/navigation";
import { relativeTime, truncate } from "@/lib/utils";

export const RESUMABLE = new Set(["paused", "interrupted", "failed", "cancelled"]);

export function StatusBadge({ status }: { status: string }) {
  // Colour carries the state: green done, blue live, orange stuck, red failed.
  const variant =
    status === "completed"
      ? "success"
      : status === "running" || status === "pending"
        ? "default"
        : status === "queued"
          ? "secondary"
          : status === "failed" || status === "error"
            ? "destructive"
            : status === "paused" || status === "interrupted"
              ? "warning"
              : "outline";
  return <Badge variant={variant}>{status}</Badge>;
}

function useCountdown(iso: string | null | undefined): string | null {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!iso) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [iso]);
  if (!iso) return null;
  const ms = Date.parse(iso) - now;
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const m = Math.floor(ms / 60000);
  return m > 0 ? `${m}m ${Math.floor((ms % 60000) / 1000)}s` : `${Math.floor(ms / 1000)}s`;
}

function JobReason({ job }: { job: Job }) {
  const countdown = useCountdown(job.status === "paused" ? job.data?.resume_at : null);
  const reason = job.data?.failure_reason;
  if (job.status === "interrupted")
    return <span className="text-[10px] text-muted-foreground">app closed mid-scan</span>;
  if (!reason && !countdown) return null;
  return (
    <span
      className={`text-[10px] ${job.status === "failed" ? "text-destructive/80" : "text-muted-foreground"}`}
      title={job.data?.error || (reason ? REASON_LABEL[reason] : "") || ""}
    >
      {reason ? (REASON_LABEL[reason] ?? reason) : ""}
      {countdown ? `, resumes in ${countdown}` : ""}
    </span>
  );
}

export function JobsView({ onNavigate }: { onNavigate: (view: View) => void }) {
  const { data: jobs, isLoading, refetch, isFetching } = useJobs(true);
  const deleteJob = useDeleteJob();
  const exportJob = useExportJob();
  const [resultsJob, setResultsJob] = useState<Job | null>(null);
  const [reviewsTracked, setReviewsTracked] = useState<number | null>(null);
  const [resuming, setResuming] = useState<string | null>(null);

  const summaries = useQueries({
    queries: (jobs ?? []).map((job) => ({
      queryKey: ["summary", job.id],
      queryFn: () => api.getJobSummary(job.id),
      refetchInterval: job.status === "running" ? 3000 : (false as const),
    })),
  });
  const summaryOf = (i: number): JobSummary | null | undefined => summaries[i]?.data;

  useEffect(() => {
    api
      .getReviewStats()
      .then((s) => setReviewsTracked(s.total))
      .catch(() => setReviewsTracked(null));
  }, [jobs]);

  const handleDelete = (id: string) => {
    if (window.confirm("Delete this job and all its leads?")) deleteJob.mutate(id);
  };

  const showOnMap = async (job: Job) => {
    try {
      await openJob(job);
      onNavigate("map");
    } catch (err) {
      toast.error(`Couldn't open job: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const resume = async (job: Job) => {
    setResuming(job.id);
    try {
      await openJob(job);
      await api.resumeJob(job.id);
      onNavigate("map");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setResuming(null);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b px-6 py-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Jobs</h1>
          <p className="text-xs text-muted-foreground">
            {jobs?.length ?? 0} scrape job{(jobs?.length ?? 0) === 1 ? "" : "s"}. Paused and
            interrupted jobs resume from where they stopped
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            {isFetching ? <Loader2 className="motion-safe:animate-spin" /> : <RefreshCw />}
            Refresh
          </Button>
          <Button size="sm" onClick={() => onNavigate("map")}>
            <Plus />
            New Scrape
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-auto px-6 py-5">
        {isLoading ? (
          <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 motion-safe:animate-spin" />
            Loading jobs…
          </div>
        ) : !jobs || jobs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-[var(--radius-card)] bg-[var(--color-fill-2)]">
              <Search className="h-6 w-6 text-[var(--color-muted)]" />
            </div>
            <p className="text-sm font-medium">No jobs yet</p>
            <p className="mt-1 text-xs text-muted-foreground">Configure a scrape and hit Start.</p>
            <Button size="sm" className="mt-4" onClick={() => onNavigate("map")}>
              <Plus />
              Start your first scrape
            </Button>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-[var(--radius-card)] bg-card shadow-[var(--shadow-card)]">
            <Table className="min-w-[760px]">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="text-xs">Name</TableHead>
                  <TableHead className="text-xs">Started</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                  <TableHead className="text-xs">Progress</TableHead>
                  <TableHead className="text-xs">Keywords</TableHead>
                  <TableHead className="text-right text-xs">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobs.map((job, i) => {
                  const keywords = job.data?.keywords ?? [];
                  const s = summaryOf(i);
                  const hasLeads = (s?.places ?? 0) > 0;
                  return (
                    <TableRow key={job.id}>
                      <TableCell className="font-medium">{job.name || "Untitled"}</TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {relativeTime(job.date)}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col items-start gap-0.5">
                          <div className="flex items-center gap-1.5">
                            <StatusBadge status={job.status} />
                            {job.data?.monitor_reviews && (
                              <Badge
                                variant="secondary"
                                className="gap-1 text-[10px]"
                                title="Review monitoring enabled"
                              >
                                <MessageSquare className="h-3 w-3" />
                                {reviewsTracked !== null ? `${reviewsTracked} tracked` : "reviews"}
                              </Badge>
                            )}
                          </div>
                          <JobReason job={job} />
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                        {s ? (
                          <>
                            <span className="text-foreground">{s.places}</span> leads, {s.withEmail}{" "}
                            ✉
                            {s.tilesTotal > 0 && (
                              <div className="text-[10px]">
                                {s.tilesDone}/{s.tilesTotal} tiles
                                {s.tilesFailed ? `, ${s.tilesFailed} failed` : ""}
                              </div>
                            )}
                          </>
                        ) : (
                          "n/a"
                        )}
                      </TableCell>
                      <TableCell className="max-w-[200px] text-muted-foreground">
                        <span className="block truncate">
                          {truncate(keywords.slice(0, 2).join(", "), 40)}
                          {keywords.length > 2 ? "…" : ""}
                        </span>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-1">
                          {RESUMABLE.has(job.status) && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-xs"
                              onClick={() => void resume(job)}
                              disabled={resuming === job.id}
                              title="Continue from the last checkpoint"
                            >
                              {resuming === job.id ? (
                                <Loader2 className="h-3 w-3 motion-safe:animate-spin" />
                              ) : (
                                <Play className="h-3 w-3" />
                              )}
                              Resume
                            </Button>
                          )}
                          <IconButton title="Show on map" onClick={() => void showOnMap(job)}>
                            <MapIcon className="h-3.5 w-3.5" />
                          </IconButton>
                          <IconButton
                            title="View results"
                            disabled={!hasLeads}
                            onClick={() => setResultsJob(job)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </IconButton>
                          <IconButton
                            title="Export CSV"
                            disabled={!hasLeads || exportJob.isPending}
                            onClick={() => exportJob.mutate(job.id)}
                          >
                            <Download className="h-3.5 w-3.5" />
                          </IconButton>
                          <IconButton
                            title="Delete job"
                            danger
                            onClick={() => handleDelete(job.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </IconButton>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <ResultsDialog
        jobId={resultsJob?.id ?? null}
        jobName={resultsJob?.name ?? ""}
        onClose={() => setResultsJob(null)}
      />
    </div>
  );
}

function IconButton({
  title,
  onClick,
  disabled,
  danger,
  children,
}: {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className={`h-7 w-7 text-muted-foreground ${danger ? "hover:text-destructive" : "hover:text-foreground"}`}
      title={title}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </Button>
  );
}
