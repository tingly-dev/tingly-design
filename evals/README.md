# evals: can an agent do a design with Tingly Design?

Has headless Claude Code do one design task by each route it can take: the command line and the skills (`skill`), the MCP server (`mcp`), or the editor's own request path (`delegate`, through `tingly-design prompt`, with the clean working folder and check command the editor gives it), scores what it left behind through Tingly Design's own command line, and prints one comparison. It touches only Tingly Design's public surfaces, so it can evaluate the source, the bundle or the npm package. Design and reasoning: `.design/agent-evals.md`.

```bash
pnpm eval -- --list                         # the tasks
pnpm eval                                   # every task, skill and mcp, once
pnpm eval -- --route delegate --task edit-deck --runs 3
pnpm eval -- --task steep-pricing --route mcp --runs 3 --judge
pnpm eval -- --cli "node dist/tingly-design/cli.mjs"   # evaluate the bundle (run `pnpm bundle` first)
```

Needs `claude` signed in and Chrome (`DC_CHROME`, and `DC_CHROME_SANDBOX=0` in a container; the delegate route needs the editor built for `check --snapshots`). Each run costs about 20 cents and a minute or two; it is not part of `pnpm test` or CI. Results go to `evals/out/<time>/`: `summary.md` (the table, each run's checks, the final picture), `summary.json`, and per run the transcript and the agent's workspace.

- `tasks/*.json`: the brief, what must exist (`expect`, `mustContain`, `mustNotContain`, `export`), what may change (`onlyFiles`), the run's own verification (`verification`, `toolErrors`), the rubric for `--judge`, and a `seed` project under `fixtures/` for a task that starts from an existing project.
- `lib/drivers.mjs`: the only file that knows about `claude`, and the three routes; `delegate` creates or seeds the project and lets the editor's server run the request.
- `lib/transcript.mjs`, `lib/score.mjs`: reading a run (a Claude Code stream, or the editor's `.transcript.jsonl`) and scoring it; unit-tested with fixtures by `pnpm test`.
