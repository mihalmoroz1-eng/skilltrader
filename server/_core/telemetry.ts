export type ProcessMetricSnapshot = {
  uptimeSeconds: number;
  rssBytes: number;
  heapUsedBytes: number;
};

const LATENCY_BUCKETS_MS = [50, 100, 250, 500, 1_000, 2_500, 5_000] as const;
const ALLOWED_HTTP_METHODS = new Set([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
  "TRACE",
  "CONNECT",
]);

type MetricSeries = {
  requests: number;
  durationCount: number;
  durationSumMs: number;
  latencyBuckets: number[];
};

function normalizeMethod(method: string): string {
  const normalized = method.toUpperCase().replace(/[^A-Z]/g, "");
  return ALLOWED_HTTP_METHODS.has(normalized) ? normalized : "OTHER";
}

function normalizeStatusClass(statusCode: number): string {
  if (!Number.isFinite(statusCode)) return "other";
  const statusClass = Math.floor(statusCode / 100);
  return statusClass >= 1 && statusClass <= 5 ? `${statusClass}xx` : "other";
}

/**
 * Small in-memory Prometheus registry for HTTP request volume and latency.
 * Labels intentionally exclude URL paths, user IDs, query strings and IPs to
 * avoid high-cardinality metrics and personal data collection.
 */
export function createRequestMetricsRegistry() {
  const series = new Map<string, MetricSeries>();

  function observe(method: string, statusCode: number, durationMs: number): void {
    const safeMethod = normalizeMethod(method);
    const statusClass = normalizeStatusClass(statusCode);
    const key = `${safeMethod}|${statusClass}`;
    const current = series.get(key) ?? {
      requests: 0,
      durationCount: 0,
      durationSumMs: 0,
      latencyBuckets: LATENCY_BUCKETS_MS.map(() => 0),
    };

    const safeDuration = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
    current.requests += 1;
    current.durationCount += 1;
    current.durationSumMs += safeDuration;
    LATENCY_BUCKETS_MS.forEach((bound, index) => {
      if (safeDuration <= bound) current.latencyBuckets[index] += 1;
    });
    series.set(key, current);
  }

  function render(snapshot: ProcessMetricSnapshot): string {
    const lines = [
      "# HELP skilltrader_http_requests_total Total completed HTTP requests.",
      "# TYPE skilltrader_http_requests_total counter",
    ];

    const sortedSeries = [...series.entries()].sort(([a], [b]) => a.localeCompare(b));
    for (const [key, metrics] of sortedSeries) {
      const [method, statusClass] = key.split("|");
      const labels = `method="${method}",status_class="${statusClass}"`;
      lines.push(`skilltrader_http_requests_total{${labels}} ${metrics.requests}`);
    }

    lines.push(
      "# HELP skilltrader_http_request_duration_ms HTTP request duration in milliseconds.",
      "# TYPE skilltrader_http_request_duration_ms histogram",
    );

    for (const [key, metrics] of sortedSeries) {
      const [method, statusClass] = key.split("|");
      const labels = `method="${method}",status_class="${statusClass}"`;
      LATENCY_BUCKETS_MS.forEach((bound, index) => {
        lines.push(
          `skilltrader_http_request_duration_ms_bucket{${labels},le="${bound}"} ${metrics.latencyBuckets[index]}`,
        );
      });
      lines.push(
        `skilltrader_http_request_duration_ms_bucket{${labels},le="+Inf"} ${metrics.durationCount}`,
        `skilltrader_http_request_duration_ms_sum{${labels}} ${metrics.durationSumMs.toFixed(2)}`,
        `skilltrader_http_request_duration_ms_count{${labels}} ${metrics.durationCount}`,
      );
    }

    lines.push(
      "# HELP skilltrader_process_uptime_seconds Process uptime in seconds.",
      "# TYPE skilltrader_process_uptime_seconds gauge",
      `skilltrader_process_uptime_seconds ${Math.max(0, snapshot.uptimeSeconds).toFixed(2)}`,
      "# HELP skilltrader_process_resident_memory_bytes Resident memory size in bytes.",
      "# TYPE skilltrader_process_resident_memory_bytes gauge",
      `skilltrader_process_resident_memory_bytes ${Math.max(0, snapshot.rssBytes)}`,
      "# HELP skilltrader_process_heap_used_bytes Heap memory used in bytes.",
      "# TYPE skilltrader_process_heap_used_bytes gauge",
      `skilltrader_process_heap_used_bytes ${Math.max(0, snapshot.heapUsedBytes)}`,
    );

    return `${lines.join("\n")}\n`;
  }

  return { observe, render };
}
