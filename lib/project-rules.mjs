// Project rules: make BuddyX the first choice in a project that has it installed.
//
// 1. Rules block — a marker-delimited section in the project's instructions file
//    (CLAUDE.md / AGENTS.md / GEMINI.md) telling the assistant to route code work
//    through the buddyx skill. `init` and `update` write or refresh it; `uninstall`
//    removes it. Text outside the markers is never touched.
// 2. Enforce hook (Claude Code only, opt-in via --enforce) — a UserPromptSubmit hook
//    in .claude/settings.json that repeats a one-line reminder on every prompt.
//
// Both are project-scope only: a global install would put them in the user's
// personal ~/.claude files, which BuddyX doesn't edit.

import { promises as fs } from 'node:fs';
import { join, dirname } from 'node:path';
import { exists } from './fsops.mjs';

const START = '<!-- buddyx:start';
const END = '<!-- buddyx:end -->';

/** Which instructions file each harness reads at the project root. */
const RULES_FILE = {
  claude: ['CLAUDE.md', join('.claude', 'CLAUDE.md')],
  opencode: ['AGENTS.md'],
  codex: ['AGENTS.md'],
  factory: ['AGENTS.md'],
  gemini: ['GEMINI.md'],
};

export function supportsRules(ai) {
  return ai in RULES_FILE;
}

export const RULES_BLOCK = [
  `${START} — managed by \`buddyx init\` / \`buddyx update\`; edits inside are overwritten -->`,
  '## BuddyX first',
  '',
  'This project has the **BuddyX** skill installed. For any task that creates, changes,',
  'refactors, tests, documents or reviews code, invoke the `buddyx` skill first and let it',
  'plan, route to the project\'s sub-agents and run the verify gate. Other installed skills',
  '(e.g. stack conventions) still apply — BuddyX routes work through them, not around them.',
  '',
  'Answer quick questions, explanations and one-line fixes directly, without BuddyX. If the',
  'user says "without buddyx" or "skip buddyx", don\'t use it for that request.',
  END,
].join('\n');

/** Resolve the instructions file for a harness: an existing candidate, else the first. */
export async function rulesPath(ai, cwd = process.cwd()) {
  const candidates = RULES_FILE[ai];
  for (const rel of candidates) {
    const p = join(cwd, rel);
    if (await exists(p)) return p;
  }
  return join(cwd, candidates[0]);
}

function findBlock(text) {
  const s = text.indexOf(START);
  if (s < 0) return null;
  const e = text.indexOf(END, s);
  if (e < 0) return null;
  return { s, e: e + END.length };
}

/**
 * Write or refresh the rules block in `file`.
 * Returns 'created' | 'added' | 'updated' | 'unchanged'.
 */
export async function upsertRules(file) {
  const had = await exists(file);
  const text = had ? await fs.readFile(file, 'utf8') : '';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const block = RULES_BLOCK.replace(/\n/g, eol);

  let next;
  let action;
  const found = findBlock(text);
  if (found) {
    next = text.slice(0, found.s) + block + text.slice(found.e);
    action = next === text ? 'unchanged' : 'updated';
  } else if (!had || !text.trim()) {
    next = block + eol;
    action = 'created';
  } else {
    const sep = text.endsWith(eol + eol) ? '' : text.endsWith(eol) ? eol : eol + eol;
    next = text + sep + block + eol;
    action = 'added';
  }

  if (action !== 'unchanged') {
    await fs.mkdir(dirname(file), { recursive: true });
    await fs.writeFile(file, next, 'utf8');
  }
  return action;
}

/**
 * Remove the rules block from `file`. Deletes the file only if nothing else is left.
 * Returns 'removed' | 'deleted' | 'absent'.
 */
export async function removeRules(file) {
  if (!(await exists(file))) return 'absent';
  const text = await fs.readFile(file, 'utf8');
  const found = findBlock(text);
  if (!found) return 'absent';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let before = text.slice(0, found.s).replace(/(\r?\n)+$/, '');
  const after = text.slice(found.e).replace(/^(\r?\n)+/, '');
  const next = before && after ? before + eol + eol + after : before || after;
  if (!next.trim()) {
    await fs.rm(file, { force: true });
    return 'deleted';
  }
  await fs.writeFile(file, next.endsWith(eol) ? next : next + eol, 'utf8');
  return 'removed';
}

// ---------- Claude Code enforce hook ----------

const HOOK_MARKER = 'skills/buddyx/hooks/prompt-reminder.mjs';
export const HOOK_COMMAND = `node "$CLAUDE_PROJECT_DIR/.claude/${HOOK_MARKER}"`;

export function settingsPath(cwd = process.cwd()) {
  return join(cwd, '.claude', 'settings.json');
}

async function readSettings(file) {
  if (!(await exists(file))) return {};
  const raw = await fs.readFile(file, 'utf8');
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${file} is not valid JSON; left it unchanged. Fix it and re-run.`);
  }
}

const isOurs = (h) => typeof h?.command === 'string' && h.command.includes(HOOK_MARKER);

export async function hasHook(cwd = process.cwd()) {
  const file = settingsPath(cwd);
  if (!(await exists(file))) return false;
  try {
    const s = await readSettings(file);
    return (s.hooks?.UserPromptSubmit ?? []).some((g) => (g.hooks ?? []).some(isOurs));
  } catch {
    return false;
  }
}

/** Add (or refresh) the hook. Returns 'added' | 'unchanged'. */
export async function addHook(cwd = process.cwd()) {
  const file = settingsPath(cwd);
  const s = await readSettings(file);
  s.hooks ??= {};
  s.hooks.UserPromptSubmit ??= [];
  const groups = s.hooks.UserPromptSubmit;
  const entry = { type: 'command', command: HOOK_COMMAND };

  for (const g of groups) {
    const i = (g.hooks ?? []).findIndex(isOurs);
    if (i >= 0) {
      if (g.hooks[i].command === HOOK_COMMAND) return 'unchanged';
      g.hooks[i] = entry;
      await writeSettings(file, s);
      return 'added';
    }
  }
  groups.push({ hooks: [entry] });
  await writeSettings(file, s);
  return 'added';
}

/** Remove the hook, pruning empty containers. Returns 'removed' | 'absent'. */
export async function removeHook(cwd = process.cwd()) {
  const file = settingsPath(cwd);
  if (!(await exists(file))) return 'absent';
  const s = await readSettings(file);
  const groups = s.hooks?.UserPromptSubmit;
  if (!Array.isArray(groups) || !groups.some((g) => (g.hooks ?? []).some(isOurs))) return 'absent';

  s.hooks.UserPromptSubmit = groups
    .map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((h) => !isOurs(h)) }))
    .filter((g) => g.hooks.length);
  if (!s.hooks.UserPromptSubmit.length) delete s.hooks.UserPromptSubmit;
  if (!Object.keys(s.hooks).length) delete s.hooks;
  await writeSettings(file, s);
  return 'removed';
}

// ---------- the step init / update run ----------

/**
 * Apply rules + hook for the harnesses just installed or updated.
 * opts.rules   — false skips the rules block (--no-rules); otherwise write/refresh it.
 * opts.enforce — true adds the hook, false removes it, undefined keeps an existing one fresh.
 */
export async function applyProjectRules(targets, { global = false, rules, enforce, log }) {
  if (global) {
    if (enforce) log.warn('--enforce is project-scope only; ignored for a --global install.');
    return;
  }

  if (rules !== false) {
    const files = new Map();
    for (const t of targets) if (supportsRules(t)) files.set(await rulesPath(t), t);
    if (files.size) {
      log.heading('Project rules (BuddyX first):');
      for (const file of files.keys()) {
        const action = await upsertRules(file);
        const verb = { created: 'Created', added: 'Added to', updated: 'Updated in', unchanged: 'Up to date in' }[action];
        log.added(`${verb} ${file}`);
      }
    }
    const unsupported = targets.filter((t) => !supportsRules(t));
    if (unsupported.length) {
      log.warn(`  No rules file for: ${unsupported.join(', ')} — invoke /buddyx explicitly there.`);
    }
  }

  const claude = targets.includes('claude');
  if (enforce === true && !claude) {
    log.warn('--enforce only applies to Claude Code; ignored.');
    return;
  }
  if (!claude) return;
  try {
    if (enforce === true || (enforce === undefined && (await hasHook()))) {
      const r = await addHook();
      if (enforce === true || r !== 'unchanged') {
        log.heading('Enforce hook:');
        log.added(`${r === 'unchanged' ? 'Already in' : 'Added to'} ${settingsPath()} (UserPromptSubmit)`);
      }
    } else if (enforce === false) {
      const r = await removeHook();
      log.heading('Enforce hook:');
      if (r === 'removed') log.removed(`Removed from ${settingsPath()}`);
      else log.warn('  Not installed — nothing to remove.');
    }
  } catch (e) {
    log.error(`Enforce hook: ${e.message}`);
    process.exitCode = 1;
  }
}

/** Uninstall: strip rules from files no remaining install uses, and the hook if Claude went. */
export async function removeProjectRules(removedTargets, remainingTargets, log) {
  const keep = new Set();
  for (const t of remainingTargets) if (supportsRules(t)) keep.add(await rulesPath(t));
  const files = new Set();
  for (const t of removedTargets) if (supportsRules(t)) files.add(await rulesPath(t));
  for (const file of files) {
    if (keep.has(file)) continue;
    const r = await removeRules(file);
    if (r === 'removed') log.removed(`BuddyX rules block: ${file}`);
    if (r === 'deleted') log.removed(`${file} (held only the BuddyX rules block)`);
  }
  if (removedTargets.includes('claude')) {
    try {
      if ((await removeHook()) === 'removed') log.removed(`Enforce hook: ${settingsPath()}`);
    } catch (e) {
      log.warn(`Could not remove the enforce hook: ${e.message}`);
    }
  }
}

async function writeSettings(file, s) {
  await fs.mkdir(dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(s, null, 2) + '\n', 'utf8');
}
