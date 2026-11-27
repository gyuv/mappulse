/**
 * Live scan UI: tile + lead layers for the Leaflet map and the floating job
 * panel. Everything draws on a shared canvas renderer so thousands of tiles
 * and pins stay smooth.
 */
import L from "leaflet";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  Pause,
  Play,
  Square,
  Table2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CircleMarker, Rectangle, Tooltip } from "react-leaflet";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/wails";
import {
  baseTileProgress,
  clearLiveScan,
  OUTCOME_LABEL,
  REASON_LABEL,
  selectTile,
  tileCounts,
  useLiveScan,
  type LiveTile,
  type TileStatus,
} from "@/lib/live-scan";
import { cn } from "@/lib/utils";

const KM_PER_DEG = 111.32;

export const TILE_COLORS: Record<TileStatus, string> = {
  queued: "#64748b",
  scanning: "#3b82f6",
  ok: "#22c55e",
  empty: "#94a3b8",
  consent: "#f59e0b",
  rate_limited: "#ef4444",
  captcha: "#a855f7",
  html: "#ef4444",
  parse_error: "#f97316",
  http_error: "#ef4444",
  network: "#f59e0b",
  cancelled: "#475569",
};

function tileStyle(t: LiveTile, selected: boolean): L.PathOptions {
  const color = TILE_COLORS[t.status] ?? "#64748b";
  let fillOpacity = 0.35;
  if (t.status === "queued") fillOpacity = 0.04;
  else if (t.status === "empty") fillOpacity = 0.12;
  else if (t.status === "ok") fillOpacity = Math.min(0.15 + (t.newResults ?? 0) / 40, 0.7);
  else if (t.status === "scanning") fillOpacity = 0.6;
  return {
    color: selected ? "#0ea5e9" : t.saturated ? "#f59e0b" : color,
    weight: selected ? 3 : t.status === "scanning" || t.saturated ? 2 : 0.6,
    dashArray: t.saturated && !selected ? "4 3" : undefined,
    opacity: t.status === "queued" ? 0.35 : 0.9,
    fillColor: color,
    fillOpacity,
  };
}

export function LiveTilesLayer() {
  const live = useLiveScan();
  const renderer = useMemo(() => L.canvas({ padding: 0.5 }), []);
  // Children last so they draw on top of their saturated parents.
  const tiles = useMemo(
    () => Array.from(live.tiles.values()).sort((a, b) => a.depth - b.depth),
    [live.tiles]
  );

  return (
    <>
      {tiles.map((t) => {
        const halfLat = t.sizeKm / KM_PER_DEG / 2;
        const halfLon = t.sizeKm / (KM_PER_DEG * Math.cos((t.lat * Math.PI) / 180)) / 2;
        return (
          <Rectangle
            key={t.key}
            renderer={renderer}
            bounds={[
              [t.lat - halfLat, t.lon - halfLon],
              [t.lat + halfLat, t.lon + halfLon],
            ]}
            pathOptions={tileStyle(t, live.selectedTile === t.key)}
            eventHandlers={{ click: () => selectTile(t.key) }}
          >
            <Tooltip direction="top" className="text-[11px]">
              Tile {t.tile} · {OUTCOME_LABEL[t.status] ?? t.status}
              {t.status === "ok" ? ` · ${t.results} (${t.newResults} new)` : ""}
            </Tooltip>
          </Rectangle>
        );
      })}
    </>
  );
}

export function LiveLeadsLayer() {
  const live = useLiveScan();
  const renderer = useMemo(() => L.canvas({ padding: 0.5 }), []);
  return (
    <>
      {live.leads.map((l, i) => (
        <CircleMarker
          key={i}
          renderer={renderer}
          center={[l.lat, l.lon]}
          radius={3.5}
          pathOptions={{
            color: l.hasEmail ? "#16a34a" : "#0f172a",
            weight: 1,
            fillColor: l.hasEmail ? "#4ade80" : "#e2e8f0",
            fillOpacity: 0.95,
          }}
        >
          <Tooltip direction="top" className="text-[11px]">
            {l.title}
            {l.email ? ` · ${l.email}` : ""}
          </Tooltip>
        </CircleMarker>
      ))}
    </>
  );
}

function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return m > 0 ? `${m}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

const LEGEND: Array<{ label: string; color: string; statuses: TileStatus[] }> = [
  { label: "results", color: TILE_COLORS.ok, statuses: ["ok"] },
  { label: "empty", color: TILE_COLORS.empty, statuses: ["empty"] },
  { label: "scanning", color: TILE_COLORS.scanning, statuses: ["scanning"] },
  { label: "queued", color: TILE_COLORS.queued, statuses: ["queued"] },
  {
    label: "blocked / 429",
    color: TILE_COLORS.rate_limited,
    statuses: ["rate_limited", "html", "http_error"],
  },
  { label: "CAPTCHA", color: TILE_COLORS.captcha, statuses: ["captcha"] },
  {
    label: "consent / network",
    color: TILE_COLORS.consent,
    statuses: ["consent", "network", "parse_error"],
  },
];

export function LiveScanPanel({
  onViewResults,
  onExport,
}: {
  onViewResults: (jobId: string, name: string) => void;
  onExport: (jobId: string) => void;
}) {
  const live = useLiveScan();
  const running = live.status === "running" || live.status === "pending";
  const now = useNow(running || !!live.resumeAt);
  const [busy, setBusy] = useState<null | "pause" | "resume" | "stop">(null);
  // Pause/Stop take a few seconds (in-flight work winds down): show that
  // immediately and clear it when the job's status actually changes.
  const [stopping, setStopping] = useState<null | "pause" | "stop">(null);
  useEffect(() => setStopping(null), [live.status, live.jobId]);

  const counts = useMemo(() => tileCounts(live.tiles), [live.tiles]);
  const progress = useMemo(() => baseTileProgress(live.tiles), [live.tiles]);

  if (!live.jobId) return null;
  const jobId = live.jobId;

  const pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  const elapsed = live.startedAt && running ? now - live.startedAt : 0;
  const doneThisRun = Math.max(0, progress.done - live.doneAtStart);
  const ratePerMin = elapsed > 10_000 && doneThisRun > 0 ? doneThisRun / (elapsed / 60000) : 0;
  const eta = ratePerMin > 0 ? ((progress.total - progress.done) / ratePerMin) * 60000 : null;
  const leads = live.summary?.places ?? 0;
  const enriched = live.summary?.placesDone ?? 0;
  const withEmail = live.summary?.withEmail ?? 0;
  const resumeIn = live.resumeAt ? Date.parse(live.resumeAt) - now : 0;
  const resumable = ["paused", "interrupted", "failed", "cancelled"].includes(live.status);

  const act = async (kind: "pause" | "resume" | "stop") => {
    setBusy(kind);
    if (kind !== "resume") setStopping(kind);
    try {
      if (kind === "pause") await api.pauseJob(jobId);
      else if (kind === "stop") await api.cancelJob(jobId);
      else await api.resumeJob(jobId);
    } catch (err) {
      setStopping(null);
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const selected = live.selectedTile ? live.tiles.get(live.selectedTile) : undefined;

  return (
    <div className="flex h-full w-[22rem] flex-col overflow-hidden rounded-xl border bg-card/95 shadow-lg backdrop-blur-sm">
      {/* Header */}
      <div className="border-b p-3">
        <div className="flex items-center gap-2">
          {running ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-500" />
          ) : live.status === "completed" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
          ) : (
            <AlertTriangle
              className={cn(
                "h-4 w-4 shrink-0",
                live.status === "failed" ? "text-destructive" : "text-warning"
              )}
            />
          )}
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">
              {live.jobName || live.keyword || "Scan"}
            </div>
            <div className="text-[11px] capitalize text-muted-foreground">
              {stopping === "pause" ? "Pausing…" : stopping === "stop" ? "Stopping…" : live.status}
              {live.browser ? ` · ${live.browser}` : ""}
            </div>
          </div>
          <div className="ml-auto flex shrink-0 gap-1">
            {running && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => void act("pause")}
                  disabled={!!busy || !!stopping}
                  title="Pause — keeps all progress"
                >
                  <Pause className="h-3 w-3" /> Pause
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => void act("stop")}
                  disabled={!!busy || !!stopping}
                  title="Stop this job"
                >
                  <Square className="h-3 w-3" />
                </Button>
              </>
            )}
            {resumable && (
              <Button
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => void act("resume")}
                disabled={!!busy}
              >
                {busy === "resume" ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Play className="h-3 w-3" />
                )}{" "}
                Resume
              </Button>
            )}
            {!running && (
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                title="Close"
                onClick={clearLiveScan}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>

        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full bg-blue-500 transition-all" style={{ width: `${pct}%` }} />
        </div>

        <div className="mt-3 grid grid-cols-4 gap-1 text-center">
          <Kpi value={String(leads)} label="leads" />
          <Kpi value={String(withEmail)} label="with email" />
          <Kpi value={`${progress.done}/${progress.total}`} label="tiles" />
          <Kpi
            value={running ? (eta !== null ? fmtDuration(eta) : "…") : `${pct}%`}
            label={running ? "ETA" : "covered"}
          />
        </div>

        {/* Pipeline */}
        <div className="mt-3 space-y-1.5 text-[11px]">
          <Stage label="Found" value={leads} max={Math.max(leads, 1)} color="bg-sky-500" />
          <Stage
            label="Enriched"
            value={enriched}
            max={Math.max(leads, 1)}
            color="bg-emerald-500"
            hint={
              live.pipeline && running
                ? `${live.pipeline.active} working · ${live.pipeline.queued} queued${live.pipeline.browserPages ? ` · ${live.pipeline.browserPages} browser` : ""}`
                : undefined
            }
          />
        </div>
      </div>

      {/* Banners */}
      {live.resumeAt && resumeIn > 0 && (
        <Banner tone="warn">
          {running ? "Cooling down after a block" : "Auto-resume"} in {fmtDuration(resumeIn)}
        </Banner>
      )}
      {!running && live.failureReason && (
        <Banner tone={live.status === "failed" ? "error" : "warn"}>
          {REASON_LABEL[live.failureReason] ?? live.failureReason}.{" "}
          {live.failureReason === "time-limit"
            ? "Resume to continue where it stopped."
            : ["captcha", "rate-limited", "html-block"].includes(live.failureReason)
              ? "Progress is saved. Wait it out (auto-resume) or add proxies, then Resume."
              : ""}
        </Banner>
      )}

      {/* Legend */}
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 px-3 pt-3 text-[11px] text-muted-foreground">
        {LEGEND.map((l) => (
          <span key={l.label} className="flex items-center gap-1.5">
            <i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: l.color }} />
            {l.label}
            <span className="ml-auto tabular-nums text-foreground">
              {l.statuses.reduce((n, s) => n + (counts[s] ?? 0), 0)}
            </span>
          </span>
        ))}
        <span className="col-span-2 mt-1 flex items-center gap-1.5">
          <i className="inline-block h-2.5 w-2.5 rounded-full border border-green-700 bg-green-400" />{" "}
          lead with email
          <i className="ml-2 inline-block h-2.5 w-2.5 rounded-full border border-slate-900 bg-slate-200" />{" "}
          lead
        </span>
      </div>

      {/* Tile inspector */}
      {selected && (
        <div className="mx-3 mt-3 rounded-md border bg-muted/40 p-2 text-[11px]">
          <div className="mb-1 flex items-center justify-between font-medium">
            Tile {selected.tile}
            {selected.phase !== "base" ? ` · ${selected.phase} (depth ${selected.depth})` : ""}
            <button
              className="text-muted-foreground hover:text-foreground"
              onClick={() => selectTile(null)}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          <Row k="Status" v={OUTCOME_LABEL[selected.status] ?? selected.status} />
          {selected.status === "ok" && (
            <Row
              k="Results"
              v={`${selected.results} (${selected.newResults} new)${selected.inTile !== undefined ? ` · ${selected.inTile} inside tile` : ""}${selected.saturated ? " · dense → split" : ""}`}
            />
          )}
          {!!selected.httpStatus && <Row k="HTTP" v={String(selected.httpStatus)} />}
          {!!selected.attempts && <Row k="Attempts" v={String(selected.attempts)} />}
          <Row k="Centre" v={`${selected.lat.toFixed(5)}, ${selected.lon.toFixed(5)}`} />
          <Row k="Size" v={`${(selected.sizeKm * 1000).toFixed(0)} m`} />
          {selected.detail && <Row k="Detail" v={selected.detail} />}
          {!["ok", "empty", "queued", "scanning"].includes(selected.status) && !running && (
            <p className="mt-1 text-muted-foreground">Resume retries failed tiles.</p>
          )}
        </div>
      )}

      {/* Activity log */}
      <div className="mt-3 flex-1 overflow-auto border-t px-3 py-2 font-mono text-[11px] leading-relaxed">
        {live.log.map((l, i) => (
          <div
            key={`${l.ts}-${i}`}
            className={cn(
              "truncate",
              l.level === "ok" && "text-success",
              l.level === "warn" && "text-warning",
              l.level === "error" && "text-destructive",
              l.level === "info" && "text-muted-foreground"
            )}
            title={l.text}
          >
            <span className="opacity-60">{new Date(l.ts).toLocaleTimeString()}</span> {l.text}
          </div>
        ))}
      </div>

      <div className="flex gap-1 border-t p-2">
        <Button
          variant="ghost"
          size="sm"
          className="flex-1 text-xs"
          disabled={leads === 0}
          onClick={() => onViewResults(jobId, live.jobName)}
        >
          <Table2 className="h-3.5 w-3.5" /> Results
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="flex-1 text-xs"
          disabled={leads === 0}
          onClick={() => onExport(jobId)}
        >
          <Download className="h-3.5 w-3.5" /> Export CSV
        </Button>
      </div>
    </div>
  );
}

function Kpi({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <div className="text-sm font-semibold tabular-nums">{value}</div>
      <div className="text-[10px] text-muted-foreground">{label}</div>
    </div>
  );
}

function Stage({
  label,
  value,
  max,
  color,
  hint,
}: {
  label: string;
  value: number;
  max: number;
  color: string;
  hint?: string;
}) {
  return (
    <div>
      <div className="flex justify-between text-muted-foreground">
        <span>{label}</span>
        <span className="tabular-nums">
          {hint ? <span className="mr-2 opacity-80">{hint}</span> : null}
          {value}
        </span>
      </div>
      <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-muted">
        <div
          className={cn("h-full transition-all", color)}
          style={{ width: `${Math.min(100, (value / max) * 100)}%` }}
        />
      </div>
    </div>
  );
}

function Banner({ tone, children }: { tone: "warn" | "error"; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "mx-3 mt-3 flex items-start gap-1.5 rounded-md border px-3 py-2 text-xs",
        tone === "error"
          ? "border-destructive/40 bg-destructive/10"
          : "border-warning/40 bg-warning/10"
      )}
    >
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-muted-foreground">{k}</span>
      <span className="truncate text-right" title={v}>
        {v}
      </span>
    </div>
  );
}
