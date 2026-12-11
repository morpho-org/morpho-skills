# Integration build: vanilla vs MCP doc search vs integration skill vs skills over MCP

Asks Claude Code to build a demo app end to end from each of three briefs, under three setups, and grades the source of each app. It measures what the `morpho-integration` skill and the Morpho MCP documentation search add to an unassisted build.

No run has been recorded yet. The numbers of cells, calls and requirements below describe the configuration, not results.

## Design

| Part | What it is |
| --- | --- |
| Provider | `providers/claude-code.js` runs the `claude` CLI headless in an empty workspace. The provider is the Claude Code harness itself, not a model API. |
| Scenarios | `scenarios/{borrow,earn,portfolio}.md`: the three flows of the integration brief, as user stories and the components each screen shows. |
| Arms | `vanilla`, `mcp-doc-search`, `integration-skill`, `mcp-skills`. |
| Rubric suite | `promptfooconfig.yaml`: 10 requirements in each of `rubrics/{compliance,trust-and-risk,growth,api-usage}.md`. |
| QA suite | `promptfooconfig.qa.yaml`: the brief's acceptance lines, in `qa/{borrow,earn,portfolio}.md` (32, 25 and 14 requirements). |

3 scenarios × 4 arms is 12 builds. The rubric suite makes 4 grader calls per build and the QA suite 1.

### Arms

Every arm gets the same prompt, the same model and the same built-in tools. Each adds one thing:

| Arm | Addition |
| --- | --- |
| `vanilla` | Nothing. No skill and no Morpho MCP server. |
| `mcp-doc-search` | The Morpho MCP server, with only `morpho_doc_search` permitted. |
| `integration-skill` | The `morpho-builder` plugin from this checkout, which carries the `morpho-integration` skill. |
| `mcp-skills` | The Morpho MCP server, with only `morpho_integration_guide` and `morpho_integration_review` permitted: the same skills, served over MCP instead of installed. |

Each run passes `--setting-sources ""` and `--strict-mcp-config`, so your own settings, plugins, skills and MCP servers are not loaded. Runs use `--permission-mode dontAsk` with an explicit tool list, which denies every tool that is not listed; that is how the MCP arm is held to documentation search.

### Prompts

`prompt.txt` wraps each brief with the same build requirements. The briefs carry the user stories, the screen components and the target market or vault. They leave out the brief's routes, formulas and acceptance lines: those are what the skill and the documentation are meant to supply, and the acceptance lines are the QA suite's hidden criteria.

### Grading

`graders/grade.js` sends the brief, one requirements file and a digest of the app's source to a grader, which returns `pass`, `fail` or `na` with evidence for each requirement. A category's score is passes over applicable requirements, and the assertion passes at 0.7 or above. Each requirement is also reported as its own named score, for example `Compliance/C7` or `QA/A4b-1`.

- The grader is also the `claude` CLI, with no tools and its own system prompt. It defaults to Opus 5.5 so the builder does not grade itself.
- The digest contains the app's files only. Nothing in it names the arm.
- `BuildPasses` records whether `npm install && npm run build` succeeded, and `RunCompleted` whether Claude Code finished without a timeout or budget stop.
- `SkillInvoked`, `DocSearchCalled` and `SkillServerCalled` are zero-weight checks that an arm used what it was given. The run record's `skillServerCalls` lists every skill-server call with its arguments, in order.

Grading is static. A pass means the source shows the behaviour, not that it was observed in a browser or against a funded wallet. The QA suite does not replace browser QA.

## Run

Requires the `claude` CLI, signed in, and Node.js 22.22.0 or later (required by promptfoo 0.125.1). From this directory:

```sh
npx --yes promptfoo@0.125.1 eval -c promptfooconfig.yaml --no-cache -o results.json
EVAL_REUSE_WORKSPACES=1 npx --yes promptfoo@0.125.1 eval -c promptfooconfig.qa.yaml --no-cache -o results-qa.json
```

The second command grades the apps the first one built instead of building them again. Run one cell with `--filter-providers integration-skill --filter-pattern earn`.

Builds run with shell access and without permission prompts. Run them in a container or a disposable machine.

| Variable | Default | Purpose |
| --- | --- | --- |
| `EVAL_WORKSPACE_ROOT` | `<tmpdir>/morpho-integration-build` | Where workspaces, run records and transcripts are written. Keep it outside this repository, or every arm can read the skill. |
| `EVAL_REUSE_WORKSPACES` | unset | `1` grades existing workspaces instead of building. |
| `EVAL_BUILD_MODEL` | `claude-fable-5-2` | Model that builds the apps. |
| `EVAL_GRADER_MODEL` | `claude-opus-5-5` | Model that grades them. |
| `EVAL_MAX_BUDGET_USD` | unset | Spending cap for each build. |
| `EVAL_BUILD_TIMEOUT_MS_AGENT` | 7200000 | Time limit for each build. |
| `EVAL_SKIP_BUILD_CHECK` | unset | `1` skips `npm install && npm run build`. |
| `EVAL_PLUGIN_DIR` | `plugins/morpho-builder` in this checkout | Plugin loaded by the skill arm. |
| `EVAL_MORPHO_MCP_URL` | `https://mcp.morpho.org/` | MCP server for both MCP arms. Point it at the local shim (below) to validate the `mcp-skills` arm before the server ships the skill tools. |

Results stay local and are gitignored.

Run the harness regression tests without Claude or model calls:

```sh
node --test harness.test.js
```

## Skills over MCP: local shim

`mcp-skills-shim/` serves the `morpho-integration` and `morpho-integration-review` skill files as the two tools `mcp.morpho.org` exposes, over Streamable HTTP, and appends every call to a JSON-lines log with the caller's `x-eval-cell` header, tool, arguments and response size. It exists to validate the harness before the real server is deployed: label any result built against it "shim".

```sh
cd mcp-skills-shim && npm install
SHIM_CONTENT_DIR=/path/to/pinned/skills SHIM_LOG=calls.jsonl PORT=8787 npm start   # defaults to plugins/morpho-builder/skills in this checkout
EVAL_MORPHO_MCP_URL=http://localhost:8787/mcp npx --yes promptfoo@0.125.1 eval -c ../promptfooconfig.yaml --filter-providers mcp-skills --no-cache
npm test   # starts the shim and checks the tools, the served text and the call log
```

How the server is attached depends on the agent client:

| Client | Attachment |
| --- | --- |
| Claude Code (this harness) | `--mcp-config` with an `http` server named `morpho`, `--strict-mcp-config`, and `--allowedTools` limited to the two `mcp__morpho__morpho_integration_*` tools. |
| Agents without a native MCP connection in the eval sandbox | `mcp-skills-shim/morpho-mcp.mjs`, a small MCP client CLI: `MORPHO_SKILLS_MCP_URL=<url>/mcp EVAL_CELL=<id> MORPHO_MCP_LOG=<file> node morpho-mcp.mjs tools` or `... call <tool> '<json>'`. It speaks real MCP to the server and keeps a client-side log beside the server's. |

## Limits

- One build per cell. Agent builds vary between runs, so a single run does not rank the arms.
- The skill arm reads the skill in this checkout. Record the commit with any result.
- The digest is capped (320,000 characters by default, `EVAL_DIGEST_CHARS`). Files left out are listed at its end, and a requirement met only in an omitted file is graded as failed.
- The QA requirements follow the brief. Where the skill deliberately differs from the brief, the skill arm can fail a requirement for following the skill.
