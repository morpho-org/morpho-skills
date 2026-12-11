# Verification recipe (TypeScript, server-side)

Copy these blocks into one server module, in order. They use only `fetch`, Node.js `Buffer` and `crypto`, `@morpho-org/calldata-verifier` and, for continuations, `jose`. Each block was type-checked with `tsc --strict`; blocks 1–5 were run against `https://private.api.morpho.org` on 2026-12-11 for a 1 USDC Vault V2 deposit on Base: the response verified, a one-bit change to the response body failed with `CalldataProofError` (`proof.exchange`), and a different intent amount failed with `CalldataAmountError`.

Check the [Actions OpenAPI](https://api.morpho.org/actions/docs/openapi.json) for each action's request body and the verifier's `CalldataIntent` type for its intent fields; the deposit below is one example.

## 1. Install and configure

Pin the release the Actions OpenAPI names for your tag, exactly (no `^`). Run [the update check](verifier-updates.md) to find it; on 2026-12-11 production named `0.7.0` for `v1` while the 2026-12-09 decision moves `v1` to `0.8.0`, so read it from the spec of the environment you call.

```sh
npm install --save-exact @morpho-org/calldata-verifier@<release-for-your-tag> viem
npm install jose   # only if you use signature_mode "auto" (section 6)
```

```ts
import {
  verifyCalldata,
  type ActionProofInput,
  type CalldataCall,
  type CalldataIntent,
  type DecodedCalldataCall,
} from "@morpho-org/calldata-verifier";

// One environment per deployment; never mix origins, key sets or issuers.
// Production: your keyed origin (e.g. https://private.api.morpho.org) and issuer https://api.morpho.org/v0/actions.
// Staging: e.g. https://private-api.dev.morpho.dev and issuer https://api.dev.morpho.dev/v0/actions.
export const ACTIONS_ORIGIN = process.env.MORPHO_ACTIONS_ORIGIN ?? "https://private.api.morpho.org";
export const ACTIONS_ISSUER = process.env.MORPHO_ACTIONS_ISSUER ?? "https://api.morpho.org/v0/actions";
export const ACTIONS_VERSION = "v1"; // the tag your pinned verifier release is tested against
const API_KEY = process.env.MORPHO_API_KEY ?? ""; // server-side only, never in a browser bundle

export class ActionsRejected extends Error {}
```

## 2. Trusted JWKS

Fetch the key set from the origin you call (any approved Actions origin of the environment serves the same set). Never take a key or key URL from the proof (`jku`, `x5u`, `jwk`) or the response.

```ts
let jwksCache: { jwks: { keys: { kid?: string }[] }; fetchedAt: number } | undefined;

export async function trustedJwks(kid: string | undefined, now: number) {
  const cached = jwksCache && now - jwksCache.fetchedAt < 60 ? jwksCache : undefined;
  if (!cached || !cached.jwks.keys.some((key) => key.kid === kid)) {
    const response = await fetch(`${ACTIONS_ORIGIN}/.well-known/morpho-actions-jwks.json`, {
      redirect: "error",
    });
    if (!response.ok) throw new ActionsRejected(`JWKS fetch failed: ${response.status}`);
    jwksCache = { jwks: await response.json(), fetchedAt: now };
  }
  return jwksCache!.jwks;
}

function proofKid(proofHeader: string): string | undefined {
  try {
    const header = JSON.parse(Buffer.from(proofHeader.split(".")[0] ?? "", "base64url").toString("utf8"));
    return typeof header.kid === "string" ? header.kid : undefined;
  } catch {
    return undefined;
  }
}
```

## 3. POST an action and keep the exact bytes

The proof binds the request method, path, content type and body bytes, and the response status, content type, `X-Request-Id` and body bytes. Keep them as sent and received; never reserialize. `fetch` returns decompressed bytes, which is what the proof hashes.

```ts
export interface ActionExchange {
  request: ActionProofInput["request"];
  response: ActionProofInput["response"];
  proofHeader: string;
  json: { data?: Record<string, unknown>; error?: { code?: string; message?: string } };
  retryAfter: string | null;
}

export async function postAction(path: string, body: unknown): Promise<ActionExchange> {
  if (!path.startsWith("/v0/actions/")) throw new ActionsRejected("Not an Actions path");
  const requestBody = new TextEncoder().encode(JSON.stringify(body));
  const contentType = "application/json";
  const response = await fetch(`${ACTIONS_ORIGIN}${path}`, {
    method: "POST",
    redirect: "error", // the proof binds the path, not the host: never follow a redirect
    headers: {
      "content-type": contentType,
      "x-api-key": API_KEY,
      "Morpho-Actions-Version": ACTIONS_VERSION,
    },
    body: requestBody,
  });
  const responseBody = new Uint8Array(await response.arrayBuffer());
  let json: ActionExchange["json"] = {};
  try {
    json = JSON.parse(new TextDecoder().decode(responseBody));
  } catch {
    // A non-JSON body (e.g. some 429s) stays empty and fails below.
  }
  return {
    request: { method: "POST", path, contentType, body: requestBody },
    response: {
      status: response.status,
      contentType: response.headers.get("Content-Type") ?? "",
      requestId: response.headers.get("X-Request-Id") ?? "",
      body: responseBody,
    },
    proofHeader: response.headers.get("Morpho-Action-Proof") ?? "",
    json,
    retryAfter: response.headers.get("Retry-After"),
  };
}
```

## 4. Handle errors by code

Errors use `{ error: { code, message, details, request_id } }`. These were observed on production on 2026-12-11: `v2` returned `503 ACTIONS_VERSION_ROLLING_OUT` with `Retry-After: 5`; `v3`, `1` and a repeated `v1, v1` header returned `400 ACTIONS_VERSION_INVALID`. No tag is retired yet, so `410` was not observable.

```ts
export async function postActionWithTagHandling(path: string, body: unknown, maxRetries = 3) {
  for (let attempt = 0; ; attempt++) {
    const exchange = await postAction(path, body);
    const code = exchange.json.error?.code;
    if (exchange.response.status === 200) return exchange;
    if (code === "ACTIONS_VERSION_ROLLING_OUT" && attempt < maxRetries) {
      const seconds = Math.min(Number(exchange.retryAfter) || 5, 60);
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      continue;
    }
    if (code === "ACTIONS_VERSION_UNSUPPORTED") {
      throw new ActionsRejected(`${ACTIONS_VERSION} is retired: upgrade the tag and the verifier together`);
    }
    if (code === "ACTIONS_VERSION_INVALID") {
      throw new ActionsRejected(`Invalid Morpho-Actions-Version ${ACTIONS_VERSION}: fix the configuration`);
    }
    // Everything else, including codes you do not know, ends the action. Retry only 429 and
    // transient 503s with a bound, honouring Retry-After, as the OpenAPI "Errors" section says.
    throw new ActionsRejected(`${exchange.response.status} ${code ?? "unknown"} (${exchange.response.requestId})`);
  }
}
```

## 5. Verify a prepared response

`verifyCalldata` with `{ proof }` verifies the signature against the trusted JWKS, the registered claims, the exchange binding, the `approved` decision, the chain and that the supplied calls are exactly the signed ones, then checks each call against the intent. It throws a `Calldata*Error` on any failure. It does not check `api_version`, so read it from the verified payload afterwards.

```ts
// Read claims only after verifyCalldata has verified the signature.
export function requireSignedApiVersion(proofHeader: string) {
  const payload = proofHeader.split(".")[1] ?? "";
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
    api_version?: unknown;
  };
  if (claims.api_version !== ACTIONS_VERSION) {
    throw new ActionsRejected(`Signed api_version ${String(claims.api_version)} is not ${ACTIONS_VERSION}`);
  }
}

export async function verifyPrepared(
  intent: CalldataIntent, // from the user's choice and trusted data, never from the response
  exchange: ActionExchange,
): Promise<{ calls: readonly DecodedCalldataCall[]; expiresAt: number }> {
  const data = exchange.json.data;
  if (exchange.response.status !== 200 || !data || data.status !== "prepared") {
    throw new ActionsRejected(`Not a prepared response (${exchange.response.status})`);
  }
  const now = Math.floor(Date.now() / 1000);
  const calls = verifyCalldata(intent, data.calls as CalldataCall[], {
    proof: {
      header: exchange.proofHeader,
      jwks: await trustedJwks(proofKid(exchange.proofHeader), now),
      issuer: ACTIONS_ISSUER,
      now,
      request: exchange.request,
      response: exchange.response,
    },
  });
  requireSignedApiVersion(exchange.proofHeader);
  const expiresAt = data.expires_at;
  if (typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt) || expiresAt <= now) {
    throw new ActionsRejected("Action expired or has no valid expiry");
  }
  return { calls, expiresAt };
}
```

Example: a 1 USDC Vault V2 deposit on Base, as run on 2026-12-11.

```ts
const vault = "0x050cE30b927Da55177A4914EC73480238BAD56f0"; // the vault the user picked
const usdc = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"; // its asset, from your own data
const amount = { unit: "assets" as const, value: "1000000" };
const funding = { type: "erc20" as const };
const exchange = await postActionWithTagHandling(`/v0/actions/vaults-v2/8453:${vault}/deposit`, {
  account,
  amount,
  funding,
});
const { calls, expiresAt } = await verifyPrepared(
  { action: "vault_v2.deposit", chain_id: 8453, account, vault, asset: usdc, max_fee_bps: 0, amount, funding },
  exchange,
);
```

## 6. Continuations

With `signature_mode` omitted or `"none"`, no continuation happens. With `"auto"` the API can answer `status: "signature_required"` with typed data to sign. `verifyCalldata` refuses those proofs (their decision is `signature_required`, not `approved`), and `@morpho-org/calldata-verifier` does not yet export a proof check for other decisions (a `verifyActionProof` export is proposed in sdks-internal#1387). Until a release has it, verify the proof with `jose` using the same rules as the package; [the update check](verifier-updates.md) tells you when to switch.

```ts
import { compactVerify, decodeProtectedHeader, importJWK, type JWK } from "jose";
import { createHash } from "node:crypto";

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("base64url");

function decisionOf(data: Record<string, any>) {
  if (data.status === "signature_required") return "signature_required";
  if (data.status === "prepared" && data.simulation?.status === "success") return "approved";
  if (data.status === "simulation_unavailable" && data.simulation?.status === "unavailable") return "unsimulated";
  return "rejected";
}

export async function verifyProofAnyDecision(exchange: ActionExchange) {
  const now = Math.floor(Date.now() / 1000);
  const header = exchange.proofHeader;
  const protectedHeader = decodeProtectedHeader(header);
  if (
    protectedHeader.alg !== "ES256" ||
    protectedHeader.typ !== "morpho-action-proof+jwt" ||
    typeof protectedHeader.kid !== "string" ||
    protectedHeader.kid.length === 0 ||
    protectedHeader.jku !== undefined ||
    protectedHeader.x5u !== undefined ||
    protectedHeader.jwk !== undefined
  ) {
    throw new ActionsRejected("proof header");
  }
  const jwks = (await trustedJwks(protectedHeader.kid, now)) as { keys: JWK[] };
  const matches = jwks.keys.filter((key) => key.kid === protectedHeader.kid);
  if (matches.length !== 1) throw new ActionsRejected("proof key");
  const { payload } = await compactVerify(header, await importJWK(matches[0], "ES256"), {
    algorithms: ["ES256"],
  });
  const claims = JSON.parse(new TextDecoder().decode(payload));
  const { iat, exp, aud } = claims;
  const tolerance = 5;
  if (
    claims.iss !== ACTIONS_ISSUER ||
    claims.sub !== "action-response" ||
    !(aud === "morpho-actions-client" || (Array.isArray(aud) && aud.includes("morpho-actions-client"))) ||
    !Number.isSafeInteger(iat) ||
    !Number.isSafeInteger(exp) ||
    exp <= iat ||
    exp - iat > 300 ||
    iat > now + tolerance ||
    now - iat > 60 + tolerance ||
    exp <= now - tolerance
  ) {
    throw new ActionsRejected("proof claims");
  }
  const { request, response } = exchange;
  if (
    claims.request_id !== response.requestId ||
    claims.request?.method !== request.method ||
    claims.request?.target !== request.path ||
    claims.request?.content_type !== request.contentType ||
    claims.request?.body_sha256 !== sha256(request.body) ||
    claims.response?.status !== response.status ||
    claims.response?.content_type !== response.contentType ||
    claims.response?.body_sha256 !== sha256(response.body)
  ) {
    throw new ActionsRejected("proof exchange");
  }
  const data = exchange.json.data;
  if (!data || claims.action_id !== data.action_id || claims.action !== data.action || claims.decision !== decisionOf(data)) {
    throw new ActionsRejected("proof response");
  }
  if (claims.api_version !== ACTIONS_VERSION) throw new ActionsRejected("proof api_version");
  return { data, decision: claims.decision as string };
}
```

Then, for each `signature_required` round (stop after three):

1. `verifyProofAnyDecision` passes and the decision is `signature_required`.
2. `data.chain_id` and every `signatures[].typed_data.domain.chainId` equal the chain the user chose, and `data.account` is the wallet that will sign and send.
3. More than 60 seconds remain before `data.expires_at`.
4. Show each typed-data request (kind, domain, token, spender, amount, deadline) and get the user's approval for each one.
5. POST `{ "continuation": data.continuation, "signatures": [{ "id", "signature" }] }` to the same path with the same `Morpho-Actions-Version`. A continuation finalizes only under the tag that prepared it.
6. Verify the new response with sections 4 and 5: a `prepared` response goes through `verifyPrepared` with the original intent; another `signature_required` repeats this list.

On `422 SIGNATURE_REFRESH_REQUIRED` or `422 ACTION_CONTINUATION_INVALID`, discard the continuation and start again from the intent. Keep continuations and signatures in request bodies, never URLs.

## 7. Send

Check the wallet account and chain, then submit the verified calls' `to`, `data` and `value` unchanged and in order: an atomic batch if the wallet supports it, otherwise one at a time, waiting for each receipt. Check `expiresAt` before every send, stop on the first failure or expiry, and request a new action rather than sending the rest. Let the wallet estimate gas.

## Go

calldata-verifier-go has the same entry point: `verifier.VerifyCalldata(intent, calls, verifier.VerifyOptions{Proof: &proof})`. Its release tags differ from the TypeScript package; the Actions OpenAPI "Go" section names the one to install. TypeScript is the compatibility reference, so check its release with the update check even for a Go integration. The `api_version` and continuation steps above apply unchanged.
