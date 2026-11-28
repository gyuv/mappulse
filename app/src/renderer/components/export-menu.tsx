import { ChevronDown, Download, FileText, Loader2, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  api,
  exporterConfigured,
  onEvent,
  type PluginInfo,
  type PluginSettings,
} from "@/lib/wails";
import { cn } from "@/lib/utils";

/**
 * "Export" button with every exporter plugin: files open a save dialog,
 * remote ones (Sheets, HubSpot, webhook) use the config from Settings.
 */
export function ExportMenu({ jobId }: { jobId: string }) {
  const [open, setOpen] = useState(false);
  const [exporters, setExporters] = useState<PluginInfo[]>([]);
  const [settings, setSettings] = useState<PluginSettings | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    Promise.all([api.listPlugins(), api.getPluginSettings()])
      .then(([p, s]) => {
        setExporters(p.filter((x) => x.kind === "exporter"));
        setSettings(s);
      })
      .catch((e) => toast.error(`Could not load exporters: ${String(e)}`));
    const close = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  useEffect(
    () =>
      onEvent("plugins:export-progress", (p) => {
        const x = p as { jobId?: string; done?: number; total?: number } | null;
        if (x?.jobId === jobId && typeof x.done === "number")
          setProgress({ done: x.done, total: x.total ?? 0 });
      }),
    [jobId]
  );

  const run = async (p: PluginInfo) => {
    setOpen(false);
    setBusy(p.id);
    setProgress(null);
    try {
      const r = await api.exportWith(jobId, p.id);
      if (!r) return; // save dialog cancelled
      toast.success(`Exported ${r.exported} leads to ${r.location}`);
      if (r.errors?.length) toast.warning(`${p.name} rejected some rows: ${r.errors[0]}`);
    } catch (err) {
      toast.error(`${p.name} export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const files = exporters.filter((p) => p.target === "file");
  const remote = exporters.filter((p) => p.target === "remote");

  const item = (p: PluginInfo) => {
    const configured = p.target === "file" || exporterConfigured(p, settings);
    const usable = p.status.available && configured;
    return (
      <button
        key={p.id}
        type="button"
        role="menuitem"
        disabled={!usable}
        onClick={() => void run(p)}
        className={cn(
          "flex w-full items-start gap-2 rounded-[6px] px-2 py-1.5 text-left text-xs",
          usable ? "cursor-pointer hover:bg-[var(--color-fill-1)]" : "cursor-not-allowed opacity-60"
        )}
      >
        {p.target === "file" ? (
          <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        ) : (
          <Send className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        )}
        <span className="min-w-0">
          <span className="block font-medium">{p.name}</span>
          {!p.status.available ? (
            <span className="block text-muted-foreground">{p.status.reason}</span>
          ) : !configured ? (
            <span className="block text-muted-foreground">Configure in Settings → Plugins</span>
          ) : null}
        </span>
      </button>
    );
  };

  return (
    <div ref={root} className="relative">
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen((o) => !o)}
        disabled={!!busy}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {busy ? <Loader2 className="motion-safe:animate-spin" /> : <Download />}
        {busy && progress && progress.total > 0
          ? `Exporting ${progress.done}/${progress.total}`
          : busy
            ? "Exporting…"
            : "Export"}
        <ChevronDown />
      </Button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-1 w-64 rounded-[var(--radius-control)] border border-[var(--color-rule)] bg-[var(--color-paper-3)] p-1 shadow-[var(--shadow-control)]"
        >
          {exporters.length === 0 ? (
            <div className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
              Loading…
            </div>
          ) : (
            <>
              <div className="px-2 pb-0.5 pt-1 text-[11px] text-muted-foreground">File</div>
              {files.map(item)}
              <div className="px-2 pb-0.5 pt-2 text-[11px] text-muted-foreground">Send to</div>
              {remote.map(item)}
            </>
          )}
        </div>
      )}
    </div>
  );
}
