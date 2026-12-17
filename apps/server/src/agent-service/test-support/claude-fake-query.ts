import "../../test-data/only-in-tests";
import { asyncQueue } from "../runtimes/claude/async-queue";
import type { ClaudeSdkDeps } from "../runtimes/claude/claude-sdk-runtime";

// The SDK's own types, through the runtime's: only the runtimes name the SDK (`scripts/gates/imports.test.ts`).
type QueryOf = NonNullable<ClaudeSdkDeps["query"]>;
type Options = NonNullable<Parameters<QueryOf>[0]["options"]>;
type Query = ReturnType<QueryOf>;
type SdkMessage = Query extends AsyncGenerator<infer M> ? M : never;
type SdkUserMessage =
  Exclude<Parameters<QueryOf>[0]["prompt"], string> extends AsyncIterable<
    infer U
  >
    ? U
    : never;

// A made-up Claude Agent SDK `query` for the runtime's tests: streams a fixed turn per prompt, hangs on "[hang]".

/**
 * A turn a steer runs on in (`[steer-on]`): begun, the steer taken from `prompts` after its last tool call, a result, the
 * steer's own run (`init`), its result.
 */
async function emitSteerOn(
  emit: (m: SdkMessage) => void,
  _: SdkUserMessage,
  prompts: AsyncIterator<SdkUserMessage>,
  stats: { seen?: SdkUserMessage[] }
) {
  emit({
    event: {
      delta: { text: "on it", type: "text_delta" },
      type: "content_block_delta",
    },
    parent_tool_use_id: null,
    type: "stream_event",
  } as unknown as SdkMessage);
  stats.seen?.push((await prompts.next()).value);
  const result = (inputTokens: number, outputTokens: number, i: number) =>
    ({
      is_error: false,
      result: "",
      subtype: "success",
      type: "result",
      usage: {
        cache_read_input_tokens: i,
        input_tokens: inputTokens,
        output_tokens: outputTokens,
      },
    }) as unknown as SdkMessage;
  emit(result(10, 1, 0));
  emit({ subtype: "init", type: "system" } as unknown as SdkMessage);
  emit(result(20, 3, 2));
}

/** A turn that fails on its provider (`[fail]`): a rate limit. */
function emitFail(emit: (m: SdkMessage) => void, asked: SdkUserMessage) {
  emit({
    duration_api_ms: 10,
    duration_ms: 10,
    errors: ["rate_limit"],
    is_error: true,
    modelUsage: {},
    num_turns: 1,
    permission_denials: [],
    session_id: asked.session_id,
    stop_reason: "error",
    subtype: "error_during_execution",
    total_cost_usd: 0,
    type: "result",
    usage: {
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      input_tokens: 0,
      output_tokens: 0,
    },
    uuid: "00000000-0000-0000-0000-000000000001",
  } as unknown as SdkMessage);
}

/** A turn that calls one tool (`[tool]`): its start, its call and result, then its answer. */
function emitTool(emit: (m: SdkMessage) => void, asked: SdkUserMessage) {
  emit({
    event: {
      content_block: {
        id: "tu_1",
        input: {},
        name: "mcp__life_connector__search",
        type: "tool_use",
      },
      type: "content_block_start",
    },
    parent_tool_use_id: null,
    session_id: asked.session_id,
    type: "stream_event",
    uuid: "00000000-0000-0000-0000-000000000007",
  } as unknown as SdkMessage);
  emit({
    message: {
      content: [
        {
          id: "tu_1",
          input: { query: "coffee" },
          name: "mcp__life_connector__search",
          type: "tool_use",
        },
      ],
      usage: {
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        input_tokens: 10,
        output_tokens: 5,
      },
    },
    parent_tool_use_id: null,
    session_id: asked.session_id,
    type: "assistant",
    uuid: "00000000-0000-0000-0000-000000000008",
  } as unknown as SdkMessage);
  emit({
    message: {
      content: [
        {
          is_error: false,
          tool_use_id: "tu_1",
          type: "tool_result",
        },
      ],
    },
    parent_tool_use_id: null,
    session_id: asked.session_id,
    type: "user",
    uuid: "00000000-0000-0000-0000-000000000009",
  } as unknown as SdkMessage);
  emit({
    duration_api_ms: 10,
    duration_ms: 10,
    is_error: false,
    modelUsage: {},
    num_turns: 1,
    permission_denials: [],
    result: "done",
    session_id: asked.session_id,
    stop_reason: "end_turn",
    subtype: "success",
    total_cost_usd: 0,
    type: "result",
    usage: {
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      input_tokens: 10,
      output_tokens: 5,
    },
    uuid: "00000000-0000-0000-0000-000000000010",
  } as unknown as SdkMessage);
}

/** The turns played whole by one function, by the mark in the prompt that asks for them. */
const SCRIPTED = {
  "[fail]": emitFail,
  "[steer-on]": emitSteerOn,
  "[tool]": emitTool,
};

/** Fake SDK Query that consumes streaming user messages and emits synthetic SDKMessages. */
export function fakeQueryFactory(
  captured: Options[],
  stats: {
    closes?: number;
    emitters?: ((m: SdkMessage) => void)[];
    interrupts: number;
    /** Its interrupt never answers, as a Claude that hangs. */
    isInterruptHung?: boolean;
    mcpCalls?: Record<string, unknown>[];
    onInit?: (index: number) => Promise<void> | void;
    onSetMcpServers?: (
      servers: Record<string, unknown>,
      callIndex: number,
      emit: (m: SdkMessage) => void
    ) =>
      | Promise<{
          added: string[];
          errors: Record<string, string>;
          removed: string[];
        }>
      | {
          added: string[];
          errors: Record<string, string>;
          removed: string[];
        };
    seen?: SdkUserMessage[];
  } = { interrupts: 0 }
) {
  let spawnIndex = 0;
  let mcpCallIndex = 0;
  return (params: {
    options?: Options;
    prompt: string | AsyncIterable<SdkUserMessage>;
  }): Query => {
    const myIndex = spawnIndex;
    spawnIndex += 1;
    if (params.options) {
      captured.push(params.options);
    }
    let closed = false;
    let pendingCancel: (() => void) | undefined;
    let currentServers: string[] = [];
    const promptIter = (params.prompt as AsyncIterable<SdkUserMessage>)[
      Symbol.asyncIterator
    ]();
    const out = asyncQueue<SdkMessage>();
    const emit = out.push;
    stats.emitters?.push(emit);
    const finish = () => {
      if (!closed) {
        closed = true;
        stats.closes = (stats.closes ?? 0) + 1;
      }
      pendingCancel?.();
      out.end();
    };

    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: a made-up SDK stream, kept whole to read as one
    (async () => {
      while (!closed) {
        // biome-ignore lint/performance/noAwaitInLoops: sequential streaming prompts
        const next = await promptIter.next();
        if (next.done || closed) {
          break;
        }
        stats.seen?.push(next.value);
        const text = String(next.value.message.content);
        if (text.includes("[hang]")) {
          // Its model step starts, then a subagent's inside it: only the first is the turn's step (`Run.step`).
          for (const [id, parent] of [
            ["msg_top", null],
            ["msg_sub", "tu_sub"],
          ]) {
            emit({
              event: { message: { id }, type: "message_start" },
              parent_tool_use_id: parent,
              session_id: next.value.session_id,
              type: "stream_event",
              uuid: "00000000-0000-0000-0000-000000000004",
            } as unknown as SdkMessage);
          }
          emit({
            event: {
              delta: { text: "starting...", type: "text_delta" },
              type: "content_block_delta",
            },
            parent_tool_use_id: null,
            session_id: next.value.session_id,
            type: "stream_event",
            uuid: "00000000-0000-0000-0000-000000000005",
          } as unknown as SdkMessage);
          await new Promise<void>((resolve) => {
            pendingCancel = resolve;
          });
          pendingCancel = undefined;
          if (!closed) {
            emit({
              duration_api_ms: 10,
              duration_ms: 10,
              is_error: false,
              modelUsage: {},
              num_turns: 1,
              permission_denials: [],
              result: "",
              session_id: next.value.session_id,
              stop_reason: "interrupted",
              subtype: "success",
              total_cost_usd: 0,
              type: "result",
              usage: {
                cache_creation_input_tokens: 0,
                cache_read_input_tokens: 0,
                input_tokens: 0,
                output_tokens: 0,
              },
              uuid: "00000000-0000-0000-0000-000000000006",
            } as unknown as SdkMessage);
          }
          continue;
        }
        const scripted = Object.entries(SCRIPTED).find(([k]) =>
          text.includes(k)
        )?.[1];
        if (scripted) {
          await scripted(emit, next.value, promptIter, stats);
          continue;
        }
        if (text.includes("[exit]")) {
          // One answer, then Claude exits before its result.
          emit({
            message: {
              content: [{ text: "half", type: "text" }],
              id: "msg_exit",
              usage: { input_tokens: 40, output_tokens: 7 },
            },
            parent_tool_use_id: null,
            type: "assistant",
          } as unknown as SdkMessage);
          break;
        }
        if (text.includes("[wrong]")) {
          // Read called wrong five times, then the model runs on until interrupted; it ends "success".
          for (let i = 0; i < 5; i += 1) {
            emit({
              event: {
                content_block: {
                  id: `tu_w${i}`,
                  name: "Read",
                  type: "tool_use",
                },
                type: "content_block_start",
              },
              parent_tool_use_id: null,
              type: "stream_event",
            } as unknown as SdkMessage);
            emit({
              message: {
                content: [
                  {
                    content:
                      "<tool_use_error>InputValidationError: Read failed due to the following issue:\nThe required parameter `file_path` is missing</tool_use_error>",
                    is_error: true,
                    tool_use_id: `tu_w${i}`,
                    type: "tool_result",
                  },
                ],
              },
              parent_tool_use_id: null,
              type: "user",
            } as unknown as SdkMessage);
          }
          await new Promise<void>((resolve) => {
            pendingCancel = resolve;
          });
          emit({
            is_error: false,
            result: "",
            subtype: "success",
            type: "result",
            usage: { input_tokens: 30, output_tokens: 4 },
          } as unknown as SdkMessage);
          continue;
        }
        emit({
          event: {
            delta: { text: `echo:${text}`, type: "text_delta" },
            type: "content_block_delta",
          },
          parent_tool_use_id: null,
          session_id: next.value.session_id,
          type: "stream_event",
          uuid: "00000000-0000-0000-0000-000000000002",
        } as unknown as SdkMessage);
        emit({
          message: {
            content: [{ text: `echo:${text}`, type: "text" }],
            usage: {
              cache_creation_input_tokens: 5,
              cache_read_input_tokens: 20,
              input_tokens: 100,
              output_tokens: 10,
            },
          },
          parent_tool_use_id: null,
          session_id: next.value.session_id,
          type: "assistant",
          uuid: "00000000-0000-0000-0000-000000000003",
        } as unknown as SdkMessage);
        emit({
          duration_api_ms: 10,
          duration_ms: 10,
          is_error: false,
          modelUsage: {},
          num_turns: 1,
          permission_denials: [],
          result: `echo:${text}`,
          session_id: next.value.session_id,
          stop_reason: "end_turn",
          subtype: "success",
          total_cost_usd: 0,
          type: "result",
          usage: {
            cache_creation_input_tokens: 5,
            cache_read_input_tokens: 20,
            input_tokens: 100,
            output_tokens: 10,
          },
          uuid: "00000000-0000-0000-0000-000000000004",
        } as unknown as SdkMessage);
      }
      finish();
    })();

    return {
      [Symbol.asyncIterator]: out.iterable[Symbol.asyncIterator],
      close() {
        finish();
      },
      initializationResult: async (): ReturnType<
        Query["initializationResult"]
      > => {
        await stats.onInit?.(myIndex);
        return { mcp_servers_applied: true } as never;
      },
      interrupt: (): Promise<void> => {
        stats.interrupts += 1;
        if (stats.isInterruptHung) {
          return new Promise(() => undefined);
        }
        pendingCancel?.();
        return Promise.resolve(undefined);
      },
      setMcpServers: async (
        servers: Record<string, unknown>
      ): Promise<{
        added: string[];
        errors: Record<string, string>;
        removed: string[];
      }> => {
        const idx = mcpCallIndex;
        mcpCallIndex += 1;
        stats.mcpCalls?.push(servers);
        if (stats.onSetMcpServers) {
          return await stats.onSetMcpServers(servers, idx, emit);
        }
        const nextNames = Object.keys(servers);
        const removed = currentServers.filter((n) => !nextNames.includes(n));
        const added = nextNames;
        currentServers = nextNames;
        return { added, errors: {}, removed };
      },
    } as unknown as Query;
  };
}
