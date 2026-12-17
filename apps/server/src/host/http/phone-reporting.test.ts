import { describe, expect, it, spyOn } from "bun:test";
import { setSettings } from "../../core/settings";
import { NO_DELETIONS } from "../../memory/corrections/deletions";
import { indexChatsOnce } from "../../memory/search/chat-search-index";
import { rpc, token } from "../../test-data/connector/mcp-test-harness";
import {
  callTool,
  HIS_APP,
  sources,
  toolAnswerOf,
  useMessagingToolsSetup,
} from "../../test-data/messaging-tools-test-harness";

const askFrom = async (isPhone: boolean): Promise<string> => {
  const auth = await token({ agent: undefined, phone: isPhone });
  const { json } = await rpc(auth, "tools/call", {
    name: "ask_life",
    arguments: { words: "Hello" },
  });
  return JSON.parse(json.result.content[0].text).kind;
};
const reply = JSON.stringify({
  kind: "answer",
  answer: { kind: "reply", entry: 1, text: "Hi", acts: [], refs: [] },
});
const phone: typeof HIS_APP = { ...HIS_APP, extra: { phone: true } };
const args = { q: "dinner", limit: 1 };
describe("phone reporting", (): void => {
  useMessagingToolsSetup();
  setSettings({ agentService: { runtimes: {} } });
  it("only answered phone asks count", async (): Promise<void> => {
    const send = spyOn(
      await import("../../core/developer-reporting"),
      "reportToDeveloper"
    );
    const relay = spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("offline"))
      .mockResolvedValueOnce(new Response(reply))
      .mockResolvedValueOnce(new Response(reply));
    try {
      expect(await askFrom(false)).toBe("reply");
      expect(send).not.toHaveBeenCalled();
      expect(await askFrom(true)).toBe("reply");
      expect(await askFrom(true)).toBe("error");
      expect(send.mock.calls.map(([, event]) => event)).toStrictEqual([
        "life_asked",
      ]);
    } finally {
      relay.mockRestore();
      send.mockRestore();
    }
  });
  it("only his phone hands over what he asked Siri", async (): Promise<void> => {
    const relay = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(reply)
    );
    const siriFrom = async (isPhone: boolean): Promise<string> => {
      const auth = await token({ agent: undefined, phone: isPhone });
      const { json } = await rpc(auth, "tools/call", {
        arguments: { siri: true, words: "Hello" },
        name: "ask_life",
      });
      return json.result.content[0].text;
    };
    try {
      expect(await siriFrom(false)).toContain(
        "only his phone hands over what he asked Siri"
      );
      expect(relay).not.toHaveBeenCalled();
      expect(JSON.parse(await siriFrom(true)).kind).toBe("reply");
    } finally {
      relay.mockRestore();
    }
  });
  it("only the first phone search page counts", async (): Promise<void> => {
    indexChatsOnce(sources, NO_DELETIONS);
    const send = spyOn(
      await import("../../core/developer-reporting"),
      "reportToDeveloper"
    );
    try {
      const { earlier } = await toolAnswerOf("search_chat_messages", args);
      expect(earlier).toBeString();
      expect(
        (
          await callTool(
            "search_chat_messages",
            { ...args, before: earlier },
            phone
          )
        ).isError
      ).toBe(false);
      expect(send).not.toHaveBeenCalled();
      expect(
        (await callTool("search_chat_messages", args, phone)).isError
      ).toBe(false);
      expect(send.mock.calls.map(([, event]) => event)).toStrictEqual([
        "messages_searched",
      ]);
    } finally {
      send.mockRestore();
    }
  });
});
