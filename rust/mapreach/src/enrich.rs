//! Website enrichment over HTTP: emails (mailto, text, JSON-LD, Cloudflare
//! `data-cfemail`, "[at]/[dot]" obfuscation), phones, socials, description,
//! contact pages; email domains checked for MX/A records.
//! Port of `site-extract.ts` + `http-enrich.ts`.

use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use hickory_resolver::net::{DnsError, NetError};
use hickory_resolver::proto::rr::RecordType;
use hickory_resolver::TokioResolver;
use regex::Regex;
use scraper::{Html, Selector};
use tokio::sync::Mutex;
use wreq::{redirect, Client};
use wreq_util::Emulation;

static EMAIL_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9](?:[A-Za-z0-9\-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9\-]{0,61}[A-Za-z0-9])?)+").unwrap()
});
static PHONE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:\+\d{1,3}[\s.\-]?)?(?:\(\d{1,4}\)[\s.\-]?)?\d{1,4}(?:[\s.\-]\d{1,4}){1,4}").unwrap()
});
static OBFUSCATED_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)([a-z0-9._%+\-]+)\s*(?:\[\s*at\s*\]|\(\s*at\s*\)|\{\s*at\s*\})\s*([a-z0-9\-]+(?:(?:\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\})\s*|\.)[a-z0-9\-]+)+)").unwrap()
});
static DOT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\})\s*").unwrap());

const SOCIAL_DOMAINS: &[&str] = &[
    "facebook.com", "instagram.com", "linkedin.com", "twitter.com", "x.com", "wa.me", "whatsapp.com",
    "youtube.com", "tiktok.com", "pinterest.com", "snapchat.com", "yelp.com", "tripadvisor.com",
];
const CONTACT_HINTS: &[&str] = &[
    "contact", "contacto", "kontakt", "contatto", "contato", "about", "about-us", "company", "imprint",
    "impressum", "legal", "get-in-touch", "reach-us", "info", "support", "enquire", "inquiry", "contactez",
    "contactenos",
];
const EXCLUDED_EMAIL_DOMAINS: &[&str] = &[
    "example.com", "test.com", "email.com", "domain.com", "yourdomain.com", "sentry.io", "wixpress.com",
    "googleusercontent.com", "sentry-next.wixpress.com", "webpkgcache.com", "googletagmanager.com", "googleapis.com",
];

#[derive(Debug, Clone, Default, PartialEq)]
pub struct SiteData {
    pub emails: Vec<String>,
    pub phones: Vec<String>,
    pub socials: Vec<String>,
    pub description: String,
}

#[derive(Debug, Default)]
pub struct PageExtract {
    pub data: SiteData,
    pub contact_links: Vec<String>,
    pub text_len: usize,
    pub script_count: usize,
}

/// Cloudflare email obfuscation: first byte is the XOR key.
pub fn decode_cf_email(hex: &str) -> Option<String> {
    if hex.len() < 4 || hex.len() % 2 != 0 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let bytes: Vec<u8> = (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect();
    let key = bytes[0];
    String::from_utf8(bytes[1..].iter().map(|b| b ^ key).collect()).ok()
}

pub fn deobfuscate_emails(text: &str) -> Vec<String> {
    OBFUSCATED_RE
        .captures_iter(text)
        .map(|c| format!("{}@{}", &c[1], DOT_RE.replace_all(&c[2], ".").replace(' ', "")).to_lowercase())
        .collect()
}

pub fn clean_emails(raw: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for e in raw {
        // "info@www.x.com" is a scraping artefact (www is not a mail domain).
        let e = e.trim().to_lowercase().replacen("@www.", "@", 1);
        let Some((local, domain)) = e.split_once('@') else { continue };
        if local.is_empty() || local.len() > 64 || domain.len() > 253 || !domain.contains('.') {
            continue;
        }
        if domain.rsplit('.').next().is_none_or(|tld| tld.len() < 2) {
            continue;
        }
        if EXCLUDED_EMAIL_DOMAINS.iter().any(|d| domain == *d || domain.ends_with(&format!(".{d}"))) {
            continue;
        }
        let file_like = [".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".css", ".js", ".ico", ".woff", ".ttf"];
        if file_like.iter().any(|x| e.ends_with(x)) || local.chars().next().is_some_and(|c| c.is_ascii_digit()) && local.chars().all(|c| c.is_ascii_digit() || c == '.') {
            continue;
        }
        if seen.insert(e.clone()) {
            out.push(e);
        }
    }
    out
}

pub fn clean_phones(raw: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for p in raw {
        let digits: String = p.chars().filter(char::is_ascii_digit).collect();
        if !(7..=15).contains(&digits.len()) || digits.chars().all(|c| Some(c) == digits.chars().next()) {
            continue;
        }
        if seen.insert(digits) {
            out.push(p.split_whitespace().collect::<Vec<_>>().join(" "));
        }
    }
    out
}

fn is_social(url: &str) -> bool {
    url::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_string()))
        .is_some_and(|h| SOCIAL_DOMAINS.iter().any(|d| h == *d || h.ends_with(&format!(".{d}"))))
}

fn collect_json_ld(v: &serde_json::Value, d: &mut SiteData) {
    match v {
        serde_json::Value::Array(a) => a.iter().for_each(|x| collect_json_ld(x, d)),
        serde_json::Value::Object(o) => {
            let strs = |k: &str| -> Vec<String> {
                match o.get(k) {
                    Some(serde_json::Value::String(s)) => vec![s.clone()],
                    Some(serde_json::Value::Array(a)) => a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect(),
                    _ => vec![],
                }
            };
            d.emails.extend(strs("email").into_iter().map(|e| e.trim_start_matches("mailto:").to_string()));
            d.phones.extend(strs("telephone"));
            d.socials.extend(strs("sameAs").into_iter().filter(|s| is_social(s)));
            if d.description.is_empty() {
                if let Some(s) = o.get("description").and_then(|x| x.as_str()) {
                    d.description = s.to_string();
                }
            }
            o.values().filter(|x| x.is_object() || x.is_array()).for_each(|x| collect_json_ld(x, d));
        }
        _ => {}
    }
}

fn sel(s: &str) -> Selector {
    Selector::parse(s).expect("static selector")
}

pub fn extract_from_html(html: &str, page_url: &str) -> PageExtract {
    let doc = Html::parse_document(html);
    let base = url::Url::parse(page_url).ok();
    let origin = base.as_ref().map(|u| u.origin().ascii_serialization()).unwrap_or_default();
    let mut d = SiteData::default();

    for s in doc.select(&sel(r#"script[type="application/ld+json"]"#)) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&s.text().collect::<String>()) {
            collect_json_ld(&v, &mut d);
        }
    }
    for el in doc.select(&sel("[data-cfemail]")) {
        if let Some(e) = el.value().attr("data-cfemail").and_then(decode_cf_email) {
            d.emails.push(e);
        }
    }
    for el in doc.select(&sel("a[href]")) {
        let href = el.value().attr("href").unwrap_or_default();
        if let Some(hex) = href.split("/cdn-cgi/l/email-protection#").nth(1) {
            if let Some(e) = decode_cf_email(hex) {
                d.emails.push(e);
            }
        } else if let Some(m) = href.strip_prefix("mailto:").or_else(|| href.strip_prefix("MAILTO:")) {
            let v = m.split('?').next().unwrap_or_default();
            if v.contains('@') {
                d.emails.push(urlencoding_decode(v));
            }
        } else if let Some(t) = href.strip_prefix("tel:") {
            if !t.trim().is_empty() {
                d.phones.push(urlencoding_decode(t.trim()));
            }
        }
    }

    let mut text = String::new();
    let skip = ["script", "style", "noscript", "template", "svg"];
    for node in doc.root_element().descendants() {
        if let Some(t) = node.value().as_text() {
            let hidden = node.ancestors().any(|a| a.value().as_element().is_some_and(|e| skip.contains(&e.name())));
            if !hidden {
                text.push_str(t);
                text.push(' ');
            }
        }
    }
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    d.emails.extend(EMAIL_RE.find_iter(&text).map(|m| m.as_str().to_string()));
    d.emails.extend(deobfuscate_emails(&text));
    d.phones.extend(PHONE_RE.find_iter(&text).map(|m| m.as_str().trim().to_string()));

    let mut contact_links = Vec::new();
    for el in doc.select(&sel("a[href]")) {
        let href = el.value().attr("href").unwrap_or_default();
        if href.is_empty() || href.starts_with('#') || href.contains(':') && !href.starts_with("http") {
            continue;
        }
        let Some(abs) = base.as_ref().and_then(|b| b.join(href).ok()) else { continue };
        let abs_s = abs.as_str().to_string();
        if is_social(&abs_s) {
            d.socials.push(abs_s.trim_end_matches('/').to_string());
            continue;
        }
        if origin.is_empty() || abs.origin().ascii_serialization() != origin {
            continue;
        }
        let path = abs.path().to_lowercase();
        let last = path.trim_end_matches('/').rsplit('/').next().unwrap_or_default().to_string();
        let label = el.text().collect::<String>().trim().to_lowercase();
        let hit = CONTACT_HINTS.iter().any(|h| {
            last == *h || last.starts_with(&format!("{h}-")) || last.starts_with(&format!("{h}.")) || path.contains(&format!("/{h}/"))
                || label == *h || label == format!("{h} us")
        });
        let clean = abs_s.split('#').next().unwrap_or_default().to_string();
        if hit && !contact_links.contains(&clean) {
            contact_links.push(clean);
        }
    }

    if d.description.is_empty() {
        for s in [r#"meta[name="description"]"#, r#"meta[property="og:description"]"#] {
            if let Some(c) = doc.select(&sel(s)).next().and_then(|m| m.value().attr("content")) {
                if !c.trim().is_empty() {
                    d.description = c.trim().to_string();
                    break;
                }
            }
        }
    }
    d.description = d.description.chars().take(500).collect();
    let mut socials: Vec<String> = Vec::new();
    for s in d.socials.drain(..) {
        if !socials.iter().any(|x| x.eq_ignore_ascii_case(&s)) {
            socials.push(s);
        }
    }
    PageExtract {
        data: SiteData {
            emails: clean_emails(std::mem::take(&mut d.emails)),
            phones: clean_phones(std::mem::take(&mut d.phones)),
            socials: socials.into_iter().take(8).collect(),
            description: d.description,
        },
        contact_links: contact_links.into_iter().take(6).collect(),
        text_len: text.len(),
        script_count: doc.select(&sel("script")).count(),
    }
}

fn urlencoding_decode(s: &str) -> String {
    url::form_urlencoded::parse(format!("x={s}").as_bytes()).next().map(|(_, v)| v.into_owned()).unwrap_or_else(|| s.to_string())
}

/// Client-rendered shell: nothing to read without running JavaScript.
pub fn looks_like_js_shell(x: &PageExtract) -> bool {
    x.data.emails.is_empty() && x.data.phones.is_empty() && x.text_len < 250 && x.script_count >= 3
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EnrichNote {
    Ok,
    NeedsBrowser,
    Unreachable,
    BadUrl,
}

/// Website fetcher + DNS checker, shared by all enrichment workers.
pub struct Enricher {
    client: Client,
    resolver: Option<TokioResolver>,
    dns_cache: Mutex<HashMap<String, bool>>,
}

impl Enricher {
    pub fn new() -> anyhow::Result<Arc<Self>> {
        let client = Client::builder()
            .emulation(Emulation::Chrome149)
            .redirect(redirect::Policy::limited(8))
            .timeout(Duration::from_secs(10))
            .connect_timeout(Duration::from_secs(6))
            .build()?;
        let resolver = TokioResolver::builder_tokio().ok().and_then(|mut b| {
            b.options_mut().timeout = Duration::from_millis(2500);
            b.options_mut().attempts = 2;
            b.build().ok()
        });
        Ok(Arc::new(Self { client, resolver, dns_cache: Mutex::new(HashMap::new()) }))
    }

    async fn fetch(&self, url: &str) -> Option<(u16, String, String, bool)> {
        let res = self.client.get(url).send().await.ok()?;
        let status = res.status().as_u16();
        let final_url = res.uri().to_string();
        let server = res.headers().get("server").and_then(|v| v.to_str().ok()).unwrap_or_default().to_lowercase();
        let wall = matches!(status, 403 | 429 | 503) && (server.contains("cloudflare") || res.headers().contains_key("cf-mitigated"));
        let html_like = res
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .is_none_or(|t| t.contains("html") || t.contains("text/plain"));
        if !html_like {
            return Some((status, final_url, String::new(), false));
        }
        let body = res.text().await.ok()?;
        Some((status, final_url, body.chars().take(3_000_000).collect(), wall))
    }

    /// Does this domain accept mail (MX, else A/AAAA per RFC 5321)? Fails open.
    pub async fn domain_accepts_mail(&self, domain: &str) -> bool {
        if let Some(v) = self.dns_cache.lock().await.get(domain) {
            return *v;
        }
        let Some(r) = &self.resolver else { return true };
        let missing = |e: &NetError| matches!(e, NetError::Dns(DnsError::NoRecordsFound(_)));
        let ok = match r.lookup(domain, RecordType::MX).await {
            Ok(l) if l.answers().iter().next().is_some() => true,
            Err(e) if !missing(&e) => true,
            _ => match r.lookup_ip(domain).await {
                Ok(_) => true,
                Err(e) => !missing(&e),
            },
        };
        self.dns_cache.lock().await.insert(domain.to_string(), ok);
        ok
    }

    pub async fn enrich(&self, website: &str) -> (SiteData, EnrichNote) {
        let url = normalize_url(website);
        if url.is_empty() {
            return (SiteData::default(), EnrichNote::BadUrl);
        }
        let Some((status, final_url, html, wall)) = self.fetch(&url).await else {
            return (SiteData::default(), EnrichNote::Unreachable);
        };
        if wall || status >= 500 || status == 403 {
            return (SiteData::default(), EnrichNote::NeedsBrowser);
        }
        if status >= 400 || html.is_empty() {
            return (SiteData::default(), EnrichNote::Unreachable);
        }
        let home = extract_from_html(&html, &final_url);
        if looks_like_js_shell(&home) {
            return (SiteData::default(), EnrichNote::NeedsBrowser);
        }
        let mut data = home.data;
        let subpages = futures::future::join_all(home.contact_links.iter().take(3).map(|u| self.fetch(u))).await;
        for (status, u, html, _) in subpages.into_iter().flatten() {
            if status < 400 && !html.is_empty() {
                let x = extract_from_html(&html, &u).data;
                data.emails = clean_emails(data.emails.into_iter().chain(x.emails));
                data.phones = clean_phones(data.phones.into_iter().chain(x.phones));
                for s in x.socials {
                    if !data.socials.iter().any(|y| y.eq_ignore_ascii_case(&s)) {
                        data.socials.push(s);
                    }
                }
                if data.description.is_empty() {
                    data.description = x.description;
                }
            }
        }
        let mut kept = Vec::new();
        for e in data.emails {
            let domain = e.split('@').nth(1).unwrap_or_default().to_string();
            if self.domain_accepts_mail(&domain).await {
                kept.push(e);
            }
        }
        data.emails = kept.into_iter().take(5).collect();
        data.phones.truncate(3);
        data.socials.truncate(6);
        (data, EnrichNote::Ok)
    }
}

pub fn normalize_url(raw: &str) -> String {
    let raw = raw.trim();
    if raw.is_empty() || raw.starts_with('/') {
        return String::new();
    }
    let with_scheme = if raw.starts_with("http://") || raw.starts_with("https://") { raw.to_string() } else { format!("https://{raw}") };
    url::Url::parse(&with_scheme).ok().filter(|u| u.host_str().is_some_and(|h| h.len() >= 3)).map(|u| u.to_string()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cf(email: &str) -> String {
        let key = 0x42u8;
        std::iter::once(key).chain(email.bytes().map(|b| b ^ key)).map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn cloudflare_and_obfuscation() {
        assert_eq!(decode_cf_email(&cf("sales@acme-dental.ae")).as_deref(), Some("sales@acme-dental.ae"));
        assert_eq!(decode_cf_email("zz"), None);
        assert_eq!(deobfuscate_emails("write to info [at] acme [dot] com today"), ["info@acme.com"]);
        assert_eq!(deobfuscate_emails("hello(at)shop(dot)co(dot)uk"), ["hello@shop.co.uk"]);
    }

    #[test]
    fn extracts_every_source() {
        let html = format!(
            r#"<!doctype html><html><head>
            <meta name="description" content="Family dental clinic in Dubai Marina.">
            <script type="application/ld+json">{{"@graph":[{{"@type":"Dentist","email":"mailto:front@smile.ae",
              "telephone":"+971 4 555 1234","sameAs":["https://www.instagram.com/smile.ae","https://example.org/x"]}}]}}</script>
            </head><body>
            <nav><a href="/contact-us">Contact</a><a href="https://facebook.com/smile">fb</a></nav>
            <a href="/cdn-cgi/l/email-protection#{}">[email protected]</a>
            <span data-cfemail="{}">[email protected]</span>
            <a href="mailto:Bookings@Smile.ae?subject=hi">book</a><a href="tel:+97145559999">call</a>
            <p>Email us at info [at] smile [dot] ae.</p><h3>Sara</h3>
            <script>var x = "noise@sentry.io";</script></body></html>"#,
            cf("hr@smile.ae"),
            cf("ceo@smile.ae")
        );
        let x = extract_from_html(&html, "https://smile.ae/");
        let mut emails = x.data.emails.clone();
        emails.sort();
        assert_eq!(emails, ["bookings@smile.ae", "ceo@smile.ae", "front@smile.ae", "hr@smile.ae", "info@smile.ae"]);
        let digits: Vec<String> = x.data.phones.iter().map(|p| p.chars().filter(char::is_ascii_digit).collect()).collect();
        assert!(digits.contains(&"97145551234".to_string()) && digits.contains(&"97145559999".to_string()));
        assert!(x.data.socials.iter().any(|s| s.contains("instagram")) && x.data.socials.iter().any(|s| s.contains("facebook")));
        assert!(!x.data.socials.iter().any(|s| s.contains("example.org")));
        assert_eq!(x.data.description, "Family dental clinic in Dubai Marina.");
        assert_eq!(x.contact_links, ["https://smile.ae/contact-us"]);
    }

    #[test]
    fn email_cleaning() {
        assert_eq!(clean_emails(["info@www.medcare.ae".to_string()]), ["info@medcare.ae"]);
        assert!(clean_emails(["logo@2x.png".to_string(), "a@sentry.io".to_string()]).is_empty());
    }

    #[test]
    fn js_shell_detection() {
        let shell = extract_from_html(r#"<html><body><div id="root"></div><script src=a></script><script src=b></script><script src=c></script></body></html>"#, "https://x.com/");
        assert!(looks_like_js_shell(&shell));
        let real = extract_from_html(&format!("<html><body><p>{}</p></body></html>", "Real content. ".repeat(40)), "https://x.com/");
        assert!(!looks_like_js_shell(&real));
    }
}
