import { z } from "zod";

/** A web search provider, by the name his `agentService.webSearch` gives it (`web-search/backend.ts`). */
export const WebSearchProviderName = z.enum([
  "brave",
  "perplexity-search",
  "serpapi",
  "serper",
  "tavily",
]);

export type WebSearchProviderName = z.infer<typeof WebSearchProviderName>;
