import prompts from 'prompts';
import { rm } from 'node:fs/promises';
import { removeDir, exists } from './fsops.mjs';
import {
  PLATFORMS,
  AI_TYPES,
  isValidAI,
  resolveSkillDir,
  expandTargets,
} from './platforms.mjs';
import { configPath } from './opencode-config.mjs';
import { removeProjectRules, supportsRules } from './project-rules.mjs';
import { removed, warn, error, heading } from './logue.mjs';

export async function uninstall(opts = {}) {
  const ai = opts.ai;
  if (ai && !isValidAI(ai)) {
    error(`Unknown --ai "${ai}". Valid: ${AI_TYPES.join(', ')}, all`);
    process.exit(1);
  }

  const global = !!opts.global;
  const scan = ai ? expandTargets(ai) : AI_TYPES;

  const present = [];
  for (const t of scan) {
    const dest = resolveSkillDir(t, { global });
    if (await exists(dest)) present.push({ t, dest });
  }

  // The opencode tier map sits beside the skill folder; remove it with the skill.
  const tierMap = configPath({ global });
  const removeTierMap = present.some(({ t }) => t === 'opencode') && (await exists(tierMap));

  if (!present.length) {
    warn(`No BuddyX install found${global ? ' (global scope)' : ' in this project'}.`);
    return;
  }

  heading('Found:');
  for (const { t, dest } of present) console.log(`  • ${PLATFORMS[t].label}: ${dest}`);
  if (removeTierMap) console.log(`  • opencode model tiers: ${tierMap}`);
  if (!global && present.some(({ t }) => supportsRules(t) || t === 'claude')) {
    console.log('  • the BuddyX rules block / enforce hook, if present (the rest of those files is kept)');
  }

  const confirm = await prompts({
    type: 'confirm',
    name: 'ok',
    message: `Remove ${present.length} install(s)?`,
    initial: false,
  });
  if (!confirm.ok) {
    warn('Cancelled.');
    return;
  }

  heading('Removed:');
  for (const { t, dest } of present) {
    await removeDir(dest);
    removed(`${PLATFORMS[t].label}: ${dest}`);
  }
  if (removeTierMap) {
    await rm(tierMap, { force: true });
    removed(`opencode model tiers: ${tierMap}`);
  }
  if (!global) {
    const gone = present.map(({ t }) => t);
    const remaining = [];
    for (const t of AI_TYPES) {
      if (!gone.includes(t) && (await exists(resolveSkillDir(t, { global })))) remaining.push(t);
    }
    await removeProjectRules(gone, remaining, { removed, warn });
  }
  console.log('\nBuddyX uninstalled.');
}
