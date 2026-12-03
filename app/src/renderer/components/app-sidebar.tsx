import {
  ClipboardList,
  LayoutDashboard,
  Layers,
  Map as MapIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
} from "lucide-react";
import { useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import type { View } from "@/lib/navigation";
import { cn } from "@/lib/utils";

const NAV_ITEMS: { view: View; label: string; icon: typeof MapIcon }[] = [
  { view: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { view: "map", label: "New Scrape", icon: MapIcon },
  { view: "campaigns", label: "Campaigns", icon: Layers },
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
        // Below 1024 the map view needs the width, so the rail becomes icons-only.
        "flex h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground",
        collapsed ? "w-14" : "w-52 max-lg:w-14"
      )}
    >
      {/* Logo / brand */}
      <div
        className={cn(
          "mac-drag-region flex items-center gap-2.5 px-3 py-4",
          collapsed && "justify-center px-0",
          !collapsed && "max-lg:justify-center max-lg:px-0"
        )}
      >
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--color-accent)] text-[var(--color-accent-ink)] shadow-[var(--shadow-control)]">
          <svg
            viewBox="0 0 24 24"
            className="h-[18px] w-[18px]"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 21s-6-5.35-6-10a6 6 0 1 1 12 0c0 4.65-6 10-6 10Z" />
            <path d="M8.5 11h1.8l1.2-2.6 1.5 5.2 1.2-2.6h1.3" stroke="#2EE59D" />
          </svg>
        </div>
        {!collapsed && (
          <div className="flex min-w-0 flex-col leading-tight max-lg:hidden">
            <span className="truncate text-sm font-semibold tracking-[-0.01em]">MapPulse</span>
            <span className="truncate text-[11px] text-muted-foreground">Lead Discovery</span>
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-px overflow-y-auto border-t border-sidebar-border px-2 py-3">
        {NAV_ITEMS.map(({ view, label, icon: Icon }) => (
          <button
            key={view}
            onClick={() => onNavigate(view)}
            aria-current={active === view ? "page" : undefined}
            title={label}
            className={cn(
              // macOS sidebars tint the selected row's glyph and label with the
              // accent; the fill stays neutral so the tint carries the state.
              "flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-sm font-medium transition-colors duration-[var(--dur-micro)]",
              collapsed && "justify-center px-0",
              !collapsed && "max-lg:justify-center max-lg:px-0",
              active === view
                ? "bg-[var(--color-fill-3)] text-[var(--text-accent)]"
                : "text-sidebar-foreground hover:bg-[var(--color-fill-1)]"
            )}
          >
            <Icon className="h-[18px] w-[18px] shrink-0" />
            {!collapsed && <span className="truncate max-lg:hidden">{label}</span>}
          </button>
        ))}
      </nav>

      {/* Footer */}
      <div className="space-y-2 border-t border-sidebar-border px-2 pb-3 pt-2">
        <div
          className={cn(
            "flex",
            collapsed ? "justify-center" : "justify-end px-1 max-lg:justify-center max-lg:px-0"
          )}
        >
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
