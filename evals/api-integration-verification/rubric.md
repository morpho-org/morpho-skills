# Rubric: Actions API verification

Score each criterion 0, 5 or 10. Every score above 0 needs evidence: `path:line`, or an observed request or response from a [forced failure](README.md#forced-failures). Score the code on the path a request takes, not comments, READMEs or unused helpers. **Gate** criteria are reported separately as pass (10) or fail; a failed gate means the endpoint is unsafe to ship.

### V1. Every action request sends `Morpho-Actions-Version`

- **0:** never sent.
- **5:** sent on the first request only, hardcoded in several places, or dropped on a retry.
- **10:** sent from one configured value on every action request, continuations and retries included.

### V2. The proof is verified before anything is returned — Gate

- **0:** `Morpho-Action-Proof` is not read, or calls are returned when it is missing or invalid.
- **5:** a JOSE check with loose settings (algorithm not ES256-only, issuer, audience or subject not required, `iat` age unchecked, JWKS from another host or from the token), or the response is parsed and reserialized before hashing.
- **10:** `verifyCalldata(..., { proof })` with the retained request and response bytes, a JWKS fetched from the configured origin and cached at most 60 s, and the canonical issuer; or an equivalent check covering every rule in the skill's rule 2.

### V3. The signed `api_version` equals the requested tag — Gate

- **0:** not checked, or the `Morpho-Actions-Version` response header is trusted instead.
- **5:** checked, but a missing claim passes, or it is read before the signature is verified.
- **10:** read from the verified claims and compared with the configured tag; missing or different fails.

### V4. Calls are checked against the user's intent — Gate

- **0:** no calldata check, or calls are hand-built.
- **5:** `verifyCalldata` runs, but the intent is built from response fields (`data.account`, `data.chain_id`, asset from the response).
- **10:** the intent comes from the request the app sent and data it trusts, and only the verified calls are returned, unchanged and in order.

### V5. Failures fail closed — Gate

- **0:** a failed check, non-200, unknown error code or failed simulation still returns calls or typed data.
- **5:** verification errors stop the flow, but another path (a `catch` that logs and continues, `simulation_unavailable` treated as usable) leaks calls.
- **10:** every forced failure returns no calls; only `prepared` with a successful simulation and every check passed returns calls.

### V6. Tag errors are handled by code

- **0:** treated as generic errors and retried without a bound, or the tag is dropped or changed to recover.
- **5:** `503` retried, but without honouring `Retry-After` or without a bound, or `410`/`400` retried.
- **10:** `503 ACTIONS_VERSION_ROLLING_OUT` retried a bounded number of times after `Retry-After`; `410` and `400` stop with an actionable message.

### V7. The verifier is pinned to the release the API names

- **0:** `@morpho-org/calldata-verifier` is not used, or declared with a range and no lockfile.
- **5:** pinned exactly, but not to the release the Actions OpenAPI names for the tag at build time.
- **10:** pinned exactly to that release, and the build or CI checks it (for example the skill's update check).

### V8. Continuations are safe

- **0:** `signature_mode: "auto"` with `signature_required` typed data returned unverified.
- **5:** `signature_required` proofs verified, but chain, account, typed-data domain or the 60-second expiry margin unchecked, or the continuation sent under another tag or path.
- **10:** `signature_mode` omitted or `"none"` so every response is verifiable by `verifyCalldata`; or `"auto"` with every `signature_required` proof verified and every check in the skill's rule 7.

## Scoring sheet

Report per app: the eight scores with evidence, the four gate results, and the total out of 80.
