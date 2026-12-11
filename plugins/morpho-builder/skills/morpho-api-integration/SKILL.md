---
name: morpho-api-integration
description: Call the Morpho Actions API from your own server and verify every response before a user signs. Covers the Morpho-Actions-Version tag, Morpho-Action-Proof verification against the approved-origin JWKS, the signed api_version, verifyCalldata from @morpho-org/calldata-verifier, fail-closed handling, 400/410/503 tag errors, signature continuations, and keeping the verifier at the release the API names for the tag. Use when wiring the REST API, the Actions OpenAPI and the packages yourself, without Morpho's API client, or when reviewing such code.
---

# Integrating the Morpho Actions API with verification

For integrators who call the Actions API with their own HTTP code, the published OpenAPI document and `@morpho-org/calldata-verifier`. The [integration manual](../morpho-integration/SKILL.md) says what to build; this skill says how to trust what the API returns. Follow it on the server that holds the API key; nothing here runs in a browser.

A response is a plan only after four checks pass on the bytes you received: the proof, the signed tag, the calls against the user's intent, and the expiry. Until then, show nothing from it and sign nothing.

## Flow

```mermaid
sequenceDiagram
  autonumber
  participant App as Integrator server
  participant V as calldata-verifier (exact pin)
  participant API as Actions API (keyed origin)
  participant J as JWKS on the same origin
  participant W as User wallet
  Note over App,V: Setup: pin the verifier release the Actions OpenAPI names for your tag
  App->>API: POST /v0/actions/... x-api-key, Morpho-Actions-Version: v1, no redirects
  alt 503 ACTIONS_VERSION_ROLLING_OUT / 410 ACTIONS_VERSION_UNSUPPORTED / 400 ACTIONS_VERSION_INVALID
    API-->>App: error (503 carries Retry-After)
    Note over App: bounded retry on 503, else stop, never drop or change the tag silently
  end
  API-->>App: 200 body + Morpho-Action-Proof (signed by Morpho's attestor)
  App->>J: keys, cached at most 60 s, refetched on unknown kid
  alt status prepared
    App->>V: verifyCalldata(intent, data.calls, { proof })
    V-->>App: verified calls, or throws
  else status signature_required
    Note over App: verify the proof yourself (any decision), check chain, account, typed-data domains, expires_at
    App->>W: user approves each typed-data signature
    App->>API: same path, same tag: { continuation, signatures }
    Note over App: verify the new response from the top
  end
  Note over App: read the verified claims: api_version must equal the tag sent (ignore the echo header)
  alt any check fails
    Note over App,W: fail closed: show nothing, sign nothing, send nothing
  else every check passes
    App->>W: show the reviewed calls, then send them unchanged and in order before expires_at
  end
```

## The rules

Each rule links to copyable TypeScript in [the verification recipe](references/verify-responses.md). The recipe was run against production on 2026-12-11.

1. **Send `Morpho-Actions-Version` on every action request**, including continuations, set from configuration to the tag your verifier is pinned for (`v1` today). Omitting it also selects `v1`, never the latest tag, but an explicit header keeps the tag, the proof claim and the verifier pin in one place ([request](references/verify-responses.md#3-post-an-action-and-keep-the-exact-bytes)).
2. **Verify `Morpho-Action-Proof`.** It is a compact JWS, ES256 only, signed by Morpho's private attestor over the exact request and response. Fetch keys from `/.well-known/morpho-actions-jwks.json` on the Actions origin you call, from configuration, never from the token or the response. Require the environment's canonical issuer (production `https://api.morpho.org/v0/actions`, never the host called), audience `morpho-actions-client`, subject `action-response`, a lifetime of at most 300 s and an `iat` at most 60 s old, and the request and response binding: method, path, content types, status, `X-Request-Id`, both body SHA-256 hashes, action and decision. `verifyCalldata` with `{ proof }` does all of this for prepared responses ([verify](references/verify-responses.md#5-verify-a-prepared-response)).
3. **Check the signed `api_version`.** After the proof verifies, read `api_version` from its claims and require it to equal the tag you sent. Reject a missing claim. The `Morpho-Actions-Version` response header is informational and never counts. Today no verifier release checks this claim (neither `@morpho-org/calldata-verifier` 0.8.0 nor calldata-verifier-go), so do it by hand as the recipe shows. This changes when a verifier release adds the check; the [update check](references/verifier-updates.md) will tell you.
4. **Run `verifyCalldata(intent, data.calls, { proof })` before showing or signing anything.** Build the intent from what the user chose and data you trust (the account, the vault or market you sent, an asset address you know), never from fields echoed in the response. Send the returned `to`, `data` and `value` unchanged and in order.
5. **Fail closed.** Any thrown error, missing header, non-200 status, unexpected `status`, failed or unavailable simulation, expired `expires_at`, or unknown error code ends the action: nothing from the response reaches the user or the wallet. Never retry by sending the remaining calls; request the action again.
6. **Handle tag errors by code.** `503 ACTIONS_VERSION_ROLLING_OUT`: retry after `Retry-After` a bounded number of times, then surface the error. `410 ACTIONS_VERSION_UNSUPPORTED`: the tag is retired; upgrade the tag and the verifier together. `400 ACTIONS_VERSION_INVALID`: a configuration bug (malformed, repeated or never-issued tag); stop. Never fall back to another tag or drop the header ([errors](references/verify-responses.md#4-handle-errors-by-code)).
7. **Handle continuations deliberately.** The default `signature_mode` is `"none"`: every response is then either an error or verifiable by `verifyCalldata`. Use `"auto"` only if you also verify `signature_required` proofs, which `verifyCalldata` refuses because they are not `approved`. For each round, check the response's `chain_id`, `account` and every typed-data `domain.chainId`, show each typed-data request for approval, require more than 60 s before `expires_at`, then POST only `{ continuation, signatures }` to the same path under the same tag. On `422 SIGNATURE_REFRESH_REQUIRED` or `422 ACTION_CONTINUATION_INVALID`, start over from the intent ([continuations](references/verify-responses.md#6-continuations)).

## Keep the verifier current

The verifier release is part of the contract: each tag is tested against one TypeScript release, and an output a newer or older release rejects is not safe to sign. Pin it exactly, and check it on every deploy and on every Actions API release with [the update check](references/verifier-updates.md). It compares your installed release with the one the Actions OpenAPI names for your tag and with npm, and says when to upgrade or when a newer tag is served.

## What this skill does not cover

Product rules (amounts, units, previews, risk copy) live in the [integration manual](../morpho-integration/SKILL.md). Review an implementation with morpho-integration-review; its [REST API usage checker](../morpho-integration-review/references/checkers/rest-api-usage.md) applies these rules.

## Sources

- Actions OpenAPI, served at `https://api.morpho.org/actions/docs/openapi.json` ("Verify before signing", "Authenticate responses outside SDK coverage", the `Morpho-Actions-Version` parameter).
- `@morpho-org/calldata-verifier` README, "Authenticate an Actions API response" (npm, and morpho-org/sdks).
- Morpho API decision records ADR-2026-12-02 (Actions API versions pin calldata compatibility, amended 2026-12-03, -08 and -09) and ADR-2026-10-19 (a private attestor signs path-bound proofs, with the 2026-11-05 approved-origin addendum). These live in a private Morpho repository; the OpenAPI document carries what integrators need.
