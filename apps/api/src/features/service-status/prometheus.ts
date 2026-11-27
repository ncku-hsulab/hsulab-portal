import { z } from "zod";

/**
 * A minimal Prometheus HTTP API reader: instant and range queries with a short timeout,
 * responses validated before use. Upstream error text never leaves this module.
 */

const sampleValue = z.tuple([z.number(), z.string()]);
const labels = z.record(z.string(), z.string());

const vectorResponse = z.object({
  status: z.literal("success"),
  data: z.object({
    resultType: z.literal("vector"),
    result: z.array(z.object({ metric: labels, value: sampleValue })).max(5000),
  }),
});
const matrixResponse = z.object({
  status: z.literal("success"),
  data: z.object({
    resultType: z.literal("matrix"),
    result: z
      .array(z.object({ metric: labels, values: z.array(sampleValue).max(11_000) }))
      .max(1000),
  }),
});

export type Sample = { labels: Record<string, string>; value: number | null };
export type Series = {
  labels: Record<string, string>;
  /** Unix seconds and value; non-finite values (NaN, ±Inf) become null. */
  points: { time: number; value: number | null }[];
};

export class PrometheusUnavailable extends Error {
  constructor() {
    super("prometheus_unavailable");
  }
}

const numeric = (raw: string): number | null => {
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
};

export function parseVector(body: unknown): Sample[] {
  const parsed = vectorResponse.safeParse(body);
  if (!parsed.success) throw new PrometheusUnavailable();
  return parsed.data.data.result.map((row) => ({
    labels: row.metric,
    value: numeric(row.value[1]),
  }));
}

export function parseMatrix(body: unknown): Series[] {
  const parsed = matrixResponse.safeParse(body);
  if (!parsed.success) throw new PrometheusUnavailable();
  return parsed.data.data.result.map((row) => ({
    labels: row.metric,
    points: row.values.map(([time, raw]) => ({ time, value: numeric(raw) })),
  }));
}

/** A PromQL string literal for a label value (ids are validated first; this is defence). */
export const promString = (value: string) => JSON.stringify(value);

export type Prometheus = {
  query(promql: string, time: number): Promise<Sample[]>;
  queryRange(promql: string, start: number, end: number, step: number): Promise<Series[]>;
};

export function prometheusClient(
  baseUrl: string,
  {
    timeoutMs = 4000,
    maxBytes = 8_000_000,
    fetcher = fetch,
  }: { timeoutMs?: number; maxBytes?: number; fetcher?: typeof fetch } = {},
): Prometheus {
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  async function call(path: string, params: Record<string, string>): Promise<unknown> {
    let response: Response;
    try {
      response = await fetcher(new URL(path, base), {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(params),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new PrometheusUnavailable();
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new PrometheusUnavailable();
    }
    const text = await response.text().catch(() => {
      throw new PrometheusUnavailable();
    });
    // Bounded: the largest answer is the 30-day incident read, which returns failing
    // 5-minute points only (every service down all month would be about 5 MB).
    if (text.length > maxBytes) throw new PrometheusUnavailable();
    try {
      return JSON.parse(text);
    } catch {
      throw new PrometheusUnavailable();
    }
  }
  return {
    async query(promql, time) {
      return parseVector(await call("api/v1/query", { query: promql, time: String(time) }));
    },
    async queryRange(promql, start, end, step) {
      return parseMatrix(
        await call("api/v1/query_range", {
          query: promql,
          start: String(start),
          end: String(end),
          step: String(step),
        }),
      );
    },
  };
}
