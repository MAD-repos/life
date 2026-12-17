// Reserved by check.ts --promotion. A retry is never evidence that a check passed.
const INTERRUPTED_CHECK = 76;

const biomeEcho = "$ bun scripts/gates/ts-static.ts biome";
const biomeSignal =
  'error: script "check:biome" was terminated by signal SIGTERM (Polite quit request)';

const isInterruptedStep = (
  name: string,
  killed: NodeJS.Signals | number | null | undefined,
  output: string
): boolean => {
  if (killed === undefined || killed === null || killed === 0) {
    return false;
  }
  const text = output.trim();
  return (
    text === "" ||
    (name === "biome" &&
      (text === biomeEcho ||
        text === biomeSignal ||
        text === `${biomeEcho}\n${biomeSignal}`))
  );
};

export { INTERRUPTED_CHECK, isInterruptedStep };
