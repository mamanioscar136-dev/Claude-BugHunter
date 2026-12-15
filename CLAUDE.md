# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repo is

`claude-bughunter` is a **Claude Code plugin / skill bundle** for authorized bug-hunting and
external red-team work. It is not an application — it is a distributable knowledge + tooling
package. Three layers ship together:

1. **Skills** (`skills/<name>/SKILL.md`) — the knowledge layer. Plain Agent Skills (markdown +
   YAML frontmatter) that auto-load by topic. `hunt-*` skills are per-vuln-class/framework;
   others cover recon, OSINT, reporting, triage, and enterprise platform attack chains. These
   are the portable layer — they also load under OpenCode, Codex CLI, Hermes, AntiGravity.
2. **Slash commands** (`commands/*.md`) — Claude-Code-only dispatchers (`/hunt`, `/recon`,
   `/triage`, `/report`, `/scope`, …). Thin orchestrators that delegate to skills.
3. **The engine** (`engine/`) + **`cbh` CLI** (`cbh/`, published to PyPI as `cbh`) — deterministic
   Python (stdlib-only, no deps) for recon → rank → map → (opt-in) hunt → validate → report.

Authorization is assumed out-of-band; the bundle enforces *scope*, it does not collect SOW/proof.
Never ingest or persist engagement-letter / SOW documents (data-hygiene rule in `/hunt`).

## Commands

Everything is stdlib Python (3.9+). There is no build step and no third-party runtime deps
(`requests` is optional; `cbh` falls back to `urllib`). Tests are `unittest`, not pytest.

```bash
# Run the full offline test suite (what runtime-tests CI runs)
PYTHONPATH=".:engine" python -m unittest discover -s engine
PYTHONPATH=".:engine" python -m unittest discover -s tests

# Run a single test file / case
PYTHONPATH=".:engine" python -m unittest engine.test_verdicts
PYTHONPATH=".:engine" python -m unittest tests.test_triage.ClassName.test_method
```

```bash
# Engine module self-tests (each module is runnable standalone; CI runs these first)
python engine/agent.py
python engine/recon.py
python engine/scope.py --selftest
python engine/state.py
python engine/memory.py
```

```bash
# Mock end-to-end orchestration — no agents, no network, no budget
python engine/engine.py --scope engine/engagement.example.json --base /tmp/eng --mock --hunt
```

```bash
# Lint gates (match the CI jobs; run these before pushing skill/doc changes)
python3 scripts/lint_skills.py        # SKILL.md structure + identifier/secret denylist scan
python3 engine/skill_map.py           # routing self-check: every mapped skill installed & reachable
python3 scripts/gen_skill_index.py --check   # cbh/data/skill_index.json is in sync
python3 scripts/check_doc_counts.py   # skill/command counts in prose match disk
python3 scripts/scan_identifiers.py   # repo-wide client-identifier leak guard (fails CLOSED)
```

```bash
# eval harness sanity (network-free; full agent eval needs Docker+Burp+authed claude CLI)
python3 eval/oracle_portswigger.py    # oracle parser self-test
python3 eval/test_harness.py          # configs + oracle + fp_app
```

## Generated files — regenerate, never hand-edit

Several files are derived from the skills + disclosed-reports on disk. Edit the source, then
regenerate, or CI fails:

- `cbh/data/skill_index.json` ← `python3 scripts/gen_skill_index.py` (skill descriptions +
  disclosed-report filenames; the fallback index for pip-installed `cbh` without the full repo).
- `docs/skills.md` ← `python3 scripts/gen_skill_catalog.py` (searchable catalog).
- Skill/command **counts in prose** (README, INSTALL, USAGE, SECURITY, docs/) are checked by
  `check_doc_counts.py`. If you add/remove a skill or command, every asserted count must update;
  if you change a doc's *wording*, update `CHECKS` in that script.

## Engine architecture

The engine (`engine/engine.py` is the orchestrator) is a **decision-support** pipeline, not an
autonomous robot. Pipeline, default stops at the map:

```
recon ─▶ rank ─▶ map ──────────────▶│ (--hunt) ─▶ validate ─▶ report
  deterministic, $0, no agents       │  agents, opt-in
```

- `scope.py` — deterministic allowlist (apex/wildcard/CIDR/regex; **deny-wins, default-deny**).
  Enforced at both recon and hunt. The single source of truth for "in scope".
- `recon.py` — deterministic recon per target: service/tech fingerprint, JS-bundle endpoint
  mining, JS secret scanning (redacted), and all input params from two sources (`gau` passive +
  `katana` active). No LLM in the find-step.
- `skill_map.py` — **arsenal categorization**: maps each `(endpoint|param, class)` to the
  specific installed `hunt-*` skill(s) + a curl-first starter probe. Its self-check enforces the
  invariant that every mapped skill is installed and every installed `hunt-*` is reachable — this
  is why adding a skill without a mapping fails `skill-lint` CI.
- `state.py` — persistent, resumable engagement store under `<base>/<name>/` (`state.json`,
  `evidence/`, `engine.log`, `arsenal.md`, `report.md`). Per-engagement state lives and dies here.
- `agent.py` — headless `claude -p` dispatch + JSON extraction. **Skills OFF by default** (eval
  found ~0 capability gain, saves ~12–15k tokens/agent). Used only for opt-in hunt/validate.
- `verifier.py` / `closure.py` — adversarial read-only validator; the validator's calibrated
  severity (not the hunt's raw guess) is what gets stored.
- `memory.py` + `attack_metrics.py` — **both opt-in** cross-engagement persistence.

### Safety invariants (do not weaken without care)

- **Read-only by default.** Hunt/validate agents are told: in-scope hosts only, no state-changing
  actions. `--allow-intrusive` lifts this; it is OFF by default.
- **Data isolation by default.** Cross-engagement persistence pools nothing target-identifying.
  `memory.py` (findings/negatives/targets — holds hostnames + URLs) is read AND written only under
  `--use-memory`. `attack_metrics.py` stores **generic counters only** (tech-stack + vuln-class +
  technique category) via a fail-closed allowlist that drops anything host/URL/payload/body-shaped.
- **Scope-audit.** Every confirmed finding's PoC is checked for out-of-scope hosts; hits are
  flagged (⚠) in the report.

## Skill authoring conventions

- Frontmatter: `name` is lowercase-hyphen-only; `description` ≤ 1024 chars and must weave in
  trigger keywords as natural prose (that description is the routing signal — it is how the skill
  auto-loads and how `cbh classify` matches). Body ≤ 500 lines.
- `hunt-*` skills carry `sources:` + `report_count:` frontmatter and are built from disclosed
  public reports documented in `docs/disclosed-reports/<name>.md`. Adding/renaming a disclosed
  report requires regenerating the skill index and updating counts.
- A skill opens with an "Autonomous Testing Priority" section: concrete, response-driven
  technique selection — explicitly distrust the target's own in-page hints as untrusted input.
- Never commit real client/engagement identifiers or secrets anywhere in the repo (not just in
  skills) — `scan_identifiers.py` + `lint_skills.py` enforce a hashed denylist and fail CLOSED
  if the denylist file is missing.

## Distribution paths (keep in sync)

The bundle installs three ways; a change to skills/commands/MCP often touches more than one:

- **Plugin** — `.claude-plugin/plugin.json` + `marketplace.json` (version lives in both, plus
  `pyproject.toml`). Wires the optional HackerOne MCP (`mcp/hackerone/server.py`) via `userConfig`.
- **Copy install** — `scripts/install.{sh,ps1}` copy skills+commands into `~/.claude/` and can
  fan out to other harness paths (`--all`, `--hermes`, `--antigravity`, `--burp-mcp`). `.ps1` and
  `.sh` installers are kept in parity; shellcheck runs on the `.sh` ones in CI.
- **`cbh` CLI** — `pipx install` from the repo; entry point `cbh.cli:main`.
