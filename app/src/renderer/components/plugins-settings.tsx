import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FolderOpen,
  Loader2,
  Play,
  RefreshCw,
  Save,
  ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  api,
  onEvent,
  type ConfigField,
  type DetectorReport,
  type DetectorSiteResult,
  type ExporterConfig,
  type McpStatus,
  type PluginInfo,
  type PluginSettings,
} from "@/lib/wails";
import { cn } from "@/lib/utils";

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

function StatusBadge({ plugin }: { plugin: PluginInfo }) {
  return plugin.status.available ? (
    <Badge variant="success">available</Badge>
  ) : (
    <Badge variant="secondary">unavailable</Badge>
  );
}

// ─── Engines ────────────────────────────────────────────────────────────────

type EngineField = "googleBrowser" | "enrichBrowser" | "enrichHttp";

function PluginSelect({
  label,
  hint,
  value,
  options,
  accepted,
  onPick,
}: {
  label: string;
  hint: string;
  value: string;
  options: PluginInfo[];
  accepted: string[];
  onPick: (id: string) => void;
}) {
  const current = options.find((o) => o.id === value);
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      <Select value={value} onValueChange={onPick}>
        <SelectTrigger className="h-9 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.id} value={o.id} disabled={!o.status.available} className="text-xs">
              {o.name}
              {!o.status.available && " · unavailable"}
              {o.licenceWarning && !accepted.includes(o.id) && " · licence"}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Hint>{hint}</Hint>
      {current && !current.status.available && (
        <p className="text-xs text-warning">{current.status.reason}</p>
      )}
    </div>
  );
}

function EnginesCard({
  plugins,
  settings,
  save,
}: {
  plugins: PluginInfo[];
  settings: PluginSettings;
  save: (patch: Partial<PluginSettings>) => Promise<void>;
}) {
  const [pending, setPending] = useState<{ field: EngineField; plugin: PluginInfo } | null>(null);
  const engines = plugins.filter((p) => p.kind === "browser-engine");
  const http = plugins.filter((p) => p.kind === "http-client");
  const impit = plugins.find((p) => p.id === "impit");

  const pick = (field: EngineField, id: string) => {
    const plugin = plugins.find((p) => p.id === id);
    if (!plugin) return;
    if (plugin.licenceWarning && !settings.acceptedLicences.includes(id)) {
      setPending({ field, plugin });
      return;
    }
    setPending(null);
    void save({ [field]: id });
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm">Engines</CardTitle>
        <CardDescription className="text-xs">
          Which browser and HTTP client do the work. Anything that can&apos;t start falls back to
          Chrome and says so in the activity log.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <PluginSelect
          label="Browser for Google"
          hint="Warms up Google sessions, opens place pages, and runs browser-fetch searches."
          value={settings.googleBrowser}
          options={engines.filter((p) => p.roles?.includes("google"))}
          accepted={settings.acceptedLicences}
          onPick={(id) => pick("googleBrowser", id)}
        />
        <PluginSelect
          label="Browser for JavaScript sites"
          hint="Renders business websites that show nothing without JavaScript, while looking for emails. Never used for Google."
          value={settings.enrichBrowser}
          options={engines.filter((p) => p.roles?.includes("enrich"))}
          accepted={settings.acceptedLicences}
          onPick={(id) => pick("enrichBrowser", id)}
        />
        <PluginSelect
          label="HTTP client for websites"
          hint="Fetches business websites. impit's connection looks like Chrome's, so fewer sites block it."
          value={settings.enrichHttp}
          options={http}
          accepted={settings.acceptedLicences}
          onPick={(id) => pick("enrichHttp", id)}
        />
        <div className="space-y-1.5">
          <Label className="text-xs">Default search request method</Label>
          <Select
            value={settings.searchTransport}
            onValueChange={(v) =>
              void save({ searchTransport: v as PluginSettings["searchTransport"] })
            }
          >
            <SelectTrigger className="h-9 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="api" className="text-xs">
                Standard (direct request)
              </SelectItem>
              <SelectItem value="page" className="text-xs">
                Browser fetch (real Chrome fingerprint)
              </SelectItem>
              <SelectItem value="impit" disabled={!impit?.status.available} className="text-xs">
                impit: Chrome TLS, no browser{!impit?.status.available && " · unavailable"}
              </SelectItem>
            </SelectContent>
          </Select>
          <Hint>New scans start with this method. You can still change it per scan.</Hint>
        </div>

        {pending && (
          <div className="space-y-2 rounded-[var(--radius-control)] bg-[var(--tint-warning)] p-3 text-xs text-[var(--text-warning)]">
            <div className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-3.5 w-3.5" />
              {pending.plugin.name}: licence
            </div>
            <p>{pending.plugin.licenceWarning}</p>
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={() => {
                  const p = pending;
                  setPending(null);
                  void save({
                    acceptedLicences: [...settings.acceptedLicences, p.plugin.id],
                    [p.field]: p.plugin.id,
                  });
                }}
              >
                <Check />I understand
              </Button>
              <Button size="sm" variant="outline" onClick={() => setPending(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Plugin list ────────────────────────────────────────────────────────────

const KIND_LABEL: Record<PluginInfo["kind"], string> = {
  "http-client": "HTTP client",
  "browser-engine": "Browser",
  exporter: "Exporter",
};

function PluginListCard({ plugins }: { plugins: PluginInfo[] }) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm">Installed plugins</CardTitle>
        <CardDescription className="text-xs">
          Optional packages (Camoufox, CloakBrowser) and binaries (Lightpanda in <code>bin/</code>)
          go in the plugins folder; the app picks them up without a rebuild.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="divide-y divide-[var(--color-rule)]">
          {plugins.map((p) => (
            <div key={p.id} className="space-y-0.5 py-2 first:pt-0">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium">{p.name}</span>
                <span className="text-muted-foreground">{KIND_LABEL[p.kind]}</span>
                <span className="text-muted-foreground">· {p.licence}</span>
                <span className="ml-auto flex items-center gap-2">
                  {p.homepage && (
                    <a
                      href={p.homepage}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[var(--text-accent)]"
                      aria-label={`${p.name} homepage`}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                  <StatusBadge plugin={p} />
                </span>
              </div>
              {!p.status.available && p.status.reason && (
                <p className="break-all text-xs text-muted-foreground">{p.status.reason}</p>
              )}
            </div>
          ))}
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void api.openPluginFolder().catch((e) => toast.error(errText(e)))}
        >
          <FolderOpen />
          Open plugins folder
        </Button>
      </CardContent>
    </Card>
  );
}

// ─── Exporters ──────────────────────────────────────────────────────────────

function FieldInput({
  field,
  value,
  onChange,
}: {
  field: ConfigField;
  value: string | number | boolean | undefined;
  onChange: (v: string | number | boolean) => void;
}) {
  const id = `field-${field.key}`;
  if (field.type === "boolean") {
    return (
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={id} className="text-xs">
          {field.label}
        </Label>
        <Switch
          id={id}
          checked={value === undefined ? field.default === true : value === true}
          onCheckedChange={onChange}
        />
      </div>
    );
  }
  const str = value === undefined ? String(field.default ?? "") : String(value);
  const multiline =
    field.type === "textarea" || (field.type === "secret" && field.key === "serviceAccount");
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">
        {field.label}
        {field.required && <span className="text-destructive"> *</span>}
      </Label>
      {multiline ? (
        <Textarea
          id={id}
          rows={3}
          value={str}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
          className={cn("text-xs", field.type === "secret" && "font-mono")}
          spellCheck={false}
        />
      ) : (
        <Input
          id={id}
          type={field.type === "secret" ? "password" : field.type === "number" ? "number" : "text"}
          value={str}
          placeholder={field.placeholder}
          onChange={(e) =>
            onChange(field.type === "number" ? Number(e.target.value) : e.target.value)
          }
          className="h-9 text-xs"
          autoComplete="off"
          spellCheck={false}
        />
      )}
      {field.help && <Hint>{field.help}</Hint>}
    </div>
  );
}

function ExporterRow({
  plugin,
  saved,
  save,
}: {
  plugin: PluginInfo;
  saved: { config: ExporterConfig; autoOnComplete: boolean } | undefined;
  save: (patch: Partial<PluginSettings>) => Promise<void>;
}) {
  const [config, setConfig] = useState<ExporterConfig>(saved?.config ?? {});
  const [auto, setAuto] = useState(saved?.autoOnComplete ?? false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setConfig(saved?.config ?? {});
    setAuto(saved?.autoOnComplete ?? false);
  }, [saved]);
  const fields = plugin.configFields ?? [];

  const persist = async (next: { config: ExporterConfig; autoOnComplete: boolean }) => {
    setSaving(true);
    try {
      await save({ exporters: { [plugin.id]: next } });
    } finally {
      setSaving(false);
    }
  };

  const autoSwitch = (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={`auto-${plugin.id}`} className="text-xs">
        Export automatically when a job completes
        {plugin.target === "file" && (
          <span className="text-muted-foreground"> (into the exports folder)</span>
        )}
      </Label>
      <Switch
        id={`auto-${plugin.id}`}
        checked={auto}
        onCheckedChange={(v) => {
          setAuto(v);
          void persist({ config, autoOnComplete: v });
        }}
      />
    </div>
  );

  if (plugin.target !== "remote" || fields.length === 0) {
    return (
      <div className="space-y-1 py-2">
        <div className="flex items-center gap-2 text-xs font-medium">
          {plugin.name}
          {plugin.fileExtension && (
            <span className="text-muted-foreground">.{plugin.fileExtension}</span>
          )}
        </div>
        {autoSwitch}
      </div>
    );
  }

  return (
    <Collapsible className="py-2">
      <CollapsibleTrigger className="group flex w-full cursor-pointer items-center gap-2 text-left text-xs font-medium">
        {plugin.name}
        {saved?.autoOnComplete && <Badge variant="default">auto</Badge>}
        <ChevronDown className="ml-auto h-3.5 w-3.5 transition-transform group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 pt-3">
        <Hint>{plugin.description}</Hint>
        {fields.map((f) => (
          <FieldInput
            key={f.key}
            field={f}
            value={config[f.key]}
            onChange={(v) => setConfig((c) => ({ ...c, [f.key]: v }))}
          />
        ))}
        {autoSwitch}
        <Button
          size="sm"
          disabled={saving}
          onClick={() => void persist({ config, autoOnComplete: auto })}
        >
          {saving ? <Loader2 className="motion-safe:animate-spin" /> : <Save />}
          Save {plugin.name}
        </Button>
      </CollapsibleContent>
    </Collapsible>
  );
}

function ExportersCard({
  plugins,
  settings,
  save,
}: {
  plugins: PluginInfo[];
  settings: PluginSettings;
  save: (patch: Partial<PluginSettings>) => Promise<void>;
}) {
  const exporters = plugins.filter((p) => p.kind === "exporter");
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm">Exporters</CardTitle>
        <CardDescription className="text-xs">
          Send leads to files, Google Sheets, HubSpot or any webhook. Tokens and keys are encrypted
          with your system keychain and never shown again after saving.
        </CardDescription>
      </CardHeader>
      <CardContent className="divide-y divide-[var(--color-rule)]">
        {exporters.map((p) => (
          <ExporterRow key={p.id} plugin={p} saved={settings.exporters[p.id]} save={save} />
        ))}
      </CardContent>
    </Card>
  );
}

// ─── MCP ────────────────────────────────────────────────────────────────────

function McpCard({
  settings,
  save,
}: {
  settings: PluginSettings;
  save: (patch: Partial<PluginSettings>) => Promise<void>;
}) {
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [port, setPort] = useState(String(settings.mcp.port));

  useEffect(() => {
    api
      .getMcpStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
    return onEvent("mcp:status", (s) => {
      if (s && typeof s === "object") setStatus(s as McpStatus);
    });
  }, []);
  useEffect(() => setPort(String(settings.mcp.port)), [settings.mcp.port]);

  const saveMcp = (patch: Partial<PluginSettings["mcp"]>) =>
    save({ mcp: { ...settings.mcp, ...patch } });

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${what} copied`);
    } catch (err) {
      toast.error(`Copy failed: ${errText(err)}`);
    }
  };

  const copyClaudeCode = async () => {
    try {
      const token = await api.getMcpToken();
      const url = status?.url ?? `http://127.0.0.1:${settings.mcp.port}/mcp`;
      await copy(
        `claude mcp add --transport http google-maps-leads ${url} --header "Authorization: Bearer ${token}"`,
        "Claude Code command"
      );
    } catch (err) {
      toast.error(errText(err));
    }
  };

  const copyDesktop = () => {
    if (!status) return;
    void copy(
      JSON.stringify(
        {
          mcpServers: {
            "google-maps-leads": {
              command: status.stdio.command,
              args: status.stdio.args,
              env: status.stdio.env,
            },
          },
        },
        null,
        2
      ),
      "Claude Desktop config"
    );
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm">AI agents (MCP)</CardTitle>
        <CardDescription className="text-xs">
          Let Claude, Cursor or any MCP client search your leads, export them and start scans. The
          server listens on this computer only and needs a token.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="mcp-enabled" className="text-xs">
            Serve MCP while the app is open
          </Label>
          <Switch
            id="mcp-enabled"
            checked={settings.mcp.enabled}
            onCheckedChange={(v) => void saveMcp({ enabled: v })}
          />
        </div>
        <div className="flex items-end gap-2">
          <div className="w-32 space-y-1.5">
            <Label htmlFor="mcp-port" className="text-xs">
              Port
            </Label>
            <Input
              id="mcp-port"
              type="number"
              min={1024}
              max={65535}
              value={port}
              onChange={(e) => setPort(e.target.value)}
              className="h-9 text-xs"
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={Number(port) === settings.mcp.port}
            onClick={() => void saveMcp({ port: Number(port) })}
          >
            Apply port
          </Button>
        </div>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="mcp-control" className="text-xs">
            Allow agents to start, pause and stop scans
          </Label>
          <Switch
            id="mcp-control"
            checked={settings.mcp.allowControl}
            onCheckedChange={(v) => void saveMcp({ allowControl: v })}
          />
        </div>

        <div className="rounded-[var(--radius-control)] bg-[var(--color-fill-1)] p-3 text-xs">
          {status?.running ? (
            <span className="flex items-center gap-1.5 text-[var(--text-success)]">
              <Check className="h-3.5 w-3.5" />
              Running at <code>{status.url}</code>
            </span>
          ) : status?.error ? (
            <span className="text-destructive">{status.error}</span>
          ) : (
            <span className="text-muted-foreground">
              {settings.mcp.enabled ? "Starting…" : "Off"}
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!status?.running}
            onClick={() => void copyClaudeCode()}
          >
            <Copy />
            Copy Claude Code command
          </Button>
          <Button size="sm" variant="outline" disabled={!status} onClick={copyDesktop}>
            <Copy />
            Copy Claude Desktop config
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void api
                .regenerateMcpToken()
                .then((s) => {
                  setStatus(s);
                  toast.success("New token created. Update your MCP clients.");
                })
                .catch((e) => toast.error(errText(e)))
            }
          >
            <RefreshCw />
            Regenerate token
          </Button>
        </div>
        <Hint>
          Claude Code connects over HTTP to the running app (full access). Claude Desktop launches a
          stdio server that reads your saved leads and exports them, but cannot start scans.
        </Hint>
      </CardContent>
    </Card>
  );
}

// ─── Bot-detector check ─────────────────────────────────────────────────────

const VERDICT_VARIANT = {
  pass: "success",
  fail: "destructive",
  unknown: "secondary",
  error: "warning",
} as const;

function DetectorsCard() {
  const [running, setRunning] = useState(false);
  const [rows, setRows] = useState<DetectorSiteResult[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [report, setReport] = useState<DetectorReport | null>(null);

  useEffect(
    () =>
      onEvent("plugins:detector-site", (r) => {
        if (!r || typeof r !== "object") return;
        const x = r as Partial<DetectorSiteResult> & { note?: string };
        if (x.note) setNote(x.note);
        else if (x.id)
          setRows((prev) => [...prev.filter((p) => p.id !== x.id), x as DetectorSiteResult]);
      }),
    []
  );

  const run = async () => {
    setRunning(true);
    setRows([]);
    setNote(null);
    setReport(null);
    try {
      const r = await api.runDetectors();
      setReport(r);
      setRows(r.sites);
    } catch (err) {
      toast.error(`Detector check failed: ${errText(err)}`);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm">Bot-detector check</CardTitle>
        <CardDescription className="text-xs">
          Opens public fingerprint test pages (Sannysoft, rebrowser, CreepJS, BrowserScan,
          Fingerprint) with your Google browser and reports what they see. It never contacts Google.
          Takes about a minute.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button size="sm" onClick={() => void run()} disabled={running}>
          {running ? <Loader2 className="motion-safe:animate-spin" /> : <Play />}
          {running ? "Checking…" : "Run bot-detector check"}
        </Button>
        {note && <p className="text-xs text-warning">{note}</p>}
        {rows.length > 0 && (
          <div className="space-y-1.5">
            {rows.map((r) => (
              <div key={r.id} className="flex items-center gap-2 text-xs">
                <Badge variant={VERDICT_VARIANT[r.verdict]}>{r.verdict}</Badge>
                <span className="font-medium">{r.name}</span>
                <span className="truncate text-muted-foreground" title={r.detail}>
                  {r.detail}
                </span>
              </div>
            ))}
          </div>
        )}
        {report && (
          <div className="space-y-1.5 border-t border-[var(--color-rule)] pt-3">
            <div className="flex items-center gap-2 text-xs font-medium">
              <ShieldCheck className="h-3.5 w-3.5" />
              Local checks · {report.engine} ({report.flavor})
              <Badge variant={report.localOk ? "success" : "destructive"} className="ml-auto">
                {report.localOk ? "all passed" : "problems found"}
              </Badge>
            </div>
            {report.local.map((c) => (
              <div key={c.id} className="flex items-center gap-2 text-xs">
                <span className={c.ok ? "text-[var(--text-success)]" : "text-destructive"}>
                  {c.ok ? "ok" : "fail"}
                </span>
                <code>{c.id}</code>
                <span className="text-muted-foreground">{c.detail}</span>
              </div>
            ))}
            <Hint>
              Screenshots and report.json are saved in the data folder under <code>detectors/</code>
              . Third-party pages change without notice, so &quot;unknown&quot; means the page
              changed, not that the check passed.
            </Hint>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Section ────────────────────────────────────────────────────────────────

export function PluginsSettings() {
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const [settings, setSettings] = useState<PluginSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    Promise.all([api.listPlugins(), api.getPluginSettings()])
      .then(([p, s]) => {
        setPlugins(p);
        setSettings(s);
        setError(null);
      })
      .catch((e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);

  const save = useCallback(async (patch: Partial<PluginSettings>) => {
    try {
      setSettings(await api.savePluginSettings(patch));
      toast.success("Saved");
    } catch (err) {
      toast.error(`Could not save: ${errText(err)}`);
    }
  }, []);

  if (error)
    return (
      <Card>
        <CardContent className="py-4 text-xs text-destructive">
          Plugins unavailable: {error}
        </CardContent>
      </Card>
    );
  if (!plugins || !settings)
    return (
      <Card>
        <CardContent className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
          Loading plugins…
        </CardContent>
      </Card>
    );

  return (
    <>
      <EnginesCard plugins={plugins} settings={settings} save={save} />
      <ExportersCard plugins={plugins} settings={settings} save={save} />
      <McpCard settings={settings} save={save} />
      <DetectorsCard />
      <PluginListCard plugins={plugins} />
    </>
  );
}
