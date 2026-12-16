import { randomBytes } from "node:crypto";
import { log } from "./log";

// Ephemeral trace/span timing for latency investigation and regression detection.
// Carries only opaque random IDs, operation names, millisecond durations, and numeric counters:
// never credentials, never owner content, never used for authentication or authorization.

const TRACE_ID = /^[0-9a-f]{8,32}$/u;
const TRACE_BYTES = 8;
const MS_PRECISION = 100;

const TRACE_HEADER = "x-life-trace-id";

/** Generates an ephemeral 16-hex-character trace or span identifier. */
const newTraceId = (): string => randomBytes(TRACE_BYTES).toString("hex");

/** Validates an untrusted trace header value; returns undefined if absent or malformed. */
const parseTraceId = (raw: string | null | undefined): string | undefined =>
  typeof raw === "string" && TRACE_ID.test(raw) ? raw : undefined;

/** Records a completed timing span with metadata-only fields (durations and counters only). */
const recordSpan = (
  op: string,
  ms: number,
  meta: {
    counters?: Record<string, number | boolean>;
    ok?: boolean;
    parentSpanId?: string;
    spanId?: string;
    traceId?: string;
  } = {}
): void => {
  const hasTrace = typeof meta.traceId === "string" && meta.traceId !== "";
  const hasSpan = typeof meta.spanId === "string" && meta.spanId !== "";
  const hasParent =
    typeof meta.parentSpanId === "string" && meta.parentSpanId !== "";
  log("perf.span", {
    ms: Math.round(ms * MS_PRECISION) / MS_PRECISION,
    ok: meta.ok ?? true,
    op,
    ...(hasTrace ? { traceId: meta.traceId } : {}),
    ...(hasSpan ? { spanId: meta.spanId } : {}),
    ...(hasParent ? { parentSpanId: meta.parentSpanId } : {}),
    ...meta.counters,
  });
};

/** Measures an async operation under a child span and logs its duration on completion. */
const withSpan = async <T>(
  op: string,
  fn: (span: { spanId: string; traceId: string }) => Promise<T> | T,
  ctx: {
    countersOf?: (value: T) => Record<string, number | boolean>;
    parentSpanId?: string;
    traceId?: string;
  } = {}
): Promise<T> => {
  const traceId: string = ctx.traceId ?? newTraceId();
  const spanId: string = newTraceId();
  const started: number = performance.now();
  try {
    const value = await fn({ spanId, traceId });
    recordSpan(op, performance.now() - started, {
      counters: ctx.countersOf?.(value),
      ok: true,
      parentSpanId: ctx.parentSpanId,
      spanId,
      traceId,
    });
    return value;
  } catch (error) {
    recordSpan(op, performance.now() - started, {
      ok: false,
      parentSpanId: ctx.parentSpanId,
      spanId,
      traceId,
    });
    throw error;
  }
};

export { newTraceId, parseTraceId, recordSpan, TRACE_HEADER, withSpan };
