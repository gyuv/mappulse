/**
 * Google Sheets exporter using a service account (no OAuth browser dance, no
 * Google SDK): sign a JWT with the account's private key (RS256, node:crypto),
 * swap it for an access token, then append rows with values:append.
 *
 * Setup: create a service account in Google Cloud, enable the Sheets API,
 * download its JSON key, and share the target spreadsheet with the service
 * account's client_email as Editor.
 */
import crypto from "crypto";
import { LEAD_COLUMNS, toLead } from "../lead";
import type { ExportContext, ExporterPlugin } from "../types";
import { requestJson } from "./http";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets";

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export function parseServiceAccount(raw: string): ServiceAccount {
  let sa: Partial<ServiceAccount>;
  try {
    sa = JSON.parse(raw) as Partial<ServiceAccount>;
  } catch {
    throw new Error("Service account key is not valid JSON.");
  }
  if (!sa.client_email || !sa.private_key)
    throw new Error("Service account key must contain client_email and private_key.");
  return sa as ServiceAccount;
}

const b64url = (b: Buffer | string) =>
  Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

export function signJwt(sa: ServiceAccount, nowSec = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: SCOPE,
      aud: sa.token_uri || TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signature = crypto
    .createSign("RSA-SHA256")
    .update(`${header}.${claims}`)
    .sign(sa.private_key);
  return `${header}.${claims}.${b64url(signature)}`;
}

async function accessToken(sa: ServiceAccount, ctx: ExportContext): Promise<string> {
  const res = await requestJson<{ access_token: string }>(sa.token_uri || TOKEN_URL, {
    method: "POST",
    rawBody: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: signJwt(sa),
    }).toString(),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    signal: ctx.signal,
    fetch: ctx.fetch,
  });
  return res.access_token;
}

/** Accepts a full sheet URL or a bare spreadsheet id. */
export function spreadsheetId(input: string): string {
  const m = input.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return m ? m[1]! : input.trim();
}

export const googleSheetsExporter: ExporterPlugin = {
  meta: {
    id: "google-sheets",
    kind: "exporter",
    name: "Google Sheets",
    description:
      "Appends leads as rows to a spreadsheet you own, via a service account. A header row is written when the sheet is empty.",
    licence: "built-in",
    homepage: "https://developers.google.com/sheets/api/guides/values#append_values",
    platforms: ["darwin", "win32", "linux"],
  },
  target: "remote",
  configFields: [
    {
      key: "spreadsheet",
      label: "Spreadsheet URL or ID",
      type: "text",
      required: true,
      placeholder: "https://docs.google.com/spreadsheets/d/…",
    },
    { key: "sheet", label: "Sheet (tab) name", type: "text", default: "Leads" },
    {
      key: "serviceAccount",
      label: "Service account key (JSON)",
      type: "secret",
      required: true,
      help: "Paste the whole JSON key. Share the spreadsheet with its client_email as Editor.",
    },
  ],
  status: () => ({ available: true }),
  validate(c) {
    if (!String(c.spreadsheet ?? "").trim()) return "Spreadsheet URL or ID is required.";
    try {
      parseServiceAccount(String(c.serviceAccount ?? ""));
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
    return null;
  },
  async export(source, ctx) {
    const sa = parseServiceAccount(String(ctx.config.serviceAccount));
    const id = spreadsheetId(String(ctx.config.spreadsheet));
    const sheet = String(ctx.config.sheet || "Leads");
    const token = await accessToken(sa, ctx);
    const auth = { Authorization: `Bearer ${token}` };
    const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}`;
    const range = encodeURIComponent(`'${sheet.replace(/'/g, "''")}'!A1`);

    // Create the tab if it doesn't exist yet.
    const meta = await requestJson<{ sheets: Array<{ properties: { title: string } }> }>(
      `${base}?fields=sheets.properties.title`,
      { headers: auth, signal: ctx.signal, fetch: ctx.fetch }
    );
    if (!meta.sheets.some((s) => s.properties.title === sheet)) {
      await requestJson(`${base}:batchUpdate`, {
        method: "POST",
        body: { requests: [{ addSheet: { properties: { title: sheet } } }] },
        headers: auth,
        signal: ctx.signal,
        fetch: ctx.fetch,
      });
    }
    const current = await requestJson<{ values?: unknown[][] }>(`${base}/values/${range}`, {
      headers: auth,
      signal: ctx.signal,
      fetch: ctx.fetch,
    });
    const append = (values: Array<Array<string | number>>) =>
      requestJson(
        `${base}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        { method: "POST", body: { values }, headers: auth, signal: ctx.signal, fetch: ctx.fetch }
      );
    if (!current.values?.length) await append([LEAD_COLUMNS.map(([h]) => h)]);

    let n = 0;
    for await (const batch of source.batches(500)) {
      await append(
        batch.map((e) => {
          const l = toLead(e);
          return LEAD_COLUMNS.map(([, get]) => get(l));
        })
      );
      n += batch.length;
      ctx.onProgress?.(n, source.total);
    }
    return { exported: n, location: `https://docs.google.com/spreadsheets/d/${id}` };
  },
};
