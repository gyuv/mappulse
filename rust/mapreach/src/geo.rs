//! Tile planning: split a search circle into search tiles, centre-outwards.
//!
//! Port of `app/src/main/scraper/grid.ts` (same constants, same behaviour):
//! circle clipping, density-adaptive base zoom, quadtree splits, and the
//! "in-tile" density signal used to decide whether a capped tile is dense.

pub const KM_PER_DEGREE_LAT: f64 = 111.32;
const METERS_PER_PIXEL_ZOOM0: f64 = 156_543.033_92;
/// Width of the search viewport in pixels (must match the search URL).
pub const VIEWPORT_W: f64 = 600.0;
pub const MAX_BASE_CELLS: usize = 2000;
/// Centre tiles checked before deciding the area is too dense for the zoom.
pub const DENSITY_PROBE_TILES: usize = 4;
const MAX_ZOOM_BUMPS: u32 = 2;
const MAX_BASE_ZOOM: u32 = 18;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Point {
    pub lat: f64,
    pub lon: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BBox {
    pub min_lat: f64,
    pub min_lon: f64,
    pub max_lat: f64,
    pub max_lon: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TilePlan {
    pub grid_zoom: u32,
    /// Actual tile size after capping (may exceed the zoom's natural size).
    pub cell_size_km: f64,
    /// Circle-clipped, centre-out ordered tile centres.
    pub cells: Vec<Point>,
}

fn cos_lat(lat: f64) -> f64 {
    let c = lat.to_radians().cos();
    if c.abs() < 1e-6 {
        1e-6_f64.copysign(c)
    } else {
        c
    }
}

pub fn bounding_box(center: Point, radius_m: f64) -> BBox {
    let lat_delta = radius_m / 1000.0 / KM_PER_DEGREE_LAT;
    let lon_delta = radius_m / 1000.0 / (KM_PER_DEGREE_LAT * cos_lat(center.lat));
    BBox {
        min_lat: center.lat - lat_delta,
        max_lat: center.lat + lat_delta,
        min_lon: center.lon - lon_delta,
        max_lon: center.lon + lon_delta,
    }
}

/// Tile size ≈ 60% of the viewport width at this zoom (≈40% overlap).
pub fn cell_size_km_for_zoom(lat: f64, zoom: u32) -> f64 {
    let m_per_px = METERS_PER_PIXEL_ZOOM0 * lat.to_radians().cos() / 2f64.powi(zoom as i32);
    (VIEWPORT_W * m_per_px / 1000.0 * 0.6).max(0.2)
}

pub fn generate_cells(bbox: BBox, size_km: f64) -> Vec<Point> {
    let size = if size_km > 0.0 { size_km } else { 1.0 };
    let lat_step = size / KM_PER_DEGREE_LAT;
    let mid = (bbox.min_lat + bbox.max_lat) / 2.0;
    let lon_step = size / (KM_PER_DEGREE_LAT * cos_lat(mid));
    let mut cells = Vec::new();
    let mut lat = bbox.min_lat + lat_step / 2.0;
    while lat < bbox.max_lat {
        let mut lon = bbox.min_lon + lon_step / 2.0;
        while lon < bbox.max_lon {
            cells.push(Point { lat, lon });
            lon += lon_step;
        }
        lat += lat_step;
    }
    cells
}

/// Equirectangular distance in km (accurate enough at city scale).
pub fn distance_km(a: Point, b: Point) -> f64 {
    let mean = ((a.lat + b.lat) / 2.0).to_radians();
    let dx = (b.lon - a.lon) * KM_PER_DEGREE_LAT * mean.cos();
    let dy = (b.lat - a.lat) * KM_PER_DEGREE_LAT;
    (dx * dx + dy * dy).sqrt()
}

/// Keep tiles whose square can touch the circle; order centre-outwards.
pub fn clip_and_order(cells: Vec<Point>, center: Point, radius_m: f64, size_km: f64) -> Vec<Point> {
    let limit = radius_m / 1000.0 + size_km * std::f64::consts::SQRT_2 / 2.0;
    let mut v: Vec<(f64, Point)> = cells
        .into_iter()
        .map(|c| (distance_km(center, c), c))
        .filter(|(d, _)| *d <= limit)
        .collect();
    v.sort_by(|a, b| a.0.total_cmp(&b.0));
    v.into_iter().map(|(_, c)| c).collect()
}

/// The single source of truth for "which tiles will be searched".
pub fn plan_base_tiles(center: Point, radius_m: f64, user_zoom: u32) -> TilePlan {
    let grid_zoom = (user_zoom + 1).max(16);
    let bbox = bounding_box(center, radius_m);
    let mut size = cell_size_km_for_zoom(center.lat, grid_zoom);
    let mut cells = generate_cells(bbox, size);
    let mut i = 0;
    while cells.len() > MAX_BASE_CELLS && i < 12 {
        size *= 1.35;
        cells = generate_cells(bbox, size);
        i += 1;
    }
    TilePlan { grid_zoom, cell_size_km: size, cells: clip_and_order(cells, center, radius_m, size) }
}

/// If every probe tile was dense, return a plan one zoom finer (bounded).
pub fn density_replan(
    current: &TilePlan,
    center: Point,
    radius_m: f64,
    user_zoom: u32,
    bumps_so_far: u32,
    saturated_probe_tiles: usize,
) -> Option<TilePlan> {
    if saturated_probe_tiles < DENSITY_PROBE_TILES
        || bumps_so_far >= MAX_ZOOM_BUMPS
        || current.grid_zoom >= MAX_BASE_ZOOM
    {
        return None;
    }
    let finer = plan_base_tiles(center, radius_m, user_zoom + bumps_so_far + 1);
    (finer.cell_size_km < current.cell_size_km * 0.75).then_some(finer)
}

/// Four quadrant children one zoom level finer.
pub fn subdivide(center: Point, zoom: u32, size_km: f64) -> [(Point, u32, f64); 4] {
    let lat_span = size_km / KM_PER_DEGREE_LAT;
    let lon_span = size_km / (KM_PER_DEGREE_LAT * cos_lat(center.lat));
    let mk = |dl: f64, dn: f64| {
        (
            Point { lat: center.lat + dl * lat_span / 4.0, lon: center.lon + dn * lon_span / 4.0 },
            zoom + 1,
            size_km / 2.0,
        )
    };
    [mk(-1.0, -1.0), mk(-1.0, 1.0), mk(1.0, -1.0), mk(1.0, 1.0)]
}

/// Points inside the tile's square footprint.
pub fn count_in_tile(points: impl IntoIterator<Item = Point>, center: Point, size_km: f64) -> usize {
    let half_lat = size_km / KM_PER_DEGREE_LAT / 2.0;
    let half_lon = size_km / (KM_PER_DEGREE_LAT * cos_lat(center.lat)) / 2.0;
    points
        .into_iter()
        .filter(|p| (p.lat - center.lat).abs() <= half_lat && (p.lon - center.lon).abs() <= half_lon)
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;
    const DXB: Point = Point { lat: 25.2, lon: 55.27 };

    #[test]
    fn clips_corners_and_orders_centre_out() {
        let size = cell_size_km_for_zoom(DXB.lat, 16);
        let all = generate_cells(bounding_box(DXB, 3000.0), size);
        let kept = clip_and_order(all.clone(), DXB, 3000.0, size);
        assert!(kept.len() < all.len() && kept.len() as f64 > all.len() as f64 * 0.7);
        let d: Vec<f64> = kept.iter().map(|c| distance_km(DXB, *c)).collect();
        assert!(d.windows(2).all(|w| w[1] >= w[0]));
    }

    #[test]
    fn caps_tiles_and_reports_enlarged_size() {
        let p = plan_base_tiles(DXB, 40_000.0, 15);
        assert_eq!(p.grid_zoom, 16);
        assert!(p.cells.len() <= MAX_BASE_CELLS);
        assert!(p.cell_size_km > cell_size_km_for_zoom(DXB.lat, 16));
    }

    #[test]
    fn density_replan_rules() {
        let p = plan_base_tiles(DXB, 2000.0, 15);
        assert_eq!(density_replan(&p, DXB, 2000.0, 15, 0, 4).unwrap().grid_zoom, 17);
        assert!(density_replan(&p, DXB, 2000.0, 15, 0, 3).is_none());
        assert!(density_replan(&p, DXB, 2000.0, 15, 2, 4).is_none());
        let capped = plan_base_tiles(DXB, 50_000.0, 15);
        assert!(density_replan(&capped, DXB, 50_000.0, 15, 0, 4).is_none());
    }

    #[test]
    fn subdivide_and_in_tile() {
        let kids = subdivide(DXB, 16, 0.8);
        assert!(kids.iter().all(|(_, z, s)| *z == 17 && (*s - 0.4).abs() < 1e-9));
        let inside = Point { lat: DXB.lat + 0.001, lon: DXB.lon };
        let outside = Point { lat: DXB.lat + 0.01, lon: DXB.lon };
        assert_eq!(count_in_tile([inside, outside], DXB, 0.8), 1);
    }

    #[test]
    fn matches_typescript_planner() {
        // Same inputs as the app's grid tests: 25.2,55.27 r=1500 zoom 17 → z18.
        let p = plan_base_tiles(DXB, 1500.0, 17);
        assert_eq!(p.grid_zoom, 18);
        assert!((p.cell_size_km - cell_size_km_for_zoom(DXB.lat, 18)).abs() < 1e-12);
    }
}
