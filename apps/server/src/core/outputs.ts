import { TEST } from "./paths";
import { isOwnLife, permissionsHelperPath } from "./platform";
import {
  isAgentServiceOn,
  isBackupOn,
  isConnectorOn,
  settings,
} from "./settings";

/**
 * Whether the agent service may run: never on a real install until its live admission (the T3 cutover's switch-on step
 * removes this); as saved in a test or a second Life on made-up data (`isOwnLife` false: a demo, a synthetic proof).
 */
export const agentServiceOnOf = (
  s: Parameters<typeof isAgentServiceOn>[0],
  isAdmitted: boolean
): boolean => isAdmitted && isAgentServiceOn(s);

// The outputs Life can turn on or off (docs/tasks.md), one entry each: what he calls it and its
// switch, read from settings here. Off, an output does nothing and says so (`off`); its own module does the work and
// reads the rest of its settings.
export const OUTPUTS = {
  /** The appointments in his calendar, unconfirmed until an agent confirms them with him (`host/outputs/appointments-calendar.ts`). */
  appointmentsCalendar: {
    label: "Appointments",
    on: () => Boolean(settings().appointmentsCalendar),
  },
  /** The daily restic snapshot (`backup.ts`). */
  backup: { label: "Backup", on: () => isBackupOn(settings()) },
  /** The connector, its OAuth issuer and the Mac link (`server.ts`): on unless paused. */
  connector: { label: "Connector", on: () => isConnectorOn(settings()) },
  /**
   * The agent service, which starts and wakes his registered agents (`apps/server/src/agent-service/`). Off on a real
   * install whatever the saved preference says until the T3 cutover's live admission (`plan/2026-12-18-t3-cutover.md`):
   * no host launches it and every reader takes its off path. The preference itself is kept for that step. Tests and a
   * second Life on made-up data drive it.
   */
  agentService: {
    label: "Run agents",
    on: () => agentServiceOnOf(settings(), TEST || !isOwnLife()),
  },
  /** The episodes on a calendar: Google's through `gog` with an account, else an Apple one through the app's EventKit tool (`host/outputs/past-calendar.ts`). */
  pastCalendar: {
    label: "Past calendar",
    on: () => {
      const { pastCalendar } = settings();
      return Boolean(
        pastCalendar && (pastCalendar.account || permissionsHelperPath())
      );
    },
  },
  /** His to-do list, one backend (Reminders or Google Tasks), acted on at his request (`apps/server/src/todo-list/`): off, nothing touches it. */
  todoList: { label: "To-do list", on: () => Boolean(settings().todoList) },
} satisfies Record<string, { label: string; on: () => boolean }>;

type Output = keyof typeof OUTPUTS;

export const isOn = (output: Output) => OUTPUTS[output].on();

/** Why an output does nothing now, when it is off. */
export const off = (output: Output) =>
  isOn(output)
    ? undefined
    : `${OUTPUTS[output].label} is off (settings: ${output})`;
