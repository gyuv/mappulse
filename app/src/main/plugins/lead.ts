/**
 * The compact lead shape used by remote exporters (webhook, HubSpot, Sheets)
 * and the MCP server. The full Entry carries reviews, images and popular-times
 * blobs that no CRM wants and that would blow an agent's context window.
 */
import type { Entry } from "../scraper/entry";

export interface Lead {
  placeId: string;
  dataId: string;
  name: string;
  category: string;
  categories: string[];
  address: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  phone: string;
  phoneType: string;
  website: string;
  domain: string;
  emails: string[];
  websitePhones: string[];
  socials: string[];
  people: Array<{ name: string; title: string }>;
  rating: number;
  reviewCount: number;
  latitude: number;
  longitude: number;
  status: string;
  priceRange: string;
  mapsUrl: string;
  description: string;
}

export function websiteDomain(url: string): string {
  if (!url) return "";
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(
      /^www\./i,
      ""
    );
  } catch {
    return "";
  }
}

export function toLead(e: Entry): Lead {
  const a = e.completeAddress ?? {
    borough: "",
    street: "",
    city: "",
    postalCode: "",
    state: "",
    country: "",
  };
  return {
    placeId: e.placeId ?? "",
    dataId: e.dataId ?? "",
    name: e.title ?? "",
    category: e.category ?? "",
    categories: e.categories ?? [],
    address: e.address ?? "",
    city: a.city ?? "",
    state: a.state ?? "",
    postalCode: a.postalCode ?? "",
    country: a.country ?? "",
    phone: e.phone ?? "",
    phoneType: e.phoneType ?? "unknown",
    website: e.webSite ?? "",
    domain: websiteDomain(e.webSite ?? ""),
    emails: e.emails ?? [],
    websitePhones: e.websitePhones ?? [],
    socials: e.socials ?? [],
    people: (e.people ?? []).map((p) => ({ name: p.name, title: p.title })),
    rating: e.reviewRating ?? 0,
    reviewCount: e.reviewCount ?? 0,
    latitude: e.latitude ?? 0,
    longitude: e.longitude ?? 0,
    status: e.status ?? "",
    priceRange: e.priceRange ?? "",
    mapsUrl: e.link ?? "",
    description: e.websiteDescription || e.description || "",
  };
}

/** Flat columns for spreadsheets (Sheets exporter). */
export const LEAD_COLUMNS: ReadonlyArray<[header: string, get: (l: Lead) => string | number]> = [
  ["Name", (l) => l.name],
  ["Category", (l) => l.category],
  ["Phone", (l) => l.phone],
  ["Emails", (l) => l.emails.join(", ")],
  ["Website", (l) => l.website],
  ["Address", (l) => l.address],
  ["City", (l) => l.city],
  ["Country", (l) => l.country],
  ["Rating", (l) => l.rating],
  ["Reviews", (l) => l.reviewCount],
  ["Socials", (l) => l.socials.join(", ")],
  ["People", (l) => l.people.map((p) => (p.title ? `${p.name} (${p.title})` : p.name)).join("; ")],
  ["Latitude", (l) => l.latitude],
  ["Longitude", (l) => l.longitude],
  ["Google Maps", (l) => l.mapsUrl],
  ["Place ID", (l) => l.placeId],
];
