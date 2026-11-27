import { ChevronLeft, ChevronRight, Download, Loader2, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RESULTS_PAGE_SIZE, useExportJob, useResults } from "@/hooks/use-jobs";
import { useLiveScan } from "@/lib/live-scan";
import { cn, truncate } from "@/lib/utils";

interface ResultsDialogProps {
  jobId: string | null;
  jobName: string;
  onClose: () => void;
}

/** The columns people actually read first; the rest are behind "All columns". */
const KEY_COLUMNS = [
  "title",
  "category",
  "phone",
  "emails",
  "website",
  "review_rating",
  "review_count",
  "address",
  "socials",
  "website_phones",
  "people",
  "status",
  "link",
];

export function ResultsDialog({ jobId, jobName, onClose }: ResultsDialogProps) {
  const live = useLiveScan();
  const running = live.jobId === jobId && (live.status === "running" || live.status === "pending");
  const [page, setPage] = useState(0);
  const [allColumns, setAllColumns] = useState(false);
  const [emailOnly, setEmailOnly] = useState(false);
  const [query, setQuery] = useState("");
  const { data, isLoading, isError } = useResults(jobId, page, running);
  const exportJob = useExportJob();

  const columnIdx = useMemo(() => {
    if (!data) return [];
    if (allColumns) return data.columns.map((_, i) => i);
    return KEY_COLUMNS.map((c) => data.columns.indexOf(c)).filter((i) => i >= 0);
  }, [data, allColumns]);

  const rows = useMemo(() => {
    if (!data) return [];
    const emailCol = data.columns.indexOf("emails");
    const q = query.trim().toLowerCase();
    return data.rows.filter((r) => {
      if (emailOnly && !(r[emailCol] ?? "").includes("@")) return false;
      return (
        !q ||
        r.some((v) =>
          String(v ?? "")
            .toLowerCase()
            .includes(q)
        )
      );
    });
  }, [data, emailOnly, query]);

  const pages = data ? Math.max(1, Math.ceil(data.total / RESULTS_PAGE_SIZE)) : 1;

  return (
    <Dialog
      open={!!jobId}
      onOpenChange={(open) => {
        if (!open) {
          setPage(0);
          onClose();
        }
      }}
    >
      <DialogContent className="flex max-h-[88vh] max-w-6xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="flex-row items-center justify-between gap-3 border-b pl-5 pr-14 py-4">
          <div className="flex items-center gap-3">
            <DialogTitle className="text-base">{jobName || "Scraped Results"}</DialogTitle>
            {data && <Badge variant="secondary">{data.total} leads</Badge>}
            {running && <Badge variant="warning">live</Badge>}
          </div>
          {jobId && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => exportJob.mutate(jobId)}
              disabled={exportJob.isPending}
            >
              {exportJob.isPending ? (
                <Loader2 className="motion-safe:animate-spin" />
              ) : (
                <Download />
              )}
              Export CSV
            </Button>
          )}
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2 border-b px-5 py-2 text-xs">
          <div className="relative w-64">
            <Search className="absolute left-2 top-2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter this page…"
              className="h-8 pl-7 text-xs"
            />
          </div>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={emailOnly}
              onChange={(e) => setEmailOnly(e.target.checked)}
            />{" "}
            with email only
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={allColumns}
              onChange={(e) => setAllColumns(e.target.checked)}
            />{" "}
            all columns
          </label>
          <div className="ml-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              disabled={page === 0}
              onClick={() => setPage((p) => p - 1)}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="tabular-nums text-muted-foreground">
              page {page + 1} / {pages}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              disabled={page + 1 >= pages}
              onClick={() => setPage((p) => p + 1)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="flex-1 overflow-auto px-5 py-3">
          {isLoading && (
            <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">
              <Loader2 className="mr-2 motion-safe:animate-spin" />
              Loading results…
            </div>
          )}
          {isError && (
            <div className="flex h-40 items-center justify-center text-sm text-destructive">
              Failed to load results.
            </div>
          )}
          {!isLoading && !isError && data && rows.length === 0 && (
            <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">
              {data.total === 0
                ? "No leads yet for this job."
                : "No leads on this page match the filter."}
            </div>
          )}
          {data && rows.length > 0 && (
            <Table className="min-w-[900px]">
              <TableHeader>
                <TableRow>
                  {columnIdx.map((i) => (
                    <TableHead key={i} className="whitespace-nowrap text-xs">
                      {data.columns[i]}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row, r) => (
                  <TableRow key={r}>
                    {columnIdx.map((i) => {
                      const val = row[i] != null ? String(row[i]) : "";
                      const col = data.columns[i];
                      return (
                        <TableCell
                          key={i}
                          title={val}
                          className={cn(
                            "max-w-[260px] text-xs",
                            col === "title" && "font-medium",
                            col === "emails" && val && "text-success"
                          )}
                        >
                          <span className="block truncate">{truncate(val, 90)}</span>
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
