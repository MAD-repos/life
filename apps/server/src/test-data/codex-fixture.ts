import "./only-in-tests";
import { isMac, WINDOWS } from "../core/platform";

/**
 * Path to the pinned native test fixture.
 */
function codexPath(
  platform: NodeJS.Platform,
  arch: string = process.arch
): string {
  const name = arch === "arm64" ? "aarch64" : "x86_64";
  const systems: Partial<Record<NodeJS.Platform, string>> = {
    linux: "unknown-linux-musl",
    win32: "pc-windows-msvc",
  };
  const system = systems[platform] ?? "apple-darwin";
  const exe = platform === "win32" ? "codex.exe" : "codex";
  const pkg = `codex-${platform}-${arch}`;
  return `node_modules/@openai/${pkg}/vendor/${name}-${system}/bin/${exe}`;
}
/** Native Codex fixture for this system. */
const unix = isMac ? "darwin" : "linux";
export const CODEX = codexPath(WINDOWS ? "win32" : unix);
