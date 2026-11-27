//! Google Maps place data → [`Place`].
//!
//! Each search result (`item[14]`) uses the same array layout as the place
//! page's `APP_INITIALIZATION_STATE` data, so the search response alone gives
//! name, phone, website, address, hours, rating, categories, place id, … —
//! no per-place page load. Field paths are ported from `entry.ts`.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Place {
    pub title: String,
    pub category: String,
    pub categories: Vec<String>,
    pub address: String,
    pub phone: String,
    pub website: String,
    pub rating: f64,
    pub review_count: u64,
    pub latitude: f64,
    pub longitude: f64,
    pub place_id: String,
    pub data_id: String,
    pub cid: String,
    pub link: String,
    pub status: String,
    pub timezone: String,
    pub price_range: String,
    pub description: String,
    pub plus_code: String,
    pub open_hours: BTreeMap<String, Vec<String>>,
    // Website enrichment
    pub emails: Vec<String>,
    pub website_phones: Vec<String>,
    pub socials: Vec<String>,
    pub website_description: String,
}

impl Place {
    /// Stable dedupe key: feature id, then link, then title + coordinates.
    pub fn key(&self) -> String {
        if !self.data_id.is_empty() {
            self.data_id.clone()
        } else if !self.link.is_empty() {
            self.link.clone()
        } else {
            format!("{}|{:.5}|{:.5}", self.title, self.latitude, self.longitude)
        }
    }
}

/// Navigate nested arrays by index path.
fn dig<'a>(v: &'a Value, path: &[usize]) -> Option<&'a Value> {
    path.iter().try_fold(v, |cur, &i| cur.as_array()?.get(i).filter(|x| !x.is_null()))
}
fn dig_str(v: &Value, path: &[usize]) -> String {
    dig(v, path).and_then(Value::as_str).unwrap_or_default().to_string()
}
fn dig_num(v: &Value, path: &[usize]) -> f64 {
    dig(v, path).and_then(Value::as_f64).unwrap_or_default()
}
fn dig_arr<'a>(v: &'a Value, path: &[usize]) -> &'a [Value] {
    dig(v, path).and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default()
}

/// CID (decimal) = second half of the feature id "0x…:0x…" in base 10.
pub fn cid_from_data_id(data_id: &str) -> String {
    let Some((_, hex)) = data_id.split_once(':') else { return String::new() };
    let Some(hex) = hex.strip_prefix("0x") else { return String::new() };
    u64::from_str_radix(hex, 16).map(|n| n.to_string()).unwrap_or_default()
}

/// "/url?q=https://site/&…" (Google redirect) → "https://site/".
fn actual_url(raw: &str) -> String {
    if let Some(rest) = raw.strip_prefix("/url?q=") {
        if let Ok(u) = url::Url::parse(&format!("https://www.google.com/url?q={rest}")) {
            if let Some((_, q)) = u.query_pairs().find(|(k, _)| k == "q") {
                return q.into_owned();
            }
        }
    }
    raw.to_string()
}

fn hours(d: &Value) -> BTreeMap<String, Vec<String>> {
    let mut items = dig_arr(d, &[203, 0]);
    if items.is_empty() {
        items = dig_arr(d, &[34, 1]);
    }
    let mut out = BTreeMap::new();
    for item in items {
        let day = dig_str(item, &[0]);
        if day.is_empty() {
            continue;
        }
        let slots = dig_arr(item, &[3]);
        let times: Vec<String> = if !slots.is_empty() {
            slots.iter().map(|s| dig_str(s, &[0])).filter(|s| !s.is_empty()).collect()
        } else {
            dig_arr(item, &[1]).iter().filter_map(|t| t.as_str().map(str::to_string)).collect()
        };
        if !times.is_empty() {
            out.insert(day, times);
        }
    }
    out
}

/// Parse one place array (search `item[14]` or place-page `jd[6]`).
pub fn place_from_array(d: &Value) -> Place {
    let title = dig_str(d, &[11]);
    let categories: Vec<String> =
        dig_arr(d, &[13]).iter().filter_map(|c| c.as_str().map(str::to_string)).collect();
    let raw_addr = dig_str(d, &[18]);
    let address = if !raw_addr.is_empty() {
        raw_addr
            .strip_prefix(&format!("{title},"))
            .map(str::trim)
            .unwrap_or(raw_addr.trim())
            .to_string()
    } else {
        dig_arr(d, &[2]).iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", ")
    };
    let data_id = dig_str(d, &[10]);
    let cid = cid_from_data_id(&data_id);
    let link = match dig_str(d, &[27]) {
        l if !l.is_empty() => l,
        _ if !cid.is_empty() => format!("https://www.google.com/maps/place/?cid={cid}"),
        _ => String::new(),
    };
    let status = match dig_str(d, &[34, 4, 4]) {
        s if !s.is_empty() => s,
        _ => dig_str(d, &[88, 0]),
    };
    Place {
        category: categories.first().cloned().unwrap_or_default(),
        categories,
        address,
        phone: dig_str(d, &[178, 0, 0]).replace(' ', ""),
        website: actual_url(&dig_str(d, &[7, 0])),
        rating: dig_num(d, &[4, 7]),
        review_count: dig_num(d, &[4, 8]).max(0.0) as u64,
        latitude: dig_num(d, &[9, 2]),
        longitude: dig_num(d, &[9, 3]),
        place_id: dig_str(d, &[78]),
        cid,
        link,
        status,
        timezone: dig_str(d, &[30]),
        price_range: dig_str(d, &[4, 2]),
        description: dig_str(d, &[32, 1, 1]),
        plus_code: dig_str(d, &[183, 2, 2, 0]),
        open_hours: hours(d),
        data_id,
        title,
        ..Default::default()
    }
}

#[derive(Debug, PartialEq)]
pub enum ParseError {
    /// Structurally valid response with no businesses.
    Empty,
    Invalid(String),
}

/// Parse the JSON payload of a search response (after the `)]}'` line).
pub fn parse_search_json(json: &str) -> Result<Vec<Place>, ParseError> {
    let data: Value = serde_json::from_str(json).map_err(|e| ParseError::Invalid(e.to_string()))?;
    let container = data.get(0).ok_or_else(|| ParseError::Invalid("empty JSON".into()))?;
    if !container.is_array() {
        return Err(ParseError::Invalid("invalid business list".into()));
    }
    let items = dig_arr(container, &[1]);
    if items.len() < 2 {
        return Err(ParseError::Empty);
    }
    Ok(items[1..]
        .iter()
        .filter_map(|item| dig(item, &[14]).filter(|b| b.as_array().is_some_and(|a| !a.is_empty())))
        .map(place_from_array)
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Same trimmed real response the TypeScript tests use.
    const FIXTURE: &str =
        include_str!("../../../app/src/main/scraper/__fixtures__/search-dentist-dubai.txt");

    #[test]
    fn parses_real_search_response_with_full_details() {
        let json = &FIXTURE[FIXTURE.find('\n').unwrap() + 1..];
        let places = parse_search_json(json).unwrap();
        assert_eq!(places.len(), 2);
        let p = &places[0];
        assert!(!p.title.is_empty());
        assert!(p.phone.starts_with('+') && p.phone.len() > 7, "phone {}", p.phone);
        assert!(p.website.starts_with("http"));
        assert!(p.address.len() > 10);
        assert!(p.rating > 0.0 && p.review_count > 0);
        assert!((p.latitude - 25.2).abs() < 0.5);
        assert!(p.place_id.starts_with("ChIJ"));
        assert_eq!(p.cid, cid_from_data_id(&p.data_id));
        assert!(p.link.contains(&p.cid));
        assert!(!p.open_hours.is_empty());
        assert!(!p.categories.is_empty());
    }

    #[test]
    fn empty_list_is_empty_not_error() {
        assert_eq!(parse_search_json(r#"[[null,[null]]]"#), Err(ParseError::Empty));
        assert!(matches!(parse_search_json("{bad"), Err(ParseError::Invalid(_))));
    }

    #[test]
    fn cid_conversion() {
        assert_eq!(cid_from_data_id("0x3e5f4289ad209c1d:0x819e6c4a6f562008"), "9340021744164282376");
        assert_eq!(cid_from_data_id("nope"), "");
    }

    #[test]
    fn google_redirect_urls_are_unwrapped() {
        assert_eq!(actual_url("/url?q=https://acme.ae/&opi=1"), "https://acme.ae/");
        assert_eq!(actual_url("https://acme.ae/"), "https://acme.ae/");
    }
}
