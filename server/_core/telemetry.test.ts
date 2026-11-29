import { describe, expect, it } from "vitest";
import { createRequestMetricsRegistry } from "./telemetry";

describe("HTTP request metrics", () => {
  it("aggregates request counters and latency buckets without path labels", () => {
    const metrics = createRequestMetricsRegistry();
    metrics.observe("GET", 200, 30);
    metrics.observe("GET", 200, 75);
    metrics.observe("POST", 503, 1_200);

    const output = metrics.render({
      uptimeSeconds: 12.5,
      rssBytes: 10_000,
      heapUsedBytes: 4_000,
    });

    expect(output).toContain('skilltrader_http_requests_total{method="GET",status_class="2xx"} 2');
    expect(output).toContain('skilltrader_http_requests_total{method="POST",status_class="5xx"} 1');
    expect(output).toContain('skilltrader_http_request_duration_ms_bucket{method="GET",status_class="2xx",le="50"} 1');
    expect(output).toContain('skilltrader_http_request_duration_ms_bucket{method="GET",status_class="2xx",le="+Inf"} 2');
    expect(output).toContain('skilltrader_http_request_duration_ms_sum{method="GET",status_class="2xx"} 105.00');
    expect(output).toContain("skilltrader_process_uptime_seconds 12.50");
    expect(output).toContain("skilltrader_process_resident_memory_bytes 10000");
    expect(output).toContain("skilltrader_process_heap_used_bytes 4000");
    expect(output).not.toContain("/api/");
    expect(output).not.toContain("user@example.com");
  });

  it("normalizes untrusted methods and invalid duration values", () => {
    const metrics = createRequestMetricsRegistry();
    metrics.observe('G"ET', 700, Number.NaN);

    const output = metrics.render({
      uptimeSeconds: -1,
      rssBytes: -1,
      heapUsedBytes: -1,
    });

    expect(output).toContain('skilltrader_http_requests_total{method="GET",status_class="other"} 1');
    expect(output).toContain('skilltrader_http_request_duration_ms_sum{method="GET",status_class="other"} 0.00');
    expect(output).toContain("skilltrader_process_uptime_seconds 0.00");
    expect(output).toContain("skilltrader_process_resident_memory_bytes 0");
    expect(output).toContain("skilltrader_process_heap_used_bytes 0");
  });

  it("maps arbitrary extension methods to one bounded OTHER series", () => {
    const metrics = createRequestMetricsRegistry();
    metrics.observe("WOLF-ONE", 200, 10);
    metrics.observe("WOLF-TWO", 200, 20);

    const output = metrics.render({
      uptimeSeconds: 1,
      rssBytes: 1,
      heapUsedBytes: 1,
    });

    expect(output).toContain('skilltrader_http_requests_total{method="OTHER",status_class="2xx"} 2');
    expect(output).not.toContain("WOLF");
    expect(output.match(/skilltrader_http_requests_total\{/g)).toHaveLength(1);
  });
});
