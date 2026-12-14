import { realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** True inside the Electron app, in the GUI process and in the daemon/MCP processes it spawns as Node. */
export const IN_ELECTRON = Boolean(process.versions.electron);

/** The CLI entry point (dist/index.js, or src/index.ts under tsx). */
export const ENTRY = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? '../index.ts' : '../index.js', import.meta.url));

/** Project root (holds package.json); the Electron app path in dev. */
export const APP_ROOT = dirname(dirname(ENTRY));

export interface Launch {
  command: string;
  args: string[];
  env: Record<string, string>;
}

/**
 * How to run the CLI entry as plain Node from this process.
 * In the packaged app there is no separate Node: the app binary itself runs as Node with ELECTRON_RUN_AS_NODE.
 */
export function nodeLaunch(...cliArgs: string[]): Launch {
  if (IN_ELECTRON) return { command: process.execPath, args: [ENTRY, ...cliArgs], env: { ELECTRON_RUN_AS_NODE: '1' } };
  // Keep loaders such as tsx (in execArgv) so dev runs work too.
  return { command: stableNodePath(), args: [...process.execArgv, ENTRY, ...cliArgs], env: {} };
}

/**
 * process.execPath is the resolved binary, e.g. /opt/homebrew/Cellar/node/26.11.1_1/bin/node with Homebrew,
 * which disappears on the next upgrade. Prefer a stable symlink that points to the same binary.
 */
function stableNodePath(): string {
  const real = realpathSync(process.execPath);
  for (const candidate of ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']) {
    try {
      if (realpathSync(candidate) === real) return candidate;
    } catch {}
  }
  return process.execPath;
}
