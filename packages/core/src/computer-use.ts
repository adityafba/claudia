/** Built-in Claude Code MCP, verified against official docs and local 2.1.346 binary.
 * Individual tool names are intentionally not enumerated; see docs/12-sesi-interaktif.md.
 */
export const COMPUTER_USE_SERVER = "computer-use";
export const COMPUTER_USE_TOOLS = [`mcp__${COMPUTER_USE_SERVER}`, `mcp__${COMPUTER_USE_SERVER}__*`] as const;
/** Conservative compatibility floor: CLI also honors Desktop's denied apps from this version. */
export const COMPUTER_USE_MIN_VERSION = [2, 1, 339] as const;

export function supportsComputerUse(version: string): boolean {
  const m = version.match(/\b(\d+)\.(\d+)\.(\d+)\b/);
  if (!m) return false;
  for (let i = 0; i < 3; i++) {
    const actual = Number(m[i + 1]);
    if (actual !== COMPUTER_USE_MIN_VERSION[i]) return actual > COMPUTER_USE_MIN_VERSION[i]!;
  }
  return true;
}
