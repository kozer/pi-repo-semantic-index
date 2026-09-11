# repo-semantic-index

A pi extension that keeps a **durable, project-scoped semantic index** of what your files and folders do — so the agent can orient itself before broad or unfamiliar work instead of rediscovering responsibilities every session.

## The problem

Pi can already navigate structure (pi-lens, Cymbal) and search semantically (pi-zvec-grep), but it has no durable record of *what each file is responsible for*. So the agent re-derives it — or worse, works from a summary that silently went stale three edits ago.

## What this does

Maintains `.pi/repo-summary/index.json` in each project: deterministic structural records plus model-authored summaries, each **bound to a content hash**. When a file changes, its summary is marked stale rather than presented as current.

- **File summaries** are observations — responsibility, boundary, safe-use notes.
- **Folder summaries** are reflections — bound to their children's hashes.
- **Stale** means the bound hash no longer matches. Stale summaries are surfaced as targets, never as authority.

This adapts blackhole's observer/reflector/dropper pattern to repository contents. Blackhole itself is untouched — its domain is session history, this one's is source structure.

## Install

```bash
pi install /path/to/repo-semantic-index
```

Or wire it into a dotfiles deployer as a directory symlink.

## Usage

| Surface | Purpose |
|---|---|
| `repo_summary` | Return bounded, task-relevant summaries + stale paths + evidence paths. Can refresh structure with no model call. |
| `repo_summary_save` | Persist a summary — **only** if the supplied hash still matches the file. Stale writes are rejected. |
| `/repo-summary` | Command form. |

The extension also injects guidance at `before_agent_start`, telling the agent to use the summary for broad or unfamiliar work and to verify source before editing.

### Typical flow

```
agent: repo_summary({ task: "add caching to the fetch path" })
  → relevant summaries, stale targets, evidence paths

agent: reads the evidence files
agent: repo_summary_save({ path, hash, summary })
```

## Design decisions

- **Hash-bound, not timestamp-bound.** A summary is valid only against the exact content it described.
- **Atomic persistence.** Temp file + rename; a crash never leaves a half-written index.
- **Incremental refresh.** Discover → hash → keep unchanged summaries → mark changed/deleted stale → update folder records.
- **No new runtime dependency.** The extension declares the small Pi API surface it uses locally and ships its own `node:crypto`/`node:fs` type shims, so it has no dependency on the `@earendil-works` packages and imports no private plugin internals.
- **Orientation, not authority.** Tool output is labelled as such. File content remains the source of truth.

## Explicit non-goals

- No automatic full-repository LLM crawl on every session (that would be unbounded model spend).
- No embeddings, background daemon, or vector database.
- No replacement for pi-lens, Cymbal, or zvec search — those remain the structural navigation systems.
- No edits, merges, or workflow orchestration.

What this provides is the durable hash-bound store and the agent-facing seams; the existing model and workflow fill in summaries when a task needs them.

## Ignoring the index

The index is project-local runtime state, never source authority. Add it to your `.gitignore`:

```gitignore
.pi/repo-summary/
```

## Layout

```
repo-semantic-index.ts                 scan, hash, storage, retrieval, tools, session guidance
repo-semantic-index.test.ts            pure + tool-seam regression coverage
repo-semantic-index.node-shims.d.ts    minimal node: type surface (keeps the package dependency-free)
docs/spec.md                           problem statement, domain language, acceptance criteria
docs/structure.json                    canonical structure record
docs/structure.html                    rendered structure view
```

## Test

```bash
npm test
```

## License

MIT
