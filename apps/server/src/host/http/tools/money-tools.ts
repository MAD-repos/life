import { z } from "zod";
import { readPaymentDays } from "../../../memory/reads/payments-read";
import { payments } from "../../../payments/backend";
import { readModelSpending } from "../../outputs/spending-read";
import { connectorTool, Day } from "../mcp-tool";

// The connector's money: his payments, only while they are on (`payments()`: off, the connector offers no such tool),
// and Life's model spending (decision 83), his token only: metadata only (amounts, tokens, providers, kinds, the names
// of his agents and matters).

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const MONEY_TOOLS = [
  connectorTool({
    access: "read",
    input: z.object({
      episode: z.string().optional().describe("An ep_ id"),
      from: Day.describe("Earliest day"),
      to: Day.optional().describe("Last day, included (default: `from`)"),
      who: z.string().optional().describe("A name, alias or handle"),
    }),
    isOffered: () => Boolean(payments()),
    name: "read_payments",
    run: (a) => readPaymentDays(a),
    says: "His payments (bank and wallet, as his money app counts them) from `from` to `to`, each placed in his day: when, how much, to whom, its category, where he was and the episode it happened in (a bank that gives only the day: no time, place or episode). Then what was paid per category, what each episode cost him, and, per person, the whole of what was paid in the episodes they were in. `who` or `episode` narrows it. To know what an unrecognised payment was, read where he was and the episode.",
    surfaces: ["connector", "reads"],
  }),
  connectorTool({
    access: "read",
    input: z.object({ month: z.string().regex(MONTH).optional() }),
    isHisOnly: true,
    name: "read_model_spending",
    run: ({ month }) => readModelSpending(month),
    says: [
      "What Life costs, for his app, not questions about his life (JSON), in one `month` (default his current one): `meteredUsageCost` dollars and `estimatedListPriceCost` plan tokens at list price, two bases never added; by day, provider, kind and top matters. Fails when a day or the agent service can't be read.",
      [
        'What Life costs, for his app, not for questions about his life (JSON), in one month (`month` "YYYY-MM", default his current one). Two bases, never added: `meteredUsageCost`, dollars a provider charged (OpenRouter, allmodels, historical speech charges; the Mac\'s describer, speech service and Apple\'s model at $0), and `estimatedListPriceCost`, his Claude and Codex plans\' tokens at list price, not metered. An amount: `amount`, `currency` "USD", `basis`. `today` (his day so far) and `month`:',
        "metered usage; `days`: each day held (the current month: the 1st to today), its `meteredUsageCost`; `byProvider`: `provider`, `meteredUsageCost` or `estimatedListPriceCost`, `tokens`, `hasCompleteCostData` (false: one of its spends came without its amount; known amounts still count as a floor); `byKind` (`night`, `daytime`, `agents` (their models), `web_search` (their web searches), `apify` (their Apify runs), `voice`): `meteredUsageCost` (the agents: `estimatedListPriceCost`, and `meteredUsageCost` for those on pi when any), `tokens`; `unsettled`: Voice work",
        "not settled when its day was written, not counted (the month a floor); `topMatters` (`id`, `matter` its name; each turn stays with the matter recorded when it began, unknown matters count only toward overall totals): at most 5 by tokens, `tokens`, `estimatedListPriceCost`, `meteredUsageCost` (on pi, when any) and `hasCompleteCostData`; `observedAt`. Fails when a day or the agent service can't be read.",
      ].join(" "),
    ],
    surfaces: ["connector"],
  }),
];
