# Retired runtimes' store leftovers

Agent service store step `drop-retired-runtimes` (`STORE_VERSION` 12, the owner's yes of 18 Dec 2026) backs up the store, deletes the deleted Claude and pi drivers' `runtime_block` rows and drops `turn.search_usd`, which only pi wrote. Every turn keeps its row and its other columns; an open turn is left as it was. Spending stops counting pi's web searches; days already recorded keep their `web_search` rows.
