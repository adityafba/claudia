export function runCli(command: string, args: string[], input: string, options?: {
  cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number; maxOutput?: number; signal?: AbortSignal;
}): Promise<string>;
