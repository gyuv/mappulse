import { ChevronDown, Loader2, Play, Search } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { computeGridCellCount } from "@/components/grid-overlay";
import { ProxyIndicator } from "@/components/proxy-indicator";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { LANGUAGES } from "@/lib/languages";
import { COUNTRIES, getStatesForCountry } from "@/lib/countries";
import type { CampaignPlanInfo } from "@/lib/wails";
import { cn } from "@/lib/utils";

export interface ScrapeFormState {
  name: string;
  keywords: string;
  lang: string;
  lat: string;
  lon: string;
  radius: number;
  zoom: number;
  depth: number;
  email: boolean;
  fastMode: boolean;
  maxTime: string;
  delay: number;
  proxies: string;
  strategy: string;
  monitorReviews: boolean;
  /** Visit each place page (owner, review snippets, rating breakdown) — slow. */
  placePages: boolean;
  /**
   * "api" = Playwright request (legacy), "page" = fetch inside Chromium,
   * "impit" = Chrome-TLS HTTP with no browser.
   */
  searchTransport: "api" | "page" | "impit";
  reviewsAfter: string;
  reviewsBefore: string;
}

export const DEFAULT_FORM: ScrapeFormState = {
  name: "",
  keywords: "",
  lang: "en",
  lat: "25.2048",
  lon: "55.2708",
  radius: 10000,
  zoom: 15,
  depth: 10,
  email: true,
  fastMode: false,
  maxTime: "15m",
  delay: 3,
  proxies: "",
  strategy: "standard",
  monitorReviews: false,
  placePages: false,
  searchTransport: "api",
  reviewsAfter: "",
  reviewsBefore: "",
};

/**
 * Strategy presets mirrored from the main-process strategy module (the
 * renderer bundle cannot import main-process code). Picking a preset
 * auto-fills zoom/depth/fastMode; radius is scaled server-side.
 */
const STRATEGY_OPTIONS: {
  value: string;
  label: string;
  description: string;
  zoom: number;
  depth: number;
  fastMode: boolean;
}[] = [
  {
    value: "quick",
    label: "Quick",
    description: "Fastest: fewer results, basic fields",
    zoom: 14,
    depth: 3,
    fastMode: true,
  },
  {
    value: "standard",
    label: "Standard",
    description: "Balanced coverage and speed",
    zoom: 15,
    depth: 10,
    fastMode: false,
  },
  {
    value: "detailed",
    label: "Detailed",
    description: "Thorough: denser grid, deeper scroll",
    zoom: 16,
    depth: 20,
    fastMode: false,
  },
  {
    value: "deep",
    label: "Deep",
    description: "Maximum coverage: densest grid, slowest",
    zoom: 17,
    depth: 40,
    fastMode: false,
  },
];

export type CoverageMode = "radius" | "state" | "city";

interface ScrapeConfigPanelProps {
  form: ScrapeFormState;
  country?: string;
  stateName?: string;
  coverageMode?: CoverageMode;
  cities?: string[];
  citiesLoading?: boolean;
  selectedCity?: string;
  areaPlan?: CampaignPlanInfo | null;
  areaLoading?: boolean;
  areaError?: string | null;
  onSelectCountry?: (code: string) => void;
  onSelectState?: (state: string) => void;
  onChangeCoverageMode?: (mode: CoverageMode) => void;
  onSelectCity?: (city: string) => void;
  onChange: (patch: Partial<ScrapeFormState>) => void;
  onSubmit: () => void;
  starting: boolean;
  /** A scan is in progress — block starting another one. */
  running?: boolean;
}

/** A short note under a field. `warn` is an orange wash, per the state contract. */
function Hint({ children, tone = "info" }: { children: React.ReactNode; tone?: "info" | "warn" }) {
  return (
    <p
      className={cn(
        "text-xs leading-snug",
        tone === "warn"
          ? "rounded-[6px] bg-[var(--tint-warning)] px-2 py-1.5 text-[var(--text-warning)]"
          : "text-muted-foreground"
      )}
    >
      {children}
    </p>
  );
}

/** One step of the route: a numbered sign, a title, its fields. */
function Section({
  step,
  title,
  children,
  defaultOpen = true,
}: {
  step: number;
  title: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="border-b border-[var(--color-rule)]">
      <CollapsibleTrigger className="group flex h-11 w-full cursor-pointer items-center gap-2.5 rounded-[var(--radius-control)] px-3 text-left text-sm font-semibold transition-colors duration-[var(--dur-micro)] hover:bg-[var(--color-fill-1)]">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-[var(--color-fill-3)] text-xs font-medium text-[var(--color-muted)]">
          {step}
        </span>
        <span className="flex-1">{title}</span>
        <ChevronDown
          className={cn(
            "h-4 w-4 text-[var(--color-muted)] transition-transform duration-[var(--dur-micro)]",
            open && "rotate-180"
          )}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-4 px-4 pb-5 pt-1">{children}</CollapsibleContent>
    </Collapsible>
  );
}

/** Field label: the body face, a step smaller, sentence case. */
function FieldLabel(props: React.ComponentProps<typeof Label>) {
  return <Label {...props} className={cn("text-xs font-medium", props.className)} />;
}

export function ScrapeConfigPanel({
  form,
  country = "custom",
  stateName = "",
  coverageMode = "radius",
  cities = [],
  citiesLoading = false,
  selectedCity = "",
  areaPlan = null,
  areaLoading = false,
  areaError = null,
  onSelectCountry,
  onSelectState,
  onChangeCoverageMode,
  onSelectCity,
  onChange,
  onSubmit,
  starting,
  running,
}: ScrapeConfigPanelProps) {
  const [cityFilter, setCityFilter] = useState("");
  const [customCityInput, setCustomCityInput] = useState("");

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };

  const states = useMemo(
    () => (country && country !== "custom" ? getStatesForCountry(country) : []),
    [country]
  );

  const filteredCities = useMemo(() => {
    const q = cityFilter.trim().toLowerCase();
    const list = q ? cities.filter((c) => c.toLowerCase().includes(q)) : cities;
    return list.slice(0, 250);
  }, [cities, cityFilter]);

  const radiusLabel =
    form.radius >= 1000 ? `${(form.radius / 1000).toFixed(1)} km` : `${form.radius} m`;

  const isAreaMode = coverageMode === "state" || coverageMode === "city";

  // Same planner as the engine, so the estimate matches what will run.
  const keywordCount = form.keywords.split("\n").filter((k) => k.trim()).length || 1;
  const gridCells = isAreaMode
    ? (areaPlan?.totalTiles ?? 0)
    : computeGridCellCount(
        parseFloat(form.lat) || 0,
        parseFloat(form.lon) || 0,
        form.radius,
        form.zoom || 15
      );
  const totalSearches = gridCells * keywordCount;
  // Conservative yield: 2 to 10 unique leads per tile search after dedupe and the radius filter.
  const estLow = Math.round(totalSearches * 2);
  const estHigh = Math.round(totalSearches * 10);
  const fmt = (n: number) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n.toLocaleString());
  const areaSubmitBlocked =
    isAreaMode && (areaLoading || !areaPlan || areaPlan.tooMany || areaPlan.chunkCount === 0);

  return (
    <form
      onSubmit={handleSubmit}
      className="flex h-full w-[clamp(17rem,24vw,22rem)] shrink-0 flex-col border-r border-[var(--color-rule)] bg-background"
      aria-label="New scan"
    >
      <div className="border-b border-[var(--color-rule)] px-4 pb-3 pt-4">
        <h2 className="text-lg">New scan</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Click the map to set the centre; drag the marker to fine-tune.
        </p>
      </div>

      <div className="flex-1 overflow-y-auto">
        <Section step={1} title="What to find">
          <div className="space-y-1.5">
            <FieldLabel htmlFor="job-keywords">Keywords, one per line</FieldLabel>
            <Textarea
              id="job-keywords"
              rows={4}
              placeholder={"cafes in Dubai\nrestaurants in DIFC\ngyms in Marina"}
              value={form.keywords}
              onChange={(e) => onChange({ keywords: e.target.value })}
              className="text-xs"
            />
            <Hint>
              Each keyword runs its own pass over the map; duplicates are removed. Variations (“IT
              companies”, “software companies”) find more.
            </Hint>
          </div>
          <div className="space-y-1.5">
            <FieldLabel htmlFor="job-name">Job name</FieldLabel>
            <Input
              id="job-name"
              placeholder="e.g. Dubai restaurants"
              value={form.name}
              onChange={(e) => onChange({ name: e.target.value })}
              className="h-9 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <FieldLabel>Strategy</FieldLabel>
              <Select
                value={form.strategy}
                onValueChange={(v) => {
                  const preset = STRATEGY_OPTIONS.find((s) => s.value === v);
                  if (preset) {
                    // Auto-fill the individual controls; they stay editable.
                    onChange({
                      strategy: preset.value,
                      zoom: preset.zoom,
                      depth: preset.depth,
                      fastMode: preset.fastMode,
                    });
                  } else {
                    onChange({ strategy: v });
                  }
                }}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STRATEGY_OPTIONS.map((s) => (
                    <SelectItem key={s.value} value={s.value} className="text-xs">
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <FieldLabel>Language</FieldLabel>
              <Select value={form.lang} onValueChange={(v) => onChange({ lang: v })}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LANGUAGES.map((l) => (
                    <SelectItem key={l.value} value={l.value} className="text-xs">
                      {l.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <Hint>{STRATEGY_OPTIONS.find((s) => s.value === form.strategy)?.description ?? ""}</Hint>
        </Section>

        <Section step={2} title="Where">
          {onSelectCountry && (
            <div className="space-y-1.5">
              <FieldLabel>Country</FieldLabel>
              <Select
                value={country}
                onValueChange={(v) => {
                  if (!v) return;
                  setCityFilter("");
                  setCustomCityInput("");
                  onSelectCountry(v);
                }}
              >
                <SelectTrigger className="h-9 text-xs" aria-label="Country">
                  <SelectValue placeholder="Select a country" />
                </SelectTrigger>
                <SelectContent className="max-h-64">
                  {country === "custom" && (
                    <SelectItem value="custom" className="text-xs">
                      Custom location (map / coordinates)
                    </SelectItem>
                  )}
                  {COUNTRIES.map((c) => (
                    <SelectItem key={c.code} value={c.code} className="text-xs">
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {onSelectState && states.length > 0 && (
            <div className="space-y-1.5">
              <FieldLabel>State / Province</FieldLabel>
              <Select
                value={stateName || "__none__"}
                onValueChange={(v) => {
                  if (!v) return;
                  setCityFilter("");
                  setCustomCityInput("");
                  onSelectState(v === "__none__" ? "" : v);
                }}
              >
                <SelectTrigger className="h-9 text-xs" aria-label="State">
                  <SelectValue placeholder="Select a state" />
                </SelectTrigger>
                <SelectContent className="max-h-64">
                  <SelectItem value="__none__" className="text-xs">
                    All / Pick on map
                  </SelectItem>
                  {states.map((s) => (
                    <SelectItem key={s.code + s.name} value={s.name} className="text-xs">
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {onChangeCoverageMode && (
            <div className="space-y-1.5">
              <FieldLabel>Coverage mode</FieldLabel>
              <Select
                value={coverageMode}
                onValueChange={(v) => {
                  if (v === "radius" || v === "state" || v === "city") {
                    onChangeCoverageMode(v);
                  }
                }}
              >
                <SelectTrigger className="h-9 text-xs" aria-label="Coverage mode">
                  <SelectValue>
                    {coverageMode === "state"
                      ? "Whole state (every corner)"
                      : coverageMode === "city"
                        ? stateName
                          ? "City in state (every corner)"
                          : "City / area (every corner)"
                        : "Single radius (around pin)"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="radius" className="text-xs">
                    Single radius (around pin)
                  </SelectItem>
                  <SelectItem value="state" disabled={!stateName} className="text-xs">
                    Whole state (every corner)
                  </SelectItem>
                  <SelectItem value="city" className="text-xs">
                    {stateName ? "City in state (every corner)" : "City / area (every corner)"}
                  </SelectItem>
                </SelectContent>
              </Select>
              <Hint>
                {coverageMode === "state"
                  ? "Splits the full state outline into overlapping zones so every corner is searched and deduplicated."
                  : coverageMode === "city"
                    ? "Covers the entire selected city boundary corner-to-corner instead of a single circle."
                    : "Pick a country/state to move the map, or click the map to set the pin."}
              </Hint>
            </div>
          )}

          {coverageMode === "city" && onSelectCity && (
            <div className="space-y-2">
              {stateName && (
                <div className="space-y-1.5">
                  <FieldLabel>City in {stateName}</FieldLabel>
                  {citiesLoading ? (
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> Loading cities…
                    </p>
                  ) : cities.length > 0 ? (
                    <>
                      {cities.length > 15 && (
                        <Input
                          placeholder={`Filter ${cities.length} cities…`}
                          value={cityFilter}
                          onChange={(e) => setCityFilter(e.target.value)}
                          className="h-8 text-xs"
                        />
                      )}
                      <Select
                        value={selectedCity || "__none__"}
                        onValueChange={(v) => {
                          if (v && v !== "__none__") onSelectCity(v);
                        }}
                      >
                        <SelectTrigger className="h-9 text-xs" aria-label="City">
                          <SelectValue placeholder="Choose a city">
                            {selectedCity || "Choose a city…"}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent className="max-h-64">
                          <SelectItem value="__none__" className="text-xs">
                            Choose a city…
                          </SelectItem>
                          {selectedCity && !filteredCities.includes(selectedCity) && (
                            <SelectItem key={selectedCity} value={selectedCity} className="text-xs">
                              {selectedCity}
                            </SelectItem>
                          )}
                          {filteredCities.map((c) => (
                            <SelectItem key={c} value={c} className="text-xs">
                              {c}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </>
                  ) : null}
                </div>
              )}

              <div className="space-y-1.5">
                <FieldLabel htmlFor="custom-city">
                  {cities.length > 0 ? "Or enter city / district name" : "City / district name"}
                </FieldLabel>
                <div className="flex gap-1.5">
                  <Input
                    id="custom-city"
                    placeholder={stateName ? `e.g. Madurai` : "e.g. Austin"}
                    value={customCityInput}
                    onChange={(e) => setCustomCityInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && customCityInput.trim().length >= 2) {
                        e.preventDefault();
                        onSelectCity(customCityInput.trim());
                      }
                    }}
                    className="h-9 text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-9 shrink-0"
                    disabled={customCityInput.trim().length < 2 || areaLoading}
                    onClick={() => onSelectCity(customCityInput.trim())}
                  >
                    <Search className="h-3.5 w-3.5" />
                    Load
                  </Button>
                </div>
              </div>
            </div>
          )}

          {isAreaMode && (
            <div className="space-y-1.5 rounded-[var(--radius-control)] bg-[var(--color-fill-1)] p-3 text-xs">
              {areaLoading ? (
                <p className="flex items-center gap-1.5 text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> Mapping boundary &
                  planning every corner…
                </p>
              ) : areaError ? (
                <p className="text-[var(--text-error)]">{areaError}</p>
              ) : areaPlan ? (
                <>
                  <div className="font-medium tabular-nums">
                    {areaPlan.tooMany
                      ? `${areaPlan.chunkCount.toLocaleString()} zones needed (too large)`
                      : `${areaPlan.chunkCount} zone${areaPlan.chunkCount === 1 ? "" : "s"} covering ${Math.round(areaPlan.areaKm2).toLocaleString()} km²`}
                  </div>
                  <div className="tabular-nums text-muted-foreground">
                    Each zone uses {(areaPlan.radiusM / 1000).toFixed(1)} km radius · ~
                    {areaPlan.estimatedMinutes >= 60
                      ? `${(areaPlan.estimatedMinutes / 60).toFixed(1)} hrs`
                      : `${areaPlan.estimatedMinutes} mins`}{" "}
                    estimated
                  </div>
                  {areaPlan.warnings.map((w) => (
                    <p key={w} className="text-[var(--text-warning)]">
                      {w}
                    </p>
                  ))}
                </>
              ) : (
                <p className="text-muted-foreground">
                  {coverageMode === "state"
                    ? "Select a state above to map every corner."
                    : "Choose or enter a city above to map its full boundary."}
                </p>
              )}
            </div>
          )}

          {!isAreaMode && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <FieldLabel htmlFor="lat">Latitude</FieldLabel>
                  <Input
                    id="lat"
                    type="number"
                    step="any"
                    value={form.lat}
                    onChange={(e) => onChange({ lat: e.target.value })}
                    className="h-9 text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <FieldLabel htmlFor="lon">Longitude</FieldLabel>
                  <Input
                    id="lon"
                    type="number"
                    step="any"
                    value={form.lon}
                    onChange={(e) => onChange({ lon: e.target.value })}
                    className="h-9 text-xs"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <div className="flex items-baseline justify-between">
                  <FieldLabel>Radius</FieldLabel>
                  <span className="num text-sm font-semibold">{radiusLabel}</span>
                </div>
                <Slider
                  min={500}
                  max={50000}
                  step={500}
                  value={[form.radius]}
                  onValueChange={([v]) => onChange({ radius: v })}
                  aria-label="Radius"
                />
                {form.radius >= 20000 && (
                  <Hint tone="warn">
                    For whole cities or states, switch Coverage mode above to City or Whole state
                    instead of one big radius.
                  </Hint>
                )}
              </div>
              <div className="space-y-1.5">
                <FieldLabel htmlFor="zoom">Zoom level, 0 to 21</FieldLabel>
                <Input
                  id="zoom"
                  type="number"
                  min={0}
                  max={21}
                  value={form.zoom}
                  onChange={(e) => onChange({ zoom: parseInt(e.target.value) || 0 })}
                  className="h-9 text-xs"
                />
              </div>
            </>
          )}
        </Section>

        <Section step={3} title="Options" defaultOpen={false}>
          <div className="space-y-2.5">
            <div className="flex items-start gap-2.5">
              <Checkbox
                id="email"
                checked={form.email}
                onCheckedChange={(v) => onChange({ email: v === true })}
                className="mt-0.5"
              />
              <Label htmlFor="email" className="cursor-pointer text-xs font-normal leading-snug">
                Enrich from websites (emails, phones, socials)
              </Label>
            </div>
            <div className="flex items-start gap-2.5">
              <Checkbox
                id="fastmode"
                checked={form.fastMode}
                onCheckedChange={(v) => onChange({ fastMode: v === true })}
                className="mt-0.5"
              />
              <Label htmlFor="fastmode" className="cursor-pointer text-xs font-normal leading-snug">
                Fast mode (reduced data)
              </Label>
            </div>
            <div className="flex items-start gap-2.5">
              <Checkbox
                id="place-pages"
                checked={form.placePages}
                onCheckedChange={(v) => onChange({ placePages: v === true })}
                className="mt-0.5"
              />
              <Label
                htmlFor="place-pages"
                className="cursor-pointer text-xs font-normal leading-snug"
              >
                Full place pages (owner, review snippets), slower
              </Label>
            </div>
            <div className="flex items-start gap-2.5">
              <Checkbox
                id="monitor-reviews"
                checked={form.monitorReviews}
                onCheckedChange={(v) => onChange({ monitorReviews: v === true })}
                className="mt-0.5"
              />
              <Label
                htmlFor="monitor-reviews"
                className="cursor-pointer text-xs font-normal leading-snug"
              >
                Monitor reviews across runs
              </Label>
            </div>
            {form.monitorReviews && (
              <div className="grid grid-cols-2 gap-3 pl-6">
                <div className="space-y-1.5">
                  <FieldLabel htmlFor="reviews-after">After</FieldLabel>
                  <Input
                    id="reviews-after"
                    type="date"
                    value={form.reviewsAfter}
                    onChange={(e) => onChange({ reviewsAfter: e.target.value })}
                    className="h-9 text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <FieldLabel htmlFor="reviews-before">Before</FieldLabel>
                  <Input
                    id="reviews-before"
                    type="date"
                    value={form.reviewsBefore}
                    onChange={(e) => onChange({ reviewsBefore: e.target.value })}
                    className="h-9 text-xs"
                  />
                </div>
              </div>
            )}
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <FieldLabel htmlFor="maxtime">Max time</FieldLabel>
              <Input
                id="maxtime"
                value={form.maxTime}
                onChange={(e) => onChange({ maxTime: e.target.value })}
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <FieldLabel htmlFor="delay">Delay, s</FieldLabel>
              <Input
                id="delay"
                type="number"
                min={0}
                max={120}
                value={form.delay}
                onChange={(e) => onChange({ delay: parseInt(e.target.value) || 0 })}
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <FieldLabel htmlFor="depth">Scroll depth</FieldLabel>
              <Input
                id="depth"
                type="number"
                min={1}
                value={form.depth}
                onChange={(e) => onChange({ depth: parseInt(e.target.value) || 1 })}
                className="h-9 text-xs"
              />
            </div>
          </div>
          <Hint>
            Google returns at most 100 places per search, so the area is split into tiles. Bigger
            areas need more time; a job that runs out pauses and resumes. Delay adds a random wait
            of up to that many seconds before each search (0 is off).
          </Hint>
          <div className="space-y-1.5">
            <FieldLabel>Search request method</FieldLabel>
            <Select
              value={form.searchTransport}
              onValueChange={(v) =>
                onChange({ searchTransport: v === "page" || v === "impit" ? v : "api" })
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
                  Browser fetch (real Chrome fingerprint, experimental)
                </SelectItem>
                <SelectItem value="impit" className="text-xs">
                  impit: Chrome TLS, no browser
                </SelectItem>
              </SelectContent>
            </Select>
            <Hint>
              Blocked or empty results? Try browser fetch or impit and compare. The default comes
              from Settings → Plugins; impit falls back to standard if it isn&apos;t available.
            </Hint>
          </div>
        </Section>

        <Section step={4} title="Proxies" defaultOpen={false}>
          <div className="space-y-1.5">
            <FieldLabel htmlFor="proxies">Proxy list, one per line</FieldLabel>
            <Textarea
              id="proxies"
              rows={3}
              placeholder={"socks5://127.0.0.1:9050\nhttp://user:pass@proxy:8080"}
              value={form.proxies}
              onChange={(e) => onChange({ proxies: e.target.value })}
              className="text-xs"
            />
            <ProxyIndicator proxyText={form.proxies} />
            <Hint>
              Long scans can trigger Google rate limits. Rotating residential proxies keep the grid
              running; each one is health-checked before the job starts.
            </Hint>
          </div>
        </Section>
      </div>

      {/* The plate: what this scan will cost, then the one action. */}
      <div className="border-t border-[var(--board-rule)] bg-board p-4 text-board-ink">
        {/* Wraps rather than clips: the panel narrows with the window and a
            six-figure estimate does not fit two columns at that width. */}
        <dl className="mb-3 flex flex-wrap items-start gap-x-6 gap-y-2">
          {isAreaMode && areaPlan && (
            <div className="min-w-0">
              <dt className="text-xs font-medium text-board-muted">Zones</dt>
              <dd className="num text-[1.4rem] font-semibold leading-tight tracking-[-0.02em] whitespace-nowrap text-board-ink">
                {areaPlan.chunkCount.toLocaleString()}
              </dd>
            </div>
          )}
          <div className="min-w-0">
            <dt className="text-xs font-medium text-board-muted">Tile searches</dt>
            <dd className="num text-[1.4rem] font-semibold leading-tight tracking-[-0.02em] whitespace-nowrap text-board-ink">
              {totalSearches.toLocaleString()}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs font-medium text-board-muted">Estimated leads</dt>
            <dd className="num text-[1.4rem] font-semibold leading-tight tracking-[-0.02em] whitespace-nowrap text-board-ink">
              {fmt(estLow)}–{fmt(estHigh)}
            </dd>
          </div>
        </dl>
        <Button
          type="submit"
          size="lg"
          className="w-full bg-[var(--color-accent)] text-[var(--color-accent-ink)]"
          disabled={starting || running || areaSubmitBlocked}
        >
          {running ? (
            <>
              <Loader2 className="motion-safe:animate-spin" />
              Scan running
            </>
          ) : starting ? (
            <>
              <Loader2 className="motion-safe:animate-spin" />
              Starting
            </>
          ) : (
            <>
              <Play />
              {isAreaMode ? "Start full-area scan" : "Start scan"}
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
