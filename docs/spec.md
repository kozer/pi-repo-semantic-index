# Durable repository semantic index

## Problem

Pi can navigate repository structure through pi-lens and Cymbal, and can search semantically through pi-zvec-grep, but it has no durable, project-scoped semantic summary of what files and folders do. The agent repeatedly rediscovers responsibilities and cannot reliably distinguish a current summary from stale context.

## Observed Current Behavior

- The extension is deployed into a Pi agent directory as a tracked symlink, so this project directory is the single source of truth.
- Existing deployed extensions use small TypeScript files with narrow ExtensionAPI types.
- pi-lens and Cymbal provide structural navigation and impact data but do not own semantic per-file/folder summaries.
- pi-blackhole's observer/reflector/dropper pipeline processes Pi session material. It is a useful consolidation pattern but is not a repository index and is not a public arbitrary-document summarization API.

## Desired Behavior

A personal Pi extension maintains a project-local `.pi/repo-summary/index.json` containing deterministic structural records and model-authored semantic summaries. It refreshes structure cheaply, marks summaries stale when file content changes, returns task-relevant summaries to the agent, and accepts a summary only when the saved content hash still matches the file.

The extension should guide the agent to call `repo_summary` before broad or unfamiliar work. The agent can read relevant files and persist concise summaries with `repo_summary_save`. Folder summaries are consolidated records, not a substitute for current source evidence.

The observer/reflector/dropper idea is adapted as follows: file summaries are observations, folder summaries are reflections, and stale/redundant records are pruned deterministically. Blackhole remains independent session memory and is not imported or modified.

## Domain Language

- **Structural record:** path, kind, language, size, content hash, symbols/import hints, and freshness metadata produced locally.
- **Semantic summary:** a short model-authored description of a file's responsibility, important boundary, and safe-use notes, bound to one content hash.
- **Folder reflection:** a short model-authored summary of a folder's responsibilities and important child boundaries, bound to the current child-record hashes.
- **Stale:** a summary whose bound content or child-hash set no longer matches the current project.
- **Task context:** a bounded response containing relevant summaries, stale targets, and exact evidence paths; it is orientation only, not authority.

## Repository Structure

Canonical structure: `docs/structure.json`.

- `repo-semantic-index.ts`: scan, hash, storage, context retrieval, summary-save tool, and session guidance.
- `repo-semantic-index.test.ts`: pure and tool-seam regression coverage.
- `repo-semantic-index.node-shims.d.ts`: minimal `node:` type surface, so the extension needs no `@types/node` and no Pi package dependency.
- `.pi/repo-summary/index.json`: ignored-by-convention project runtime state; never treated as source authority.

## Architecture and Placement

The extension owns only the local index lifecycle and Pi tool surface. File content remains authoritative. Existing pi-lens/Cymbal remain the structural navigation systems; this feature consumes no private internals from them. Blackhole remains separate because its durable memory domain is session history.

The index refresh is incremental: discover project files, hash them, preserve unchanged summaries, mark changed/deleted records stale, and update folder structural records. Persistence uses a temporary file plus rename. Summary writes require a current hash and reject stale writes.

## Public Test Seam

- Pure scan, hash, stale-detection, folder-reflection, and merge functions.
- Registered `repo_summary` and `repo_summary_save` handlers with a temporary project and fake ExtensionAPI.
- Session-start guidance registration.

## Acceptance Criteria

1. A project scan creates or updates `.pi/repo-summary/index.json` without indexing `.git`, dependencies, generated output, or the index itself.
2. Unchanged files retain their semantic summaries; changed or deleted files become stale without silently presenting their old summaries as current.
3. `repo_summary` returns bounded task-relevant file/folder summaries, stale paths, and evidence paths; it can refresh structure without a model call.
4. `repo_summary_save` persists a summary only when the supplied content hash matches the current file, and rejects stale writes.
5. Folder reflections preserve child hashes and become stale when relevant children change.
6. Session guidance tells the agent to use the summary tool for broad/unfamiliar repository work and to verify source before editing.
7. The extension is deployed through the AI module, uses no new runtime dependency, and does not import Blackhole or private plugin internals.
8. Focused tests, TypeScript diagnostics, Lua validation, and the relevant AI test suite pass.

## Risks and Unknowns

- Semantic summaries are model-authored and can be incomplete; tool output must label them as orientation, not authority.
- A project-local `.pi` directory may be tracked by some repositories; documentation must tell users to ignore `.pi/repo-summary/` where appropriate.
- Full initial semantic coverage still requires agent work; the hybrid policy avoids automatic full-repository model spend.

## No-Gos

- No automatic full-repository LLM crawl on every session.
- No use of Blackhole's private observer/reflector implementation as a library.
- No replacement of pi-lens, Cymbal, or zvec search.
- No edits, merges, or workflow orchestration performed by the summary index.

## Scope Cuts

The first slice does not add embeddings, a background daemon, a vector database, or automatic semantic generation. It provides the durable hash-bound store and agent-facing seams; the existing model/workflow can fill summaries when task-relevant.

## Evidence

- `repo-semantic-index.ts`
- `docs/structure.json`
- Installed pi-lens, Cymbal, pi-zvec-grep, and pi-blackhole source inspected during definition.
