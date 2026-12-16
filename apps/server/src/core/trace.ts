import { randomBytes } from "node:crypto";
import { log } from "./log";

// Ephemeral trace/span timing for latency investigation and regression detection.
// Carries only opaque random IDs, operation names, millisecond durations, and numeric counters:
// never credentials, never owner content, never used for authentication or authorization.

const TRACE_ID = /^[0-9a-f]{8,32}$/;

export const TRACE_HEADER = "x-life-trace-id";

/** Generates an ephemeral 16-hex-character trace or span identifier. */
export const newTraceId = (): string => randomBytes(8).toString("hex");

/** Validates an untrusted trace header value; returns undefined if absent or malformed. */
export const parseTraceId = (
  raw: string | null | undefined
): string | undefined => (raw && TRACE_ID.test(raw) ? raw : undefined);

/** Records a completed timing span with metadata-only fields (durations and counters only). */
export function recordSpan(
  op: string,
  ms: number,
  meta: {
    counters?: Record<string, number | boolean>;
    ok?: boolean;
    parentSpanId?: string;
    spanId?: string;
    traceId?: string;
  } = {}
) {
  log("perf.span", {
    ms: Math.round(ms * 100) / 100,
    ok: meta.ok ?? true,
    op,
    ...(meta.traceId ? { traceId: meta.traceId } : {}),
    ...(meta.spanId ? { spanId: meta.spanId } : {}),
    ...(meta.parentSpanId ? { parentSpanId: meta.parentSpanId } : {}),
    ...meta.counters,
  });
}

/** Measures an async operation under a child span and logs its duration on completion. */
export async function withSpan<T>(
  op: string,
  fn: (span: { spanId: string; traceId: string }) => Promise<T> | T,
  ctx: {
    countersOf?: (value: T) => Record<string, number | boolean>;
    parentSpanId?: string;
    traceId?: string;
  } = {}
): Promise<T> {
  const traceId = ctx.traceId ?? newTraceId();
  const spanId = newTraceId();
  const started = performance.now();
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
}
