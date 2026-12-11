import { createHash } from 'node:crypto';

/** Claude Code's session cost counter, in USD. */
export const CLAUDE_COST_METRIC = 'claude_code.cost.usage';
/** Claude Code's token counter; attribute `type` is input, output, cacheRead or cacheCreation. */
export const CLAUDE_TOKEN_METRIC = 'claude_code.token.usage';

export type TokenKind = 'input' | 'output' | 'cacheRead' | 'cacheCreation';
const TOKEN_KINDS: ReadonlySet<string> = new Set<TokenKind>(['input', 'output', 'cacheRead', 'cacheCreation']);

/** Model ids as Claude Code reports them (`claude-sonnet-4-5`, `claude-opus-4-1[1m]`); anything else is dropped. */
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:@/[\]-]{0,99}$/;

/** One counter reading we keep. Only these fields leave the parser: never other attributes. */
export interface MetricPoint {
  readonly kind: 'cost' | TokenKind;
  readonly model: string | null;
  readonly value: number;
  readonly cumulative: boolean;
  /** Opaque digest of metric name + every datapoint attribute: one cumulative series. */
  readonly series: string;
  readonly start: string;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** OTLP AnyValue as a plain string, for attributes we read or key on. */
function anyValue(v: unknown): string {
  if (!isObject(v)) return '';
  for (const k of ['stringValue', 'intValue', 'doubleValue', 'boolValue']) {
    if (k in v) return String(v[k]);
  }
  return JSON.stringify(v);
}

function attributes(v: unknown): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of arr(v)) {
    if (isObject(a) && typeof a['key'] === 'string') out.set(a['key'], anyValue(a['value']));
  }
  return out;
}

function numberOf(point: Json): number | null {
  const raw = 'asDouble' in point ? point['asDouble'] : point['asInt'];
  const n = typeof raw === 'string' ? Number(raw) : raw;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
}

/** 1 = DELTA, 2 = CUMULATIVE; the JSON mapping may also spell the enum name. */
function isCumulative(t: unknown): boolean {
  return t === 2 || t === 'AGGREGATION_TEMPORALITY_CUMULATIVE';
}

/**
 * The cost and token readings of an OTLP JSON ExportMetricsServiceRequest. Every other metric,
 * and every attribute but `type` and `model`, is dropped here; attribute values only feed an
 * opaque series digest that never leaves memory.
 */
export function readClaudeMetrics(body: unknown): MetricPoint[] {
  const points: MetricPoint[] = [];
  if (!isObject(body)) return points;
  for (const rm of arr(body['resourceMetrics'])) {
    if (!isObject(rm)) continue;
    for (const sm of arr(rm['scopeMetrics'])) {
      if (!isObject(sm)) continue;
      for (const metric of arr(sm['metrics'])) {
        if (!isObject(metric)) continue;
        const name = metric['name'];
        if (name !== CLAUDE_COST_METRIC && name !== CLAUDE_TOKEN_METRIC) continue;
        const sum = metric['sum'];
        if (!isObject(sum)) continue;
        const cumulative = isCumulative(sum['aggregationTemporality']);
        for (const dp of arr(sum['dataPoints'])) {
          if (!isObject(dp)) continue;
          const value = numberOf(dp);
          if (value === null) continue;
          const attrs = attributes(dp['attributes']);
          let kind: MetricPoint['kind'];
          if (name === CLAUDE_COST_METRIC) {
            kind = 'cost';
          } else {
            const type = attrs.get('type');
            if (type === undefined || !TOKEN_KINDS.has(type)) continue;
            kind = type as TokenKind;
          }
          const model = attrs.get('model');
          const series = createHash('sha256')
            .update(JSON.stringify([name, [...attrs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]))
            .digest('base64url');
          points.push({
            kind,
            model: model !== undefined && MODEL_RE.test(model) ? model : null,
            value,
            cumulative,
            series,
            start: String(dp['startTimeUnixNano'] ?? ''),
          });
        }
      }
    }
  }
  return points;
}

/**
 * Turns readings into increments. Claude Code exports cumulative sums by default: each series'
 * increment is its total minus the last total seen; a total below that, or a new start time, is
 * a restarted counter and counts whole. Delta readings count as they are.
 */
export class DeltaTracker {
  readonly #last = new Map<string, { readonly value: number; readonly start: string }>();

  delta(point: MetricPoint): number {
    if (!point.cumulative) return point.value;
    const prev = this.#last.get(point.series);
    this.#last.set(point.series, { value: point.value, start: point.start });
    if (prev === undefined || prev.start !== point.start || point.value < prev.value) return point.value;
    return point.value - prev.value;
  }
}
