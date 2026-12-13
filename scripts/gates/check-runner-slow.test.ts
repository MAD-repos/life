import { verifySignal } from "./check-runner-signal-fixture";

verifySignal([process.execPath, "--no-env-file"], "slow-sigterm");
