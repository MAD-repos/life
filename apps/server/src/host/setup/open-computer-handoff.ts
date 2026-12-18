import { notDone } from "../../core/refused";
import type { ComputerHandoffAction } from "../../memory/asks/computer-handoff";
import { readComputerHandoff } from "../../memory/asks/computer-handoff";
import { hostPlatform } from "../platform/host-platform";
import {
  showAccessStepOnMac,
  startMessagesAutomationCheck,
} from "./mac-access";
import { macStepsOf } from "./mac-steps";

/**
 * Runs a handed-off step's action ONLY when the owner explicitly clicks it inside Life's menu bar on his computer
 * (`POST /status/handoffs/open` on Mac, or a tray click on Windows). Never called on a phone tap.
 */
export async function openComputerHandoffAction(
  id: string,
  {
    openAccess = showAccessStepOnMac,
    checkMessages = startMessagesAutomationCheck,
  } = {}
): Promise<{ id: string; opened: ComputerHandoffAction["kind"] }> {
  const handoff = readComputerHandoff(id);
  if (!handoff) {
    throw notDone(`no menu-bar step \`${id}\`.`);
  }
  const { action } = handoff;
  switch (action.kind) {
    case "access":
      await openAccess(action.check, action.status);
      return { id, opened: "access" };
    case "messages-automation":
      await checkMessages();
      return { id, opened: "messages-automation" };
    case "setup-page": {
      const step = macStepsOf().find((s) => s.page === action.page);
      if (step !== undefined) {
        await hostPlatform.openSetup(step);
      }
      return { id, opened: "setup-page" };
    }
    case "network-sign-in":
    case "none":
      return { id, opened: action.kind };
    default:
      return { id, opened: "none" };
  }
}
