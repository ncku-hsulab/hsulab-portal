import { monitorEventLoopDelay } from "node:perf_hooks";

/**
 * Prometheus text exposition without a dependency: counters, gauges and histograms with a few
 * fixed labels each. One registry per process (`metrics`); every replica is scraped on its own
 * and the dashboards sum them. Label values must come from small sets (route patterns, method
 * names, outcome words), never from URLs, user ids or free text.
 */

type Labels = Record<string, string>;

const escapeLabel = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');

const labelText = (names: readonly string[], values: readonly string[], extra = "") => {
  const parts = names.map((name, i) => `${name}="${escapeLabel(values[i] ?? "")}"`);
  if (extra) parts.push(extra);
  return parts.length ? `{${parts.join(",")}}` : "";
};

const number = (value: number) =>
  Number.isFinite(value) ? String(value) : value > 0 ? "+Inf" : value < 0 ? "-Inf" : "NaN";

/** Series beyond this many per family are folded into one `other` series (a cardinality guard). */
const MAX_SERIES = 2_000;

abstract class Family {
  readonly name: string;
  readonly help: string;
  readonly labelNames: readonly string[];
  constructor(name: string, help: string, labelNames: readonly string[]) {
    this.name = name;
    this.help = help;
    this.labelNames = labelNames;
  }
  protected key(labels: Labels | undefined, size: number): string[] {
    const values = this.labelNames.map((name) => labels?.[name] ?? "");
    if (size >= MAX_SERIES) return values.map(() => "other");
    return values;
  }
  abstract render(): string;
}

export class Counter extends Family {
  private readonly series = new Map<string, { values: string[]; value: number }>();
  /** Read at scrape time from a source that already counts (process CPU time). */
  collect: (() => Iterable<[Labels | undefined, number]>) | null = null;
  inc(labels?: Labels, by = 1): void {
    const values = this.key(labels, this.series.size);
    const id = values.join("\u0000");
    const entry = this.series.get(id);
    if (entry) entry.value += by;
    else this.series.set(id, { values, value: by });
  }
  render(): string {
    let out = `# HELP ${this.name} ${this.help}\n# TYPE ${this.name} counter\n`;
    if (this.collect)
      for (const [labels, value] of this.collect())
        out += `${this.name}${labelText(this.labelNames, this.key(labels, 0))} ${number(value)}\n`;
    for (const { values, value } of this.series.values())
      out += `${this.name}${labelText(this.labelNames, values)} ${number(value)}\n`;
    return out;
  }
}

/** A gauge set directly, or computed at scrape time by `collect`. */
export class Gauge extends Family {
  private readonly series = new Map<string, { values: string[]; value: number }>();
  collect: (() => Iterable<[Labels | undefined, number]>) | null = null;
  set(value: number, labels?: Labels): void {
    const values = this.key(labels, this.series.size);
    this.series.set(values.join("\u0000"), { values, value });
  }
  inc(labels?: Labels, by = 1): void {
    const values = this.key(labels, this.series.size);
    const id = values.join("\u0000");
    const entry = this.series.get(id);
    if (entry) entry.value += by;
    else this.series.set(id, { values, value: by });
  }
  dec(labels?: Labels, by = 1): void {
    this.inc(labels, -by);
  }
  /** Replaces every series (for info-style gauges rebuilt from a new snapshot). */
  reset(): void {
    this.series.clear();
  }
  render(): string {
    let out = `# HELP ${this.name} ${this.help}\n# TYPE ${this.name} gauge\n`;
    if (this.collect) {
      for (const [labels, value] of this.collect())
        out += `${this.name}${labelText(this.labelNames, this.key(labels, 0))} ${number(value)}\n`;
      return out;
    }
    for (const { values, value } of this.series.values())
      out += `${this.name}${labelText(this.labelNames, values)} ${number(value)}\n`;
    return out;
  }
}

export class Histogram extends Family {
  readonly buckets: readonly number[];
  private readonly series = new Map<
    string,
    { values: string[]; counts: number[]; sum: number; count: number }
  >();
  constructor(name: string, help: string, labelNames: readonly string[], buckets: number[]) {
    super(name, help, labelNames);
    this.buckets = [...buckets].sort((a, b) => a - b);
  }
  observe(value: number, labels?: Labels): void {
    const values = this.key(labels, this.series.size);
    const id = values.join("\u0000");
    let entry = this.series.get(id);
    if (!entry) {
      entry = { values, counts: this.buckets.map(() => 0), sum: 0, count: 0 };
      this.series.set(id, entry);
    }
    for (let i = 0; i < this.buckets.length; i++) if (value <= this.buckets[i]!) entry.counts[i]!++;
    entry.sum += value;
    entry.count += 1;
  }
  render(): string {
    let out = `# HELP ${this.name} ${this.help}\n# TYPE ${this.name} histogram\n`;
    for (const { values, counts, sum, count } of this.series.values()) {
      this.buckets.forEach((bound, i) => {
        out += `${this.name}_bucket${labelText(this.labelNames, values, `le="${number(bound)}"`)} ${counts[i]}\n`;
      });
      out += `${this.name}_bucket${labelText(this.labelNames, values, 'le="+Inf"')} ${count}\n`;
      out += `${this.name}_sum${labelText(this.labelNames, values)} ${number(sum)}\n`;
      out += `${this.name}_count${labelText(this.labelNames, values)} ${count}\n`;
    }
    return out;
  }
}

export class Registry {
  private readonly families = new Map<string, Family>();
  private register<T extends Family>(family: T): T {
    const existing = this.families.get(family.name);
    if (existing) return existing as T;
    this.families.set(family.name, family);
    return family;
  }
  counter(name: string, help: string, labelNames: readonly string[] = []): Counter {
    return this.register(new Counter(name, help, labelNames));
  }
  gauge(name: string, help: string, labelNames: readonly string[] = []): Gauge {
    return this.register(new Gauge(name, help, labelNames));
  }
  histogram(
    name: string,
    help: string,
    labelNames: readonly string[],
    buckets: number[],
  ): Histogram {
    return this.register(new Histogram(name, help, labelNames, buckets));
  }
  render(): string {
    let out = "";
    for (const family of this.families.values()) {
      try {
        out += family.render();
      } catch {
        /* A collector that fails leaves its family out of this scrape only. */
      }
    }
    return out;
  }
}

/** Request latency buckets (seconds): fast API answers up to slow exports. */
export const LATENCY_BUCKETS = [0.005, 0.025, 0.1, 0.25, 0.5, 1, 2.5, 10];

/**
 * Node's own health: event-loop delay (the first sign of a busy or blocked replica), heap and
 * resident memory, CPU, uptime. Added once per registry.
 */
export function processMetrics(registry: Registry, prefix: string): void {
  const loop = monitorEventLoopDelay({ resolution: 20 });
  loop.enable();
  const started = Date.now() / 1000;
  const lag = registry.gauge(
    `${prefix}_event_loop_delay_seconds`,
    "Event-loop delay since the previous scrape (p50, p99, max).",
    ["quantile"],
  );
  lag.collect = () => {
    const sample: [Labels, number][] = [
      [{ quantile: "0.5" }, loop.percentile(50) / 1e9],
      [{ quantile: "0.99" }, loop.percentile(99) / 1e9],
      [{ quantile: "1" }, loop.max / 1e9],
    ];
    loop.reset();
    return sample;
  };
  const memory = registry.gauge(`${prefix}_memory_bytes`, "Process memory by kind.", ["kind"]);
  memory.collect = () => {
    const m = process.memoryUsage();
    return [
      [{ kind: "rss" }, m.rss],
      [{ kind: "heap_used" }, m.heapUsed],
      [{ kind: "heap_total" }, m.heapTotal],
      [{ kind: "external" }, m.external],
    ];
  };
  const cpu = registry.counter(`${prefix}_cpu_seconds_total`, "User plus system CPU time used.");
  cpu.collect = () => {
    const usage = process.cpuUsage();
    return [[undefined, (usage.user + usage.system) / 1e6]];
  };
  const startTime = registry.gauge(`${prefix}_start_time_seconds`, "Process start, Unix time.");
  startTime.collect = () => [[undefined, started]];
}

/** The Portal API process's registry (also the inventory worker's, in its own process). */
export const metrics = new Registry();
