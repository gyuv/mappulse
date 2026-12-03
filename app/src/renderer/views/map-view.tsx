import { useQueryClient } from "@tanstack/react-query";
import L from "leaflet";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import "leaflet/dist/leaflet.css";
import { Grid } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Circle,
  GeoJSON,
  MapContainer,
  Marker,
  TileLayer,
  useMap,
  useMapEvents,
} from "react-leaflet";
import { toast } from "sonner";
import { GridOverlay, computeGridCellCount } from "@/components/grid-overlay";
import { LiveLeadsLayer, LiveScanPanel, LiveTilesLayer } from "@/components/live-scan";
import { ResultsDialog } from "@/components/results-dialog";
import { LocationSearch } from "@/components/location-search";
import {
  DEFAULT_FORM,
  ScrapeConfigPanel,
  type CoverageMode,
  type ScrapeFormState,
} from "@/components/scrape-config-panel";
import { useExportJob, useJobs, useStartScrape } from "@/hooks/use-jobs";
import { trackJob, useLiveScan } from "@/lib/live-scan";
import { api, type CampaignPlanInfo, type GeoJsonOutline } from "@/lib/wails";
import { findCountryByCode } from "@/lib/countries";
import { formFromJob } from "@/lib/job-form";
import { useMapPalette } from "@/lib/map-palette";
import type { View } from "@/lib/navigation";
import { cn } from "@/lib/utils";

// Fix Leaflet default marker icons under a bundler.
delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
});

/** Captures the Leaflet map instance for imperative control. */
function MapInstance({ mapRef }: { mapRef: React.MutableRefObject<L.Map | null> }) {
  const map = useMap();
  mapRef.current = map;
  return null;
}

/** Forwards map clicks to the parent. */
function ClickHandler({ onClick }: { onClick: (lat: number, lon: number) => void }) {
  useMapEvents({
    click(e) {
      onClick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

interface MapViewProps {
  onNavigate: (view: View) => void;
  onOpenCampaign?: (campaignId: string) => void;
}

export function MapView({ onNavigate, onOpenCampaign }: MapViewProps) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<ScrapeFormState>(DEFAULT_FORM);
  const [country, setCountry] = useState<string>("AE");
  const [stateName, setStateName] = useState<string>("");
  const [coverageMode, setCoverageMode] = useState<CoverageMode>("radius");
  const [cities, setCities] = useState<string[]>([]);
  const [citiesLoading, setCitiesLoading] = useState(false);
  const [selectedCity, setSelectedCity] = useState<string>("");
  const [boundaryArea, setBoundaryArea] = useState<GeoJsonOutline | null>(null);
  const [areaPlan, setAreaPlan] = useState<CampaignPlanInfo | null>(null);
  const [areaLoading, setAreaLoading] = useState(false);
  const [areaError, setAreaError] = useState<string | null>(null);
  const [startingArea, setStartingArea] = useState(false);
  const [showGrid, setShowGrid] = useState(true);

  // Start new scans with the default request method from Settings → Plugins,
  // unless the user already picked one in this form.
  useEffect(() => {
    let cancelled = false;
    api
      .getPluginSettings()
      .then((s) => {
        if (cancelled) return;
        setForm((f) =>
          f.searchTransport === DEFAULT_FORM.searchTransport
            ? { ...f, searchTransport: s.searchTransport }
            : f
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const mapRef = useRef<L.Map | null>(null);

  const startScrape = useStartScrape();
  const live = useLiveScan();

  // Opening or resuming a job loads the settings it was started with into the
  // form (keywords, name, centre, radius, strategy…), once per job. A scan
  // started from this form already matches it, so it carries no settings here.
  const formFilledFor = useRef<string | null>(null);
  useEffect(() => {
    if (!live.jobId || !live.config || formFilledFor.current === live.jobId) return;
    formFilledFor.current = live.jobId;
    setCountry("custom");
    setForm((f) => ({ ...f, ...formFromJob({ name: live.jobName, data: live.config }) }));
  }, [live.jobId, live.jobName, live.config]);
  const palette = useMapPalette();
  const liveActive = live.jobId !== null;
  const exportJob = useExportJob();
  const [resultsFor, setResultsFor] = useState<{ id: string; name: string } | null>(null);

  // The live board docks beside the map and changes its width: tell Leaflet.
  useEffect(() => {
    const id = requestAnimationFrame(() => mapRef.current?.invalidateSize());
    return () => cancelAnimationFrame(id);
  }, [liveActive]);

  // Bring the job's area into view once per job (new, resumed or opened from
  // Jobs). The panels are docked beside the map, so only a small margin.
  const fittedFor = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !live.jobId || live.tiles.size === 0 || fittedFor.current === live.jobId) return;
    let minLat = 90,
      maxLat = -90,
      minLon = 180,
      maxLon = -180;
    for (const t of live.tiles.values()) {
      minLat = Math.min(minLat, t.lat);
      maxLat = Math.max(maxLat, t.lat);
      minLon = Math.min(minLon, t.lon);
      maxLon = Math.max(maxLon, t.lon);
    }
    map.fitBounds(
      [
        [minLat, minLon],
        [maxLat, maxLon],
      ],
      { padding: [48, 48], maxZoom: 16 }
    );
    fittedFor.current = live.jobId;
  }, [live.jobId, live.tiles]);
  // Keep the jobs cache warm so the Jobs view is instant after navigating.
  useJobs(true);

  const lat = parseFloat(form.lat) || 25.2048;
  const lon = parseFloat(form.lon) || 55.2708;

  const gridCellCount = useMemo(
    () => computeGridCellCount(lat, lon, form.radius, form.zoom),
    [lat, lon, form.radius, form.zoom]
  );

  const patch = useCallback((p: Partial<ScrapeFormState>) => {
    if ("lat" in p || "lon" in p) {
      setCountry("custom");
      setStateName("");
      setSelectedCity("");
      setCities([]);
      setCoverageMode("radius");
      setBoundaryArea(null);
      setAreaPlan(null);
      setAreaError(null);
    }
    setForm((f) => ({ ...f, ...p }));
  }, []);

  const isAreaMode = coverageMode === "state" || coverageMode === "city";
  const areaTargetTiles = coverageMode === "state" ? 1500 : 400;

  // Fetch city list when a state is selected.
  useEffect(() => {
    const countryObj = country !== "custom" ? findCountryByCode(country) : undefined;
    if (!countryObj || !stateName) {
      setCities([]);
      setCitiesLoading(false);
      return;
    }
    let cancelled = false;
    setCitiesLoading(true);
    api
      .listCities(countryObj.name, stateName)
      .then((list) => {
        if (!cancelled) setCities(list);
      })
      .catch(() => {
        if (!cancelled) setCities([]);
      })
      .finally(() => {
        if (!cancelled) setCitiesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [country, stateName]);

  // Fetch state or city boundary outline when in full-area coverage mode.
  useEffect(() => {
    if (!isAreaMode) {
      setBoundaryArea(null);
      setAreaPlan(null);
      setAreaError(null);
      setAreaLoading(false);
      return;
    }
    const countryObj = country !== "custom" ? findCountryByCode(country) : undefined;
    const countryPart = countryObj?.name ?? "";
    const query =
      coverageMode === "state"
        ? stateName
          ? [stateName, countryPart].filter(Boolean).join(", ")
          : ""
        : selectedCity
          ? [selectedCity, stateName, countryPart].filter(Boolean).join(", ")
          : "";
    if (!query) {
      setBoundaryArea(null);
      setAreaPlan(null);
      setAreaError(null);
      setAreaLoading(false);
      return;
    }

    let cancelled = false;
    setAreaLoading(true);
    setAreaError(null);
    api
      .searchBoundary(query, {
        countryCode: countryObj?.code,
        allowBboxFallback: true,
      })
      .then((candidates) => {
        if (cancelled) return;
        const hit = candidates[0];
        if (!hit) {
          setBoundaryArea(null);
          setAreaPlan(null);
          setAreaError(`Could not find a map boundary for "${query}".`);
          return;
        }
        setBoundaryArea(hit.geojson);
        const midLat = (hit.bounds.minLat + hit.bounds.maxLat) / 2;
        const midLon = (hit.bounds.minLon + hit.bounds.maxLon) / 2;
        setForm((f) => ({ ...f, lat: midLat.toFixed(4), lon: midLon.toFixed(4) }));
        mapRef.current?.fitBounds(
          [
            [hit.bounds.minLat, hit.bounds.minLon],
            [hit.bounds.maxLat, hit.bounds.maxLon],
          ],
          { padding: [24, 24], animate: false }
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setBoundaryArea(null);
        setAreaPlan(null);
        setAreaError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setAreaLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAreaMode, coverageMode, country, stateName, selectedCity]);

  // Re-plan chunks whenever the resolved boundary or strategy changes.
  useEffect(() => {
    if (!isAreaMode || !boundaryArea) {
      setAreaPlan(null);
      return;
    }
    let cancelled = false;
    setAreaLoading(true);
    setAreaError(null);
    api
      .planCampaign(boundaryArea, { strategy: form.strategy, targetTiles: areaTargetTiles })
      .then((p) => {
        if (!cancelled) setAreaPlan(p);
      })
      .catch((err) => {
        if (!cancelled) {
          setAreaPlan(null);
          setAreaError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setAreaLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAreaMode, boundaryArea, form.strategy, areaTargetTiles]);

  const handleSelectCountry = useCallback((code: string) => {
    const selected = findCountryByCode(code);
    if (!selected) return;
    setCountry(selected.code);
    setStateName("");
    setSelectedCity("");
    setCities([]);
    setCoverageMode("radius");
    setBoundaryArea(null);
    setAreaPlan(null);
    setAreaError(null);
    setForm((f) => ({
      ...f,
      lat: selected.lat.toFixed(4),
      lon: selected.lon.toFixed(4),
    }));
    mapRef.current?.setView([selected.lat, selected.lon], selected.mapZoom);
  }, []);

  const handleSelectState = useCallback(
    (state: string) => {
      setStateName(state);
      setSelectedCity("");
      setBoundaryArea(null);
      setAreaPlan(null);
      setAreaError(null);
      if (!state) {
        setCoverageMode("radius");
        return;
      }
      if (coverageMode === "radius") {
        setCoverageMode("state");
      }
    },
    [coverageMode]
  );

  const handleChangeCoverageMode = useCallback((mode: CoverageMode) => {
    if (mode !== "radius" && mode !== "state" && mode !== "city") return;
    setCoverageMode(mode);
    setBoundaryArea(null);
    setAreaPlan(null);
    setAreaError(null);
  }, []);

  const handleSelectCity = useCallback((city: string) => {
    setSelectedCity(city);
    setCoverageMode("city");
    setBoundaryArea(null);
    setAreaPlan(null);
    setAreaError(null);
  }, []);

  const setCenter = useCallback(
    (newLat: number, newLon: number, pan = true) => {
      patch({ lat: newLat.toFixed(6), lon: newLon.toFixed(6) });
      if (pan && mapRef.current) mapRef.current.panTo([newLat, newLon]);
    },
    [patch]
  );

  const handleMarkerDrag = useCallback(
    (e: L.DragEndEvent) => {
      const pos = (e.target as L.Marker).getLatLng();
      setCenter(pos.lat, pos.lng, false);
    },
    [setCenter]
  );

  const handleLocationSelect = useCallback(
    (
      newLat: number,
      newLon: number,
      bounds: { south: number; north: number; west: number; east: number } | null
    ) => {
      patch({ lat: newLat.toFixed(6), lon: newLon.toFixed(6) });
      const map = mapRef.current;
      if (!map) return;
      if (bounds) {
        map.fitBounds(
          [
            [bounds.south, bounds.west],
            [bounds.north, bounds.east],
          ],
          { maxZoom: 15, padding: [10, 10] }
        );
      } else {
        map.setView([newLat, newLon], 12);
      }
    },
    [patch]
  );

  const handleStart = useCallback(async () => {
    if (!form.keywords.trim()) {
      toast.error("Enter at least one keyword.");
      return;
    }
    if (isAreaMode) {
      if (!areaPlan || areaPlan.tooMany || areaPlan.chunks.length === 0) {
        toast.error("Choose a valid state or city boundary first.");
        return;
      }
      const countryName = country !== "custom" ? (findCountryByCode(country)?.name ?? "") : "";
      const fallbackName =
        coverageMode === "state"
          ? [stateName, countryName].filter(Boolean).join(", ")
          : [selectedCity, stateName, countryName].filter(Boolean).join(", ");
      const kwList = form.keywords
        .split("\n")
        .map((k) => k.trim())
        .filter(Boolean);
      const strategyValue = (
        ["quick", "standard", "detailed", "deep"].includes(form.strategy)
          ? form.strategy
          : "standard"
      ) as "quick" | "standard" | "detailed" | "deep";
      setStartingArea(true);
      try {
        const made = await api.createCampaignFromArea({
          name: form.name.trim() || fallbackName || "Area Scan",
          keywords: kwList,
          area: areaPlan.areaGeoJson,
          strategy: strategyValue,
          targetTiles: areaTargetTiles,
          lang: form.lang || "en",
          email: form.email,
        });
        toast.success(`Started ${made.jobs.length}-zone scan covering every corner`);
        void queryClient.invalidateQueries({ queryKey: ["campaigns"] });
        void queryClient.invalidateQueries({ queryKey: ["jobs"] });
        if (onOpenCampaign) onOpenCampaign(made.campaignId);
        else onNavigate("campaigns");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        setStartingArea(false);
      }
      return;
    }

    startScrape.mutate(
      {
        name: form.name || "Untitled Job",
        keywords: form.keywords,
        lang: form.lang || "en",
        zoom: form.zoom || 15,
        lat: form.lat || "0",
        lon: form.lon || "0",
        depth: form.depth || 10,
        email: form.email,
        fast_mode: form.fastMode,
        radius: form.radius || 10000,
        max_time: form.maxTime || "10m",
        proxies: form.proxies || "",
        delay: form.delay || 0,
        strategy: form.strategy || "standard",
        monitor_reviews: form.monitorReviews,
        search_transport: form.searchTransport,
        place_pages: form.placePages,
        reviews_after: form.reviewsAfter || undefined,
        reviews_before: form.reviewsBefore || undefined,
      },
      {
        // Stay on the map: the live tile view is the job's progress screen.
        onSuccess: (job) => trackJob(job.id, job.name),
        onError: (err) => {
          toast.error(String(err));
        },
      }
    );
  }, [
    form,
    isAreaMode,
    areaPlan,
    country,
    coverageMode,
    stateName,
    selectedCity,
    areaTargetTiles,
    queryClient,
    onOpenCampaign,
    onNavigate,
    startScrape,
  ]);

  return (
    <div className="flex h-full w-full">
      {/* Route column: the scan's settings, docked */}
      <ScrapeConfigPanel
        form={form}
        country={country}
        stateName={stateName}
        coverageMode={coverageMode}
        cities={cities}
        citiesLoading={citiesLoading}
        selectedCity={selectedCity}
        areaPlan={areaPlan}
        areaLoading={areaLoading}
        areaError={areaError}
        onSelectCountry={handleSelectCountry}
        onSelectState={handleSelectState}
        onChangeCoverageMode={handleChangeCoverageMode}
        onSelectCity={handleSelectCity}
        onChange={patch}
        onSubmit={() => void handleStart()}
        starting={startScrape.isPending || startingArea}
        running={live.status === "running" || live.status === "pending"}
      />

      {/* The map */}
      <div className="relative min-w-0 flex-1">
        <MapContainer
          center={[lat, lon]}
          zoom={13}
          zoomControl={false}
          attributionControl={false}
          className="h-full w-full"
        >
          <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} />
          <MapInstance mapRef={mapRef} />
          {!isAreaMode && <ClickHandler onClick={(a, b) => setCenter(a, b)} />}
          {!isAreaMode && (
            <>
              <Marker
                position={[lat, lon]}
                draggable
                eventHandlers={{ dragend: handleMarkerDrag }}
              />
              <Circle
                center={[lat, lon]}
                radius={form.radius}
                pathOptions={{
                  color: palette.accent,
                  fillColor: palette.accent,
                  fillOpacity: 0.05,
                  weight: 1.5,
                  dashArray: "6 4",
                }}
              />
              <GridOverlay
                lat={lat}
                lon={lon}
                radius={form.radius}
                zoom={form.zoom}
                visible={showGrid && !liveActive}
              />
            </>
          )}
          {isAreaMode && areaPlan && !liveActive && (
            <>
              <GeoJSON
                key={JSON.stringify(areaPlan.bounds)}
                data={areaPlan.areaGeoJson}
                style={{ color: palette.ink, weight: 2, fillOpacity: 0.03, dashArray: "4 4" }}
              />
              {areaPlan.chunks.map((c, i) => (
                <Circle
                  key={`${c.lat}-${c.lon}-${i}`}
                  center={[c.lat, c.lon]}
                  radius={c.radius_m}
                  pathOptions={{
                    color: palette.accent,
                    fillColor: palette.accent,
                    fillOpacity: 0.08,
                    weight: 1,
                  }}
                />
              ))}
            </>
          )}
          {liveActive && <LiveTilesLayer />}
          {liveActive && <LiveLeadsLayer />}
        </MapContainer>

        {/* Place search and the tile preview toggle, on the map */}
        <div className="pointer-events-none absolute inset-x-4 top-4 z-[500] flex items-start justify-between gap-3 max-[960px]:flex-col">
          <div className="pointer-events-auto w-[clamp(13rem,22vw,20rem)]">
            <LocationSearch onSelect={handleLocationSelect} />
          </div>
          {!liveActive && !isAreaMode && (
            <button
              type="button"
              onClick={() => setShowGrid((v) => !v)}
              aria-pressed={showGrid}
              className={cn(
                "pointer-events-auto flex h-8 cursor-pointer items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--color-rule)] bg-[var(--color-paper-3)] px-2.5 text-xs font-medium shadow-[var(--shadow-control)] transition-colors duration-[var(--dur-micro)]",
                showGrid
                  ? "text-[var(--text-accent)]"
                  : "text-foreground hover:bg-[var(--color-fill-1)]"
              )}
            >
              <Grid className="h-[15px] w-[15px]" />
              <span className="max-sm:hidden">
                {showGrid ? `${gridCellCount.toLocaleString()} tiles shown` : "Show tiles"}
              </span>
              <span className="hidden max-sm:inline">{gridCellCount.toLocaleString()}</span>
            </button>
          )}
        </div>
      </div>

      {/* The live board, docked */}
      {liveActive && (
        <LiveScanPanel
          onViewResults={(id, name) => setResultsFor({ id, name })}
          onExport={(id) => exportJob.mutate(id)}
        />
      )}

      <ResultsDialog
        jobId={resultsFor?.id ?? null}
        jobName={resultsFor?.name ?? ""}
        onClose={() => setResultsFor(null)}
      />
    </div>
  );
}
