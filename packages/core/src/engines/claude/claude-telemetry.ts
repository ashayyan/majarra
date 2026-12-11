import type { TelemetryLease } from '../../telemetry/otlp-receiver.js';

/**
 * How often Claude Code exports its counters (its default is 60 s). A warm process serves many
 * turns and its datapoints go to the run it is serving when they arrive, so a short interval keeps
 * a turn's tail from landing on the next turn.
 */
export const CLAUDE_METRIC_EXPORT_INTERVAL_MS = 2_000;

/**
 * Environment for a Claude Code process that reports to our loopback OTLP receiver (P0-B6).
 * Metrics only, as uncompressed OTLP JSON; the logs and traces exporters are off and every
 * content switch is off, so no prompt, response or tool detail is ever sent. The signal-specific
 * variables are set too: they win over the generic ones, so a user's own OTel setup cannot send
 * this process's metrics elsewhere. The token lives only in this environment, never in argv.
 */
export function claudeTelemetryEnv(lease: TelemetryLease): Record<string, string> {
  const headers = `Authorization=Bearer ${lease.token}`;
  return {
    CLAUDE_CODE_ENABLE_TELEMETRY: '1',
    OTEL_METRICS_EXPORTER: 'otlp',
    OTEL_LOGS_EXPORTER: 'none',
    OTEL_TRACES_EXPORTER: 'none',
    OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
    OTEL_EXPORTER_OTLP_METRICS_PROTOCOL: 'http/json',
    OTEL_EXPORTER_OTLP_ENDPOINT: lease.endpoint,
    OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `${lease.endpoint}/v1/metrics`,
    OTEL_EXPORTER_OTLP_HEADERS: headers,
    OTEL_EXPORTER_OTLP_METRICS_HEADERS: headers,
    OTEL_EXPORTER_OTLP_COMPRESSION: 'none',
    OTEL_EXPORTER_OTLP_METRICS_COMPRESSION: 'none',
    OTEL_METRIC_EXPORT_INTERVAL: String(CLAUDE_METRIC_EXPORT_INTERVAL_MS),
    OTEL_LOG_USER_PROMPTS: '0',
    OTEL_LOG_TOOL_DETAILS: '0',
    OTEL_LOG_TOOL_CONTENT: '0',
    OTEL_LOG_ASSISTANT_RESPONSES: '0',
    OTEL_LOG_RAW_API_BODIES: '0',
    OTEL_METRICS_INCLUDE_ACCOUNT_UUID: 'false',
  };
}
