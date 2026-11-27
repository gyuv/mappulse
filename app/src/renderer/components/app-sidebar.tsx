import {
  ClipboardList,
  LayoutDashboard,
  Map as MapIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import type { View } from "@/lib/navigation";
import { cn } from "@/lib/utils";

const NAV_ITEMS: { view: View; label: string; icon: typeof MapIcon }[] = [
  { view: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { view: "map", label: "New Scrape", icon: MapIcon },
  { view: "jobs", label: "Jobs", icon: ClipboardList },
  { view: "settings", label: "Settings", icon: Settings },
];

interface AppSidebarProps {
  active: View;
  onNavigate: (view: View) => void;
}

export function AppSidebar({ active, onNavigate }: AppSidebarProps) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <aside
      className={cn(
        "flex h-full shrink-0 flex-col border-r-2 border-sidebar-border bg-sidebar text-sidebar-foreground",
        collapsed ? "w-14" : "w-52"
      )}
    >
      {/* Logo / brand */}
      <div
        className={cn(
          "mac-drag-region flex items-center gap-2.5 px-3 py-4",
          collapsed && "justify-center px-0"
        )}
      >
        <div className="flex h-8 w-8 shrink-0 items-center justify-center bg-foreground text-amber">
          <Zap className="h-4.5 w-4.5" />
        </div>
        {!collapsed && (
          <div className="flex min-w-0 flex-col leading-tight">
            <span className="truncate text-sm font-extrabold">Google Maps</span>
            <span className="truncate text-xs font-medium text-muted-foreground">
              Leads Scraper
            </span>
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-1 overflow-y-auto border-t-2 border-foreground px-2 py-3">
        {NAV_ITEMS.map(({ view, label, icon: Icon }) => (
          <button
            key={view}
            onClick={() => onNavigate(view)}
            aria-current={active === view ? "page" : undefined}
            title={collapsed ? label : undefined}
            className={cn(
              "flex h-10 w-full cursor-pointer items-center gap-3 border-2 px-2.5 text-sm font-medium transition-colors duration-[var(--dur-micro)]",
              collapsed && "justify-center px-0",
              active === view
                ? "border-sidebar-accent bg-sidebar-accent text-sidebar-accent-foreground"
                : "border-transparent text-sidebar-foreground hover:border-foreground"
            )}
          >
            <Icon className="h-4.5 w-4.5 shrink-0" />
            {!collapsed && <span className="truncate">{label}</span>}
          </button>
        ))}
      </nav>

      {/* Footer */}
      <div className="space-y-2 border-t-2 border-foreground px-2 pb-3 pt-2">
        <div className={cn("flex", collapsed ? "justify-center" : "justify-end px-1")}>
          <ThemeToggle />
        </div>
        <div className={cn("flex", collapsed && "justify-center")}>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setCollapsed((c) => !c)}
            className="h-7 w-7 text-muted-foreground"
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </Button>
        </div>
      </div>
    </aside>
  );
}
