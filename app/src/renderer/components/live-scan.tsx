/**
 * Live scan UI: tile layer for the Leaflet map + floating status panel.
 * Tiles are drawn on a shared canvas renderer, so thousands of tiles stay smooth.
 */
import L from "leaflet";
import { AlertTriangle, CheckCircle2, Loader2, Square, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Rectangle, Tooltip } from "react-leaflet";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/wails";
import {
  clearLiveScan,
  OUTCOME_LABEL,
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

function tileStyle(t: LiveTile): L.PathOptions {
  const color = TILE_COLORS[t.status] ?? "#64748b";
  let fillOpacity = 0.35;
  if (t.status === "queued") fillOpacity = 0.04;
  else if (t.status === "empty") fillOpacity = 0.12;
  else if (t.status === "ok") fillOpacity = Math.min(0.2 + (t.newResults ?? 0) / 40, 0.75);
  else if (t.status === "scanning") fillOpacity = 0.6;
  return {
    color: t.saturated ? "#f59e0b" : color,
    weight: t.status === "scanning" || t.saturated ? 2 : 0.6,
    dashArray: t.saturated ? "4 3" : undefined,
    opacity: t.status === "queued" ? 0.35 : 0.9,
    fillColor: color,
    fillOpacity,
  };
}

export function LiveTilesLayer() {
  const live = useLiveScan();
  const renderer = useMemo(() => L.canvas({ padding: 0.5 }), []);
  const tiles = useMemo(() => Array.from(live.tiles.values()), [live.tiles]);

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
            pathOptions={tileStyle(t)}
          >
            <Tooltip direction="top" className="text-[11px]">
              <div className="font-medium">
                Tile {t.tile}
                {t.phase !== "base" ? ` · ${t.phase}` : ""} · {t.keyword}
              </div>
              <div>
                {t.status === "queued" || t.status === "scanning"
                  ? t.status
                  : `${OUTCOME_LABEL[t.status] ?? t.status}` +
                    (t.status === "ok" ? `: ${t.results} (${t.newResults} new)` : "")}
              </div>
              {t.httpStatus ? <div>HTTP {t.httpStatus} · {t.attempts} attempt(s)</div> : null}
              {t.detail ? <div className="max-w-56 whitespace-normal opacity-80">{t.detail}</div> : null}
            </Tooltip>
          </Rectangle>
        );
      })}
    </>
  );
}

function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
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

const LEGEND: Array<[TileStatus, string]> = [
  ["ok", "results"],
  ["empty", "empty"],
  ["scanning", "scanning"],
  ["rate_limited", "blocked / 429"],
  ["captcha", "CAPTCHA"],
  ["consent", "consent / network"],
];

export function LiveScanPanel({ onViewJobs }: { onViewJobs: () => void }) {
  const live = useLiveScan();
  const running = live.status === "running" || live.status === "pending";
  const now = useNow(running);
  const [stopping, setStopping] = useState(false);

  if (!live.jobId) return null;

  const done = Object.entries(live.counts)
    .filter(([k]) => k !== "cancelled")
    .reduce((n, [, v]) => n + v, 0);
  const base = live.totalCells || 1;
  const pct = Math.min(100, Math.round((done / base) * 100));
  const elapsed = live.startedAt ? now - live.startedAt : 0;
  const rate = elapsed > 5000 ? done / (elapsed / 60000) : 0;
  const remaining = Math.max(0, live.totalCells - done);
  const eta = rate > 0 ? (remaining / rate) * 60000 : null;
  const blocked = (live.counts.rate_limited ?? 0) + (live.counts.captcha ?? 0) + (live.counts.html ?? 0);

  const stop = async () => {
    setStopping(true);
    try {
      await api.cancelJob(live.jobId!);
    } finally {
      setStopping(false);
    }
  };

  return (
    <div className="flex h-full w-80 flex-col overflow-hidden rounded-xl border bg-card/95 shadow-lg backdrop-blur-sm">
      {/* Header */}
      <div className="border-b p-3">
        <div className="flex items-center gap-2">
          {running ? (
            <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
          ) : live.status === "completed" ? (
            <CheckCircle2 className="h-4 w-4 text-success" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-destructive" />
          )}
          <span className="text-sm font-semibold capitalize">{live.status}</span>
          <span className="truncate text-xs text-muted-foreground">{live.keyword}</span>
          <div className="ml-auto flex gap-1">
            {running ? (
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void stop()} disabled={stopping}>
                <Square className="h-3 w-3" /> Stop
              </Button>
            ) : (
              <Button size="icon" variant="ghost" className="h-7 w-7" title="Close" onClick={clearLiveScan}>
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>

        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full bg-blue-500 transition-all" style={{ width: `${pct}%` }} />
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <Kpi value={`${done}/${live.totalCells}`} label="tiles" />
          <Kpi value={String(live.entriesFound)} label="unique leads" />
          <Kpi value={running && eta !== null ? fmtDuration(eta) : fmtDuration(elapsed)} label={running ? "ETA" : "elapsed"} />
        </div>
        {live.transport && (
          <p className="mt-2 text-[10px] text-muted-foreground">
            transport: {live.transport} · {rate.toFixed(1)} tiles/min · saved {live.entriesWritten}
          </p>
        )}
      </div>

      {/* Waiting / blocked banner */}
      {live.waitingUntil && live.waitingUntil > now && (
        <div className="mx-3 mt-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs">
          {live.waitReason} — cooling down {fmtDuration(live.waitingUntil - now)}
        </div>
      )}
      {!running && blocked > 0 && live.status === "failed" && (
        <div className="mx-3 mt-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs">
          Google blocked this connection. Wait at least an hour before retrying, or add proxies in the config.
        </div>
      )}

      {/* Legend with counts */}
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 px-3 pt-3 text-[11px] text-muted-foreground">
        {LEGEND.map(([status, label]) => (
          <span key={status} className="flex items-center gap-1.5">
            <i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: TILE_COLORS[status] }} />
            {label}
            <span className="ml-auto tabular-nums text-foreground">
              {status === "consent"
                ? (live.counts.consent ?? 0) + (live.counts.network ?? 0)
                : status === "rate_limited"
                  ? (live.counts.rate_limited ?? 0) + (live.counts.html ?? 0) + (live.counts.http_error ?? 0)
                  : status === "scanning"
                    ? Array.from(live.tiles.values()).filter((t) => t.status === "scanning").length
                    : (live.counts[status] ?? 0)}
            </span>
          </span>
        ))}
      </div>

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

      <div className="border-t p-2">
        <Button variant="ghost" size="sm" className="w-full text-xs" onClick={onViewJobs}>
          View all jobs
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
