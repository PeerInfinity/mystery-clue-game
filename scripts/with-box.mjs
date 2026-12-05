// Runs a command while holding the machine's box lock (the user's rule of 2026-12-04: at most one browser-heavy job
// on this machine at a time). The lock is the Archipelago-CC tree's (`scripts/procgen/boxLock.js`,
// `~/.cache/seedling-box/lock.json`); where that tree is not beside this one (CI, another machine) the command runs
// straight. Queues for up to BOX_WAIT seconds (default an hour).
//   node scripts/with-box.mjs <name> -- <command> [args...]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = process.argv.indexOf('--');
if (at < 3 || at === process.argv.length - 1) { console.error('usage: with-box.mjs <name> -- <command> [args...]'); process.exit(2); }
const name = process.argv.slice(2, at).join(' '), [cmd, ...args] = process.argv.slice(at + 1);
const lib = process.env.BOX_LOCK_LIB ?? path.join(os.homedir(), 'CC/Archipelago-CC/scripts/procgen/boxLock.js');
let env = process.env;
if (fs.existsSync(lib)) {
    const { takeBoxLock, BOX_LOCK_TOKEN_ENV } = await import(lib);
    const got = takeBoxLock({ name, kind: 'browser', repo: ROOT, waitSec: Number(process.env.BOX_WAIT ?? 3600) });
    env = { ...process.env, [BOX_LOCK_TOKEN_ENV]: got.token };
}
const child = spawn(cmd, args, { stdio: 'inherit', env });
child.on('exit', (code, signal) => process.exit(signal ? 1 : code ?? 1));
