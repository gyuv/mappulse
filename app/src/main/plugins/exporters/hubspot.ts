/**
 * HubSpot exporter (CRM v3 / v4 associations) using a private-app token.
 *
 * Per batch of up to 100 leads:
 *   1. search existing companies by domain (one CRM search, IN filter) so a
 *      re-export updates instead of duplicating;
 *   2. batch-create new companies, batch-update existing ones;
 *   3. optionally upsert one contact per email (idProperty=email is unique in
 *      HubSpot) and associate it with its company.
 *
 * Required private-app scopes: crm.objects.companies.read/write, and
 * crm.objects.contacts.read/write when contacts are enabled.
 */
import { toLead, type Lead } from "../lead";
import type { ExportContext, ExporterPlugin } from "../types";
import { requestJson } from "./http";

const API = "https://api.hubapi.com";

interface Ctx {
  token: string;
  ctx: ExportContext;
}

function call<T>(c: Ctx, path: string, body?: unknown): Promise<T> {
  return requestJson<T>(`${API}${path}`, {
    method: body === undefined ? "GET" : "POST",
    body,
    headers: { Authorization: `Bearer ${c.token}` },
    signal: c.ctx.signal,
    fetch: c.ctx.fetch,
  });
}

export function companyProperties(l: Lead): Record<string, string> {
  const p: Record<string, string> = {
    name: l.name,
    phone: l.phone,
    website: l.website,
    domain: l.domain,
    address: l.address,
    city: l.city,
    state: l.state,
    zip: l.postalCode,
    country: l.country,
    description: [l.category, l.description].filter(Boolean).join(" — ").slice(0, 1000),
  };
  // HubSpot rejects empty strings on some properties; omit blanks.
  for (const k of Object.keys(p)) if (!p[k]) delete p[k];
  return p;
}

interface SearchResult {
  results: Array<{ id: string; properties: { domain?: string } }>;
}
interface BatchResult {
  results: Array<{ id: string; properties: Record<string, string | null> }>;
  errors?: Array<{ message: string }>;
}

async function existingCompanies(c: Ctx, domains: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (domains.length === 0) return out;
  const res = await call<SearchResult>(c, "/crm/v3/objects/companies/search", {
    filterGroups: [{ filters: [{ propertyName: "domain", operator: "IN", values: domains }] }],
    properties: ["domain"],
    limit: 100,
  });
  for (const r of res.results)
    if (r.properties.domain) out.set(r.properties.domain.toLowerCase(), r.id);
  return out;
}

export const hubspotExporter: ExporterPlugin = {
  meta: {
    id: "hubspot",
    kind: "exporter",
    name: "HubSpot CRM",
    description:
      "Creates or updates a Company per lead (matched by website domain) and a Contact per email, associated with its company.",
    licence: "built-in",
    homepage: "https://developers.hubspot.com/docs/api/private-apps",
    platforms: ["darwin", "win32", "linux"],
  },
  target: "remote",
  configFields: [
    {
      key: "token",
      label: "Private app access token",
      type: "secret",
      required: true,
      placeholder: "pat-na1-…",
      help: "HubSpot → Settings → Integrations → Private apps. Scopes: crm.objects.companies.read/write, crm.objects.contacts.read/write.",
    },
    {
      key: "contacts",
      label: "Also create a contact for each email",
      type: "boolean",
      default: true,
    },
    {
      key: "onlyWithContact",
      label: "Skip leads with no phone and no email",
      type: "boolean",
      default: false,
    },
  ],
  status: () => ({ available: true }),
  validate(c) {
    return String(c.token ?? "").trim() ? null : "A HubSpot private app token is required.";
  },
  async export(source, ctx) {
    const c: Ctx = { token: String(ctx.config.token).trim(), ctx };
    const withContacts = ctx.config.contacts !== false;
    const onlyWithContact = ctx.config.onlyWithContact === true;
    let done = 0;
    let exported = 0;
    const errors: string[] = [];

    for await (const batch of source.batches(100)) {
      const leads = batch
        .map(toLead)
        .filter((l) => l.name && (!onlyWithContact || l.phone || l.emails.length > 0));
      done += batch.length;
      if (leads.length === 0) {
        ctx.onProgress?.(done, source.total);
        continue;
      }

      const domains = [...new Set(leads.map((l) => l.domain.toLowerCase()).filter(Boolean))];
      const existing = await existingCompanies(c, domains);
      const toCreate: Lead[] = [];
      const toUpdate: Array<{ id: string; lead: Lead }> = [];
      const seenDomain = new Map<string, Lead>();
      for (const l of leads) {
        const d = l.domain.toLowerCase();
        const id = d ? existing.get(d) : undefined;
        if (id) toUpdate.push({ id, lead: l });
        else if (d && seenDomain.has(d))
          continue; // same chain twice in one batch
        else {
          if (d) seenDomain.set(d, l);
          toCreate.push(l);
        }
      }

      const companyIdByLead = new Map<Lead, string>();
      if (toCreate.length > 0) {
        const res = await call<BatchResult>(c, "/crm/v3/objects/companies/batch/create", {
          inputs: toCreate.map((l) => ({ properties: companyProperties(l) })),
        });
        // HubSpot returns results in input order for batch/create.
        res.results.forEach((r, i) => {
          const l = toCreate[i];
          if (l) companyIdByLead.set(l, r.id);
        });
        for (const e of res.errors ?? []) errors.push(e.message);
      }
      if (toUpdate.length > 0) {
        const res = await call<BatchResult>(c, "/crm/v3/objects/companies/batch/update", {
          inputs: toUpdate.map((u) => ({ id: u.id, properties: companyProperties(u.lead) })),
        });
        for (const u of toUpdate) companyIdByLead.set(u.lead, u.id);
        for (const e of res.errors ?? []) errors.push(e.message);
      }
      exported += companyIdByLead.size;

      if (withContacts) {
        const contactInputs: Array<{ email: string; companyId: string; lead: Lead }> = [];
        const seenEmail = new Set<string>();
        for (const [lead, companyId] of companyIdByLead)
          for (const email of lead.emails) {
            const key = email.toLowerCase();
            if (seenEmail.has(key)) continue;
            seenEmail.add(key);
            contactInputs.push({ email: key, companyId, lead });
          }
        if (contactInputs.length > 0) {
          const res = await call<BatchResult>(c, "/crm/v3/objects/contacts/batch/upsert", {
            inputs: contactInputs.map((x) => ({
              id: x.email,
              idProperty: "email",
              properties: {
                email: x.email,
                company: x.lead.name,
                ...(x.lead.website ? { website: x.lead.website } : {}),
                ...(x.lead.phone ? { phone: x.lead.phone } : {}),
              },
            })),
          });
          for (const e of res.errors ?? []) errors.push(e.message);
          const companyByEmail = new Map(contactInputs.map((x) => [x.email, x.companyId]));
          const assoc = res.results
            .map((r) => ({
              contactId: r.id,
              companyId: companyByEmail.get(String(r.properties.email ?? "").toLowerCase()),
            }))
            .filter((a): a is { contactId: string; companyId: string } => !!a.companyId);
          if (assoc.length > 0) {
            await call(c, "/crm/v4/associations/contacts/companies/batch/associate/default", {
              inputs: assoc.map((a) => ({ from: { id: a.contactId }, to: { id: a.companyId } })),
            });
          }
        }
      }
      ctx.onProgress?.(done, source.total);
    }
    return {
      exported,
      location: "HubSpot",
      ...(errors.length ? { errors: errors.slice(0, 10) } : {}),
    };
  },
};
