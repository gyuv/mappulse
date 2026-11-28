/**
 * Webhook exporter: POSTs leads in batches to any URL (Zapier, Make, n8n,
 * your own API). Optional HMAC-SHA256 signature so the receiver can verify
 * the payload came from this app:
 *
 *   X-Leads-Signature: sha256=<hex(hmac(secret, raw body))>
 */
import crypto from "crypto";
import { toLead } from "../lead";
import type { ExporterPlugin } from "../types";
import { requestJson } from "./http";

export function signPayload(secret: string, body: string): string {
  return "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");
}

export const webhookExporter: ExporterPlugin = {
  meta: {
    id: "webhook",
    kind: "exporter",
    name: "Webhook",
    description:
      "POST leads as JSON batches to any URL — Zapier, Make, n8n or your own API. Optional HMAC signature.",
    licence: "built-in",
    platforms: ["darwin", "win32", "linux"],
  },
  target: "remote",
  configFields: [
    {
      key: "url",
      label: "Webhook URL",
      type: "url",
      required: true,
      placeholder: "https://hooks.zapier.com/…",
    },
    {
      key: "secret",
      label: "Signing secret",
      type: "secret",
      help: "If set, each request carries X-Leads-Signature: sha256=<HMAC of the body>.",
    },
    { key: "batchSize", label: "Leads per request", type: "number", default: 100 },
    { key: "authHeader", label: "Authorization header", type: "secret", placeholder: "Bearer …" },
  ],
  status: () => ({ available: true }),
  validate(c) {
    const url = String(c.url ?? "");
    if (!/^https?:\/\//i.test(url)) return "Webhook URL must start with http:// or https://";
    const n = Number(c.batchSize ?? 100);
    if (!Number.isFinite(n) || n < 1 || n > 1000) return "Leads per request must be 1–1000";
    return null;
  },
  async export(source, ctx) {
    const url = String(ctx.config.url);
    const secret = String(ctx.config.secret ?? "");
    const auth = String(ctx.config.authHeader ?? "");
    const size = Math.max(1, Math.min(1000, Number(ctx.config.batchSize ?? 100)));
    let sent = 0;
    let batchNo = 0;
    for await (const batch of source.batches(size)) {
      batchNo++;
      const body = JSON.stringify({
        source: "google-maps-leads-scraper",
        job: { id: source.jobId, name: source.jobName, total: source.total },
        batch: batchNo,
        leads: batch.map(toLead),
      });
      await requestJson(url, {
        method: "POST",
        rawBody: body,
        headers: {
          ...(secret ? { "X-Leads-Signature": signPayload(secret, body) } : {}),
          ...(auth ? { Authorization: auth } : {}),
        },
        signal: ctx.signal,
        fetch: ctx.fetch,
      });
      sent += batch.length;
      ctx.onProgress?.(sent, source.total);
    }
    return { exported: sent, location: new URL(url).host };
  },
};
