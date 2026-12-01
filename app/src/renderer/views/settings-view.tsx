import { Check, Download, FolderOpen, Loader2, Moon, RefreshCw, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PluginsSettings } from "@/components/plugins-settings";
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
  // True when this build cannot install an update itself (unsigned macOS): offer the download page.
  const [updateManual, setUpdateManual] = useState(false);
  const [updateError, setUpdateError] = useState("");
  const [downloadPercent, setDownloadPercent] = useState(0);
  const [appInfo, setAppInfo] = useState<Record<string, string>>({});

  useEffect(() => {
    api
      .checkPlaywrightInstalled()
      .then(setPwInstalled)
      .catch(() => setPwInstalled(null));
    api
      .getAppInfo()
      .then(setAppInfo)
      .catch(() => setAppInfo({}));
    api
      .getSelectorHealth()
      .then(setSelectorHealth)
      .catch(() => setSelectorHealth(null));

    const unsub = onEvent("updater:status", (data: unknown) => {
      const s = data as {
        status: string;
        version?: string;
        message?: string;
        percent?: number;
        manual?: boolean;
      };
      switch (s.status) {
        case "checking":
          setUpdateState("checking");
          break;
        case "available":
          setUpdateState("available");
          setUpdateVersion(s.version || "");
          setUpdateManual(!!s.manual);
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
          toast.success(`Update v${s.version} downloaded. Click install to apply it`);
          break;
        case "error":
          setUpdateState("error");
          setUpdateError(s.message || "Unknown error");
          setUpdateManual(!!s.manual);
          if (s.version) setUpdateVersion(s.version);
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
                    aria-pressed={theme === t}
                    className={cn(
                      "flex items-center gap-2.5 rounded-[var(--radius-control)] border px-4 py-3 text-sm font-medium transition-colors duration-[var(--dur-micro)] cursor-pointer",
                      theme === t
                        ? "border-[var(--color-accent)] bg-[var(--tint-accent)] text-[var(--text-accent)]"
                        : "border-[var(--color-rule)] bg-[var(--color-paper-3)] text-foreground hover:bg-[var(--color-fill-1)]"
                    )}
                  >
                    {t === "light" ? (
                      <Sun className="h-[15px] w-[15px]" />
                    ) : (
                      <Moon className="h-[15px] w-[15px]" />
                    )}
                    <span>{t === "light" ? "Platform (light)" : "Night (dark)"}</span>
                    {theme === t && <Check className="ml-auto h-[15px] w-[15px]" />}
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Browser */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Browser</CardTitle>
              <CardDescription className="text-xs">
                Used for Google sessions and for websites that need JavaScript.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm">
                {appInfo.browser === "system-chrome" ? (
                  <>
                    <span className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-[var(--tint-success)] text-[var(--text-success)]">
                      <Check className="h-3.5 w-3.5" />
                    </span>
                    <span>Google Chrome found and used automatically (recommended)</span>
                  </>
                ) : pwInstalled === null ? (
                  <span className="text-muted-foreground">Checking…</span>
                ) : pwInstalled ? (
                  <span className="text-warning">
                    Using the built-in browser. Install Google Chrome for fewer blocks: Google can
                    recognise the built-in one as automated.
                  </span>
                ) : (
                  <span className="text-warning">
                    No browser found. Install Google Chrome, or the built-in one.
                  </span>
                )}
              </div>
              {appInfo.browser !== "system-chrome" && !pwInstalled && (
                <Button size="sm" onClick={() => void installPlaywright()} disabled={pwInstalling}>
                  {pwInstalling ? <Loader2 className="motion-safe:animate-spin" /> : <Download />}
                  {pwInstalling ? "Installing…" : "Install built-in"}
                </Button>
              )}
            </CardContent>
          </Card>

          {/* Avoiding blocks */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Avoiding blocks</CardTitle>
              <CardDescription className="text-xs">
                Google limits how fast one internet connection can search. Progress is always saved.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="list-disc space-y-1.5 pl-4 text-xs text-muted-foreground">
                <li>Start small: one keyword and a 1 to 3 km radius, and watch the tile map.</li>
                <li>
                  Amber tiles mean Google is pushing back (a 429 or a CAPTCHA). The job pauses
                  itself and resumes automatically after a cool-down of 20 to 60 minutes; retrying
                  sooner makes the block last longer.
                </li>
                <li>
                  Home or office internet works best; a VPN is worse; cloud servers get blocked
                  fast.
                </li>
                <li>
                  For big or daily jobs add rotating residential proxies (Advanced options), ideally
                  in the country you are scraping. Website checks go direct (not through proxies),
                  which saves proxy bandwidth.
                </li>
                <li>
                  Keep Google Chrome installed: it is much harder to tell apart from a person.
                </li>
                <li>
                  Pausing, quitting or a crash never loses work: Resume continues from the last
                  tile.
                </li>
              </ul>
            </CardContent>
          </Card>

          {/* Plugins: engines, exporters, MCP, detector check */}
          <h2 className="pt-2 text-sm font-semibold tracking-tight">Plugins</h2>
          <PluginsSettings />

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
                Version {appInfo.version ?? "…"}. Check for new versions or install a downloaded
                update.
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
                    <Loader2 className="motion-safe:animate-spin" />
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
              {updateState === "available" && updateManual && (
                <div className="space-y-2">
                  <p className="text-xs text-success">
                    Version {updateVersion} is available. This build is not code-signed, so macOS
                    cannot install it for you: download it and replace the app.
                  </p>
                  <Button size="sm" onClick={() => void api.openReleasePage(updateVersion)}>
                    <Download />
                    Download v{updateVersion}
                  </Button>
                </div>
              )}
              {updateState === "available" && !updateManual && (
                <p className="text-xs text-success">
                  Update v{updateVersion} available, downloading automatically
                </p>
              )}
              {updateState === "error" && <p className="text-xs text-destructive">{updateError}</p>}
              {updateState === "error" && updateManual && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void api.openReleasePage(updateVersion)}
                >
                  <Download />
                  Open the download page
                </Button>
              )}
            </CardContent>
          </Card>

          {/* Scraper Health */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Scraper Health</CardTitle>
              <CardDescription className="text-xs">
                How often each page selector still matches. A high miss rate means Google changed
                its markup.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {selectorHealth === null ? (
                <p className="text-xs text-muted-foreground">No telemetry available.</p>
              ) : selectorHealth.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No data yet. Run a scan and check back.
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
                        <code className="truncate bg-muted px-1.5 py-0.5 text-xs">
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
                          {pct}% missed of {s.hits + s.misses}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          <p className="pb-2 text-center text-xs text-muted-foreground">
            Google Maps Leads Scraper {appInfo.version ?? ""}
          </p>
        </div>
      </div>
    </div>
  );
}
