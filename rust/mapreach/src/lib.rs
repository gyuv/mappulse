//! MapReach core: Google Maps lead scanning without a browser.
//!
//! Tile planner ([`geo`]), place parser ([`place`]), Chrome-fingerprinted
//! search client ([`search`]), SQLite checkpoint ([`store`]), website
//! enrichment ([`enrich`]), grid scanner ([`scan`]), job engine ([`engine`])
//! and plugin contracts + exporters ([`plugins`]).

pub mod geo;
pub mod place;
pub mod search;
pub mod store;
pub mod enrich;
pub mod events;
pub mod scan;
pub mod engine;
pub mod plugins;
