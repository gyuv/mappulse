import { Check, Download, FolderOpen, Loader2, Moon, RefreshCw, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useTheme } from "@/hooks/use-theme";
import { api, onEvent } from "@/lib/wails";
import type { SelectorStat } from "@/lib/wails";
import { cn } from "@/lib/utils";

export function SettingsView() {
  const { theme, setTheme } = useTheme();

  const [pwInstalled, setPwInstalled] = useState<boolean | null>(null);
  const [pwInstalling, setPwInstalling] = useState(false);
  const [selectorHealth, setSelectorHealth] = useState<SelectorStat[] | null>(null);
  const [updateState, setUpdateState] = useState<
    "idle" | "checking" | "available" | "downloading" | "downloaded" | "error"
  >("idle");
  const [updateVersion, setUpdateVersion] = useState("");
  const [updateError, setUpdateError] = useState("");
  const [downloadPercent, setDownloadPercent] = useState(0);

  useEffect(() => {
    api
      .checkPlaywrightInstalled()
      .then(setPwInstalled)
      .catch(() => setPwInstalled(null));
    api
      .getSelectorHealth()
      .then(setSelectorHealth)
      .catch(() => setSelectorHealth(null));

    const unsub = onEvent("updater:status", (data: unknown) => {
      const s = data as { status: string; version?: string; message?: string; percent?: number };
      switch (s.status) {
        case "checking":
          setUpdateState("checking");
          break;
        case "available":
          setUpdateState("available");
          setUpdateVersion(s.version || "");
          break;
        case "not-available":
          setUpdateState("idle");
          toast.success("You're on the latest version");
          break;
        case "downloading":
          setUpdateState("downloading");
          setDownloadPercent(Math.round(s.percent || 0));
          break;
        case "downloaded":
          setUpdateState("downloaded");
          setUpdateVersion(s.version || "");
          toast.success(`Update v${s.version} downloaded — click Install to apply`);
          break;
        case "error":
          setUpdateState("error");
          setUpdateError(s.message || "Unknown error");
          break;
      }
    });
    return unsub;
  }, []);

  const installPlaywright = async () => {
    setPwInstalling(true);
    try {
      await api.installPlaywright();
      setPwInstalled(true);
    } catch (err) {
      toast.error(`Browser install failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPwInstalling(false);
    }
  };

  const openDataFolder = async () => {
    try {
      await api.openDataFolder();
    } catch (err) {
      toast.error(
        `Failed to open data folder: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const handleCheckUpdate = async () => {
    setUpdateState("checking");
    setUpdateError("");
    try {
      const res = await api.checkForUpdate();
      if (!res.triggered) {
        setUpdateState("idle");
        toast.info("Update checks are disabled in development mode");
      }
    } catch (err) {
      setUpdateState("error");
      setUpdateError(String(err));
    }
  };

  const handleInstallUpdate = async () => {
    try {
      await api.installUpdate();
    } catch (err) {
      toast.error(`Failed to install update: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-2xl px-6 py-6">
        <h1 className="mb-6 text-xl font-bold tracking-tight">Settings</h1>

        <div className="space-y-5">
          {/* Appearance */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Appearance</CardTitle>
              <CardDescription className="text-xs">Choose your theme</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-3">
                {(["light", "dark"] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setTheme(t)}
                    className={cn(
                      "flex items-center gap-2.5 rounded-lg border px-4 py-3 text-sm font-medium transition-colors cursor-pointer",
                      theme === t
                        ? "border-primary bg-accent text-accent-foreground"
                        : "border-border text-muted-foreground hover:bg-muted/50"
                    )}
                  >
                    {t === "light" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                    <span className="capitalize">{t}</span>
                    {theme === t && <Check className="ml-auto h-4 w-4" />}
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Playwright */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Playwright Browsers</CardTitle>
              <CardDescription className="text-xs">
                Required for scraping. Install once — takes a couple of minutes.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm">
                {pwInstalled === null ? (
                  <span className="text-muted-foreground">Checking…</span>
                ) : pwInstalled ? (
                  <>
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-success/15">
                      <Check className="h-3.5 w-3.5 text-success" />
                    </span>
                    <span>Installed</span>
                  </>
                ) : (
                  <span className="text-warning">Not installed</span>
                )}
              </div>
              <Button
                size="sm"
                onClick={() => void installPlaywright()}
                disabled={pwInstalling || pwInstalled === true}
              >
                {pwInstalling ? <Loader2 className="animate-spin" /> : <Download />}
                {pwInstalling ? "Installing…" : "Install Now"}
              </Button>
            </CardContent>
          </Card>

          {/* Data */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Data</CardTitle>
              <CardDescription className="text-xs">
                Where your scraped results are stored
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="outline" size="sm" onClick={() => void openDataFolder()}>
                <FolderOpen />
                Open Data Folder
              </Button>
            </CardContent>
          </Card>

          {/* Updates */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Software Updates</CardTitle>
              <CardDescription className="text-xs">
                v2.3.0 — check for new versions or install a downloaded update.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center gap-3">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleCheckUpdate()}
                  disabled={updateState === "checking" || updateState === "downloading"}
                >
                  {updateState === "checking" ? (
                    <Loader2 className="animate-spin" />
                  ) : (
                    <RefreshCw />
                  )}
                  {updateState === "checking" ? "Checking…" : "Check for Updates"}
                </Button>
                {updateState === "downloaded" && (
                  <Button size="sm" onClick={() => void handleInstallUpdate()}>
                    <Download />
                    Install v{updateVersion}
                  </Button>
                )}
              </div>
              {updateState === "downloading" && (
                <p className="text-xs text-muted-foreground">
                  Downloading update… {downloadPercent}%
                </p>
              )}
              {updateState === "available" && (
                <p className="text-xs text-success">
                  Update v{updateVersion} available — downloading automatically…
                </p>
              )}
              {updateState === "error" && <p className="text-xs text-destructive">{updateError}</p>}
            </CardContent>
          </Card>

          {/* Scraper Health */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Scraper Health</CardTitle>
              <CardDescription className="text-xs">
                Selector hit/miss rates — a high miss rate means Google changed its markup.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {selectorHealth === null ? (
                <p className="text-xs text-muted-foreground">No telemetry available.</p>
              ) : selectorHealth.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No data yet — run a scrape and check back.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {selectorHealth.slice(0, 8).map((s) => {
                    const pct = Math.round(s.miss_rate * 100);
                    return (
                      <div
                        key={s.selector}
                        className="flex items-center justify-between gap-3 text-xs"
                      >
                        <code className="truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                          {s.selector}
                        </code>
                        <span
                          className={cn(
                            "shrink-0 tabular-nums",
                            pct >= 50
                              ? "text-destructive"
                              : pct >= 20
                                ? "text-warning"
                                : "text-muted-foreground"
                          )}
                        >
                          {pct}% miss · {s.hits + s.misses} seen
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          <p className="pb-2 text-center text-xs text-muted-foreground">MapReach Pro · v2.3.0</p>
        </div>
      </div>
    </div>
  );
}
