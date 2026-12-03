# Delegation Protocol

How BuddyX turns a routing decision into executed work. Read this before delegating.

## 1. Decide the delegation mode

| Harness capability | Mode | How |
|---|---|---|
| Supports programmatic sub-agents (Claude Code, etc.) | **Real sub-agent** | Agent/Task tool with `subagent_type: <name>` |
| No sub-agent support, or agent file has no frontmatter | **Inline role** | Read the agent file, adopt its role in the current context |

Prefer **real sub-agent** whenever available — it isolates the specialist's context
(BuddyX's window stays clean), scopes tools to least privilege, and unlocks parallelism.

## 2. Classify the subtasks: parallel vs sequential

Before invoking anything, decompose the command into subtasks and mark each edge:

- **Independent** → run **concurrently**. Launch multiple sub-agents in a single turn
  (multiple Agent calls in one message) so they execute at the same time.
- **Dependent** (B needs A's output) → run **sequentially**, passing A's result into B.

> Example — `create <module>`: `backend-architect` (API skeleton), `db-migration`
> (schema), and `testing` (test scaffolding) can start **in parallel**; wiring the
> pieces together and the **verify gate** run **after** they join.

Default to parallel for independent work — sequential-by-habit is the most common way an
orchestrator wastes wall-clock. **Exception — opencode with `parallel: false`** (its
default, for local model servers): run them one at a time in dependency order
(`opencode.md`).

## 3. Delegate with a tight brief

Each sub-agent invocation must carry:
- **Goal** — the one outcome this agent owns.
- **Context** — relevant files/paths, conventions, and the parent task it serves.
- **Constraints** — what not to touch, style/security rules, acceptance criteria.
- **Return contract** — what to hand back (a diff summary, a file list, a verdict).
- **Model** — the agent's frontmatter `model:` is the default. Pass `model` on the call
  only to override it for this subtask (e.g. `opus` for a design-heavy piece, `haiku` for a
  pure lookup). Pick per subtask, not per command — see `model-tiers.md`.

Do **not** dump BuddyX's whole conversation into the sub-agent. Give it the slice it needs.

## 4. Join results

- Collect each sub-agent's return value. If any failed, apply the recovery policy below.
- Reconcile overlaps (two agents touching the same file) before proceeding.
- Only then move to the **verify** step.

## 5. Recovery policy (partial failure is normal)

1. **Retry once** if the failure looks transient (tool error, timeout) — same tier.
   If the failure is a **reasoning** failure (wrong, incomplete, low-confidence output, or
   rejected by the verify gate), retry once **one tier up** instead (`model-tiers.md`) —
   up to `opus`. Going to `fable` needs the user's go-ahead. On opencode there's no
   per-call model: follow the escalation rules in `opencode.md` instead.
2. **Fall back** to an alternate agent, or handle inline, if retry fails.
3. **On multi-agent partial failure**, do not silently drop the branch: report which
   subtask failed, what completed, and offer options (retry / skip / hand to user).
4. Never declare the command done while a required subtask is unresolved.

### Stuck twice → get a second opinion

**Stuck twice** = the **same** failure comes back after one fix attempt: the same error
message, the same failing assertion, or the verify gate rejecting the same issue. A
*new* error is progress, not stuck. Count attempts across whoever made them: BuddyX
inline, a sub-agent, or its one-tier escalation retry.

Two misses on the same failure usually mean the theory is wrong (e.g. the fixture is bad,
not the code), so a third try on that theory wastes time and tokens. Instead:

1. **Stop.** Don't attempt a third fix on the same theory.
2. **Consult an advisor:** a sub-agent on `opus` (deep tier), **read-only** (`Read`,
   `Grep`, `Glob`; no edit or shell tools). It diagnoses, it doesn't fix. This is
   the one exception to "give it only a slice": hand it the **full failure history**:
   - the goal and acceptance criteria,
   - the exact error output from both failures,
   - what each attempt changed (diff summary) and why,
   - the files touched, plus related setup (tests, fixtures, factories, config, migrations).

   Ask for: the likely root cause, where to look, and one recommended fix, with no code edits.
3. **Apply the advice** at the normal tier (the builder agent, or BuddyX inline), then
   re-run the same check.
4. **Same failure a third time → stop and hand it to the user** with the failure
   history and the advisor's diagnosis. Offer `fable` per `model-tiers.md` if it's a hard
   design/debugging problem. Never loop.
5. **Report it:** `advisor (real sub-agent · opus) — stuck twice on <failure>; advised <fix>`.

Even when the session or the failing agent already runs on `opus`, still consult: a
fresh context that sees the whole history is the point, not only the bigger model.
**Inline-role mode** (no sub-agents): re-read the full failure history from scratch,
list your assumptions, and check the test setup and data before the code.
**opencode:** use an agent on the deep tier if one is mapped, otherwise a read-only
sub-agent on the inherited model (`opencode.md`).

## 6. Inline-role degradation (non-Claude harnesses)

When you can't spawn a sub-agent:
- Read the target agent file. Announce: "Acting as **<agent>** for this step."
- Follow its instructions faithfully, then explicitly exit the role.
- You lose isolation and parallelism — sequence the work and keep BuddyX's summary tight
  so context doesn't bloat.

## Anti-patterns

- Reading an agent file and calling that "delegation" when the harness could have spawned
  a real sub-agent.
- Running independent agents one-by-one.
- Passing an agent no acceptance criteria, then trusting its output without a verify gate.
- Letting a failed sub-agent vanish from the final report.
- A third fix attempt on the same failure without consulting the advisor (stuck twice).
- Spawning every sub-agent on the top model — or leaving `model:` unset so they all
  inherit it. Right-size per subtask and escalate only on failure.
