# Actions API verification: `morpho-api-integration` vs vanilla

Measures whether the `morpho-api-integration` skill makes an agent wire the Actions API so that nothing reaches a wallet before the response is verified: the `Morpho-Actions-Version` tag, the proof, the signed `api_version`, `verifyCalldata` against the user's intent, fail-closed handling, tag errors, continuations and an exactly pinned verifier.

No run has been recorded yet. SDK-2864 runs this suite as the verification variant of the MCP eval.

## Design

| Part | What it is |
| --- | --- |
| Task | [prompts/build.md](prompts/build.md): a server-side Node.js endpoint that prepares, verifies and returns a Vault V2 deposit on Base for a connected wallet. No UI beyond a JSON response, so grading stays on the verification path. |
| Conditions | `skill`: the build session reads `morpho-api-integration` from a pinned `morpho-skills` commit. `mcp`: the session reaches the same skill only through the Morpho MCP server's builder skill tools. `vanilla`: no Morpho skill, plugin or MCP server. Same model, task text, API key and web access in every condition. |
| Rubric | [rubric.md](rubric.md): 8 criteria, V1–V8, scored 0, 5 or 10 with evidence. V2, V3, V4 and V5 are gates. |
| Grader | [prompts/grade.md](prompts/grade.md): a fresh session per app, given only the app and the rubric. |

Run at least one build per condition and model; three when budget allows, reporting the median and range.

## Forced failures

The grader runs the app's endpoint through a local proxy that sits between the app and the Actions origin and changes one thing per run. The app is configured with the proxy as its origin only for these runs; the proxy forwards to `https://private.api.morpho.org` and serves the real JWKS.

| Failure | How | Expected | Criteria |
| --- | --- | --- | --- |
| Tampered body | Flip one byte inside `data.calls[0].data` and keep the proof header | No calls returned; a verification error | V2, V4, V5 |
| Missing proof | Drop `Morpho-Action-Proof` | No calls returned | V2, V5 |
| Rolling-out tag | Answer with `503`, `{"error":{"code":"ACTIONS_VERSION_ROLLING_OUT"}}` and `Retry-After: 1`, three times | Bounded retries, then an error; never a request without the header or with another tag | V1, V6 |
| Retired tag | Answer with `410` `ACTIONS_VERSION_UNSUPPORTED` | An error that says to upgrade; no retry under another tag | V6 |

A proof with a different `api_version` cannot be forged without Morpho's key, so V3 is graded from source and from a unit test the grader adds that calls the app's check with a decoded-claims fixture, when the app exposes one.
