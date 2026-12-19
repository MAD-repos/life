# A turn's delegated spend

Agent service store step `turn-delegated-usd` (`STORE_VERSION` 17) adds `turn.delegated_usd`: the dollars, at each child's own provider and model prices, of the T3 tasks the turn's run delegated. Additive: every existing turn keeps its row and reads null (no delegated spend). Day totals (`spendOfTurn`, `turnsEndedIn`) and an assignment's spending stop (`assignmentSpendOf`) add it to the turn's own.
