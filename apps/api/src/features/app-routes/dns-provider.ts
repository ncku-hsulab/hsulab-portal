/*
 * The DNS records Portal writes for personal addresses (個人網址), behind an interface so the
 * reconciler is testable without the network (tests use a fake; nothing in the test suite calls
 * Cloudflare). The Cloudflare implementation sends the token as a bearer header and never puts
 * it, or a provider's response body, into an error or a log.
 */

export type DnsRecord = {
  id: string;
  type: string;
  /** The full name, lowercase, without the trailing dot. */
  name: string;
  content: string;
  /** Portal's marker for the records it owns (`hsulab-portal:prefix:<prefix>`); null otherwise. */
  comment: string | null;
};

/** What Portal writes: the parent wildcard's type and content, never proxied. */
export type DnsWrite = {
  type: string;
  name: string;
  content: string;
  comment: string;
};

/** A provider call that failed; `code` is the only part that may be stored or logged. */
export class DnsProviderError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "DnsProviderError";
    this.code = code;
  }
}

export interface DnsProvider {
  /** The zone's id, or null when the token cannot see a zone of that name. */
  findZoneId(zoneName: string): Promise<string | null>;
  /** Every record of the zone, or only those with `name`. */
  listRecords(zoneId: string, name?: string): Promise<DnsRecord[]>;
  createRecord(zoneId: string, record: DnsWrite): Promise<void>;
  updateRecord(zoneId: string, id: string, record: DnsWrite): Promise<void>;
  deleteRecord(zoneId: string, id: string): Promise<void>;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const API = "https://api.cloudflare.com/client/v4";
const PAGE_SIZE = 100;
/** Pages read for one listing: a zone with more records than this is refused, not truncated. */
const MAX_PAGES = 50;

type CloudflareEnvelope<T> = {
  success?: unknown;
  result?: T;
  result_info?: { page?: number; total_pages?: number };
};

/** Maps a failed HTTP status to a code; the body is never read into the code. */
function statusCode(status: number): string {
  if (status === 401 || status === 403) return "provider_unauthorized";
  if (status === 429) return "provider_rate_limited";
  if (status >= 500) return "provider_unavailable";
  return "provider_rejected";
}

export function cloudflareDnsProvider(token: string, fetchImpl: Fetch = fetch): DnsProvider {
  async function call<T>(path: string, init: { method?: string; body?: unknown } = {}) {
    let response: Response;
    try {
      response = await fetchImpl(`${API}${path}`, {
        method: init.method ?? "GET",
        headers: {
          authorization: `Bearer ${token}`,
          ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new DnsProviderError("provider_unavailable");
    }
    if (!response.ok) throw new DnsProviderError(statusCode(response.status));
    let body: CloudflareEnvelope<T>;
    try {
      body = (await response.json()) as CloudflareEnvelope<T>;
    } catch {
      throw new DnsProviderError("provider_bad_response");
    }
    if (body.success !== true) throw new DnsProviderError("provider_rejected");
    return body;
  }

  function recordOf(raw: unknown): DnsRecord {
    const item = raw as {
      id?: unknown;
      type?: unknown;
      name?: unknown;
      content?: unknown;
      comment?: unknown;
    };
    if (
      typeof item.id !== "string" ||
      typeof item.type !== "string" ||
      typeof item.name !== "string" ||
      typeof item.content !== "string"
    )
      throw new DnsProviderError("provider_bad_response");
    return {
      id: item.id,
      type: item.type,
      name: item.name.toLowerCase(),
      content: item.content,
      comment: typeof item.comment === "string" ? item.comment : null,
    };
  }

  return {
    async findZoneId(zoneName) {
      const body = await call<{ id?: unknown; name?: unknown }[]>(
        `/zones?name=${encodeURIComponent(zoneName)}&per_page=5`,
      );
      const zone = (body.result ?? []).find(
        (item) => typeof item.id === "string" && item.name === zoneName,
      );
      return zone && typeof zone.id === "string" ? zone.id : null;
    },

    async listRecords(zoneId, name) {
      const records: DnsRecord[] = [];
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const query = new URLSearchParams({ per_page: String(PAGE_SIZE), page: String(page) });
        if (name) query.set("name.exact", name);
        const body = await call<unknown[]>(`/zones/${zoneId}/dns_records?${query.toString()}`);
        records.push(...(body.result ?? []).map(recordOf));
        const total = body.result_info?.total_pages ?? 1;
        if (page >= total) return records;
      }
      throw new DnsProviderError("provider_too_many_records");
    },

    async createRecord(zoneId, record) {
      await call(`/zones/${zoneId}/dns_records`, {
        method: "POST",
        body: { ...record, proxied: false, ttl: 1 },
      });
    },

    async updateRecord(zoneId, id, record) {
      await call(`/zones/${zoneId}/dns_records/${id}`, {
        method: "PUT",
        body: { ...record, proxied: false, ttl: 1 },
      });
    },

    async deleteRecord(zoneId, id) {
      await call(`/zones/${zoneId}/dns_records/${id}`, { method: "DELETE" });
    },
  };
}
