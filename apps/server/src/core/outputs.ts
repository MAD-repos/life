import { TEST } from "./paths";
import { permissionsHelperPath } from "./platform";
import {
  isAgentServiceOn,
  isBackupOn,
  isConnectorOn,
  settings,
} from "./settings";

/** Whether the agent service may run: never on a real install until agents run on T3 (P1.5 removes this), as saved in a test. */
export const agentServiceOnOf = (
  s: Parameters<typeof isAgentServiceOn>[0],
  isTest: boolean
): boolean => isTest && isAgentServiceOn(s);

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
   * The agent service, which starts and wakes his registered agents (`apps/server/src/agent-service/`). Off whatever the
   * saved preference says until agents run on T3 (plan/2026-12-18-t3-cutover.md, P0.1 to P1.5): no host launches it and
   * every reader takes its off path. The preference itself is kept for P1.5. Tests still drive the kept agent service.
   */
  agentService: {
    label: "Run agents",
    on: () => agentServiceOnOf(settings(), TEST),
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
