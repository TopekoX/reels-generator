/** Runs a program with a time limit. Injected into adapters so tests can fake it. */
import { execFile } from "node:child_process";

export type Runner = (command: string, args: string[], options: { cwd: string; env?: NodeJS.ProcessEnv; timeoutMs: number }) => Promise<{ stdout: string; stderr: string }>;

export const runProcess: Runner = (command, args, { cwd, env, timeoutMs }) =>
  new Promise((resolve, reject) => {
    execFile(command, args, { cwd, env, timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return resolve({ stdout, stderr });
      const killed = (error as { killed?: boolean }).killed;
      const tail = `${stderr || stdout || error.message}`.trim().split("\n").slice(-12).join("\n");
      reject(new Error(killed ? `proses dihentikan setelah ${Math.round(timeoutMs / 1000)} detik: ${command} ${args[0] ?? ""}` : tail));
    });
  });
