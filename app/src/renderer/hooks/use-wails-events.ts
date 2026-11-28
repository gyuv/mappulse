import { useEffect } from "react";
import { toast } from "sonner";
import { startLiveScanListener } from "@/lib/live-scan";
import { onEvent, type ProxyHealthInfo } from "@/lib/wails";

/**
 * Global Wails event listeners: scrape errors and Playwright install
 * lifecycle. Proxy health is handled locally in the map config panel.
 */
export function useGlobalEvents() {
  useEffect(() => {
    startLiveScanListener();
    const unsubs = [
      onEvent("scrape:error", (msg) => {
        const text =
          typeof msg === "string"
            ? msg
            : ((msg as { message?: string } | null)?.message ?? "Scrape error");
        toast.error(text);
      }),
      onEvent("playwright:installing", () => {
        toast.info("Installing Playwright browsers…", { duration: Infinity, id: "pw-install" });
      }),
      onEvent("playwright:installed", () => {
        toast.success("Playwright browsers installed", { id: "pw-install" });
      }),
      // Exports that ran on their own when a job completed.
      onEvent("plugins:exported", (raw) => {
        const r = raw as {
          auto?: boolean;
          exporter?: string;
          exported?: number;
          location?: string;
        };
        if (r?.auto)
          toast.success(`Auto-export (${r.exporter}): ${r.exported} leads to ${r.location}`);
      }),
      onEvent("plugins:export-failed", (raw) => {
        const r = raw as { exporter?: string; message?: string };
        toast.error(`Export (${r?.exporter ?? "plugin"}) failed: ${r?.message ?? "unknown error"}`);
      }),
    ];
    return () => unsubs.forEach((fn) => fn());
  }, []);
}

/** Subscribe to proxy health-check results emitted during a run. */
export function useProxyHealth(onHealth: (info: ProxyHealthInfo) => void) {
  useEffect(() => {
    return onEvent("proxy:health", (info) => {
      if (info && typeof info === "object") {
        onHealth(info as ProxyHealthInfo);
      }
    });
  }, [onHealth]);
}
