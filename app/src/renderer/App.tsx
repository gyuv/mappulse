import { useEffect, useMemo, useState } from "react";
import { AppSidebar } from "@/components/app-sidebar";
import { useGlobalEvents } from "@/hooks/use-wails-events";
import type { View } from "@/lib/navigation";
import { CampaignsView } from "@/views/campaigns-view";
import { DashboardView } from "@/views/dashboard-view";
import { JobsView } from "@/views/jobs-view";
import { MapView } from "@/views/map-view";
import { SettingsView } from "@/views/settings-view";

function Shell() {
  const [view, setView] = useState<View>("dashboard");
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);
  const isMac = useMemo(() => /Mac|iP(hone|ad|od)/.test(navigator.platform), []);

  // Flag the platform so CSS can compensate for macOS traffic lights.
  useEffect(() => {
    if (isMac) document.documentElement.classList.add("platform-mac");
  }, [isMac]);

  return (
    <div className="flex h-full overflow-hidden">
      <AppSidebar active={view} onNavigate={setView} />
      <main className="min-w-0 flex-1 overflow-hidden">
        {view === "dashboard" && <DashboardView onNavigate={setView} />}
        {view === "map" && (
          <MapView
            onNavigate={setView}
            onOpenCampaign={(id) => {
              setSelectedCampaignId(id);
              setView("campaigns");
            }}
          />
        )}
        {view === "campaigns" && (
          <CampaignsView selectedId={selectedCampaignId} onSelectCampaign={setSelectedCampaignId} />
        )}
        {view === "jobs" && <JobsView onNavigate={setView} />}
        {view === "settings" && <SettingsView />}
      </main>
    </div>
  );
}

export default function App() {
  useGlobalEvents();
  return <Shell />;
}
