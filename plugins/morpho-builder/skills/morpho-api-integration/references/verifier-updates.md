# Keeping the calldata verifier current

Each Actions API tag is tested against one release of `@morpho-org/calldata-verifier`. The API's CI blocks a change unless real responses pass that release, so it is the release your integration should run. An older release can reject valid responses; a newer one is not what the tag was tested against and can reject them too. Pin it exactly and recheck it whenever you deploy and whenever Morpho ships an Actions API change.

## Where the answer comes from

Use these sources in this order, and say which one you used:

1. **The Actions OpenAPI of the environment you call.** Production serves it at `https://api.morpho.org/actions/docs/openapi.json` (no key). The `Morpho-Actions-Version` header parameter lists the served tags in `schema.enum`, and its description names the TypeScript verifier release for the served tag ("uses TypeScript calldata verifier X.Y.Z"). Morpho's versioning decision requires the document to publish supported tags and their verifier releases; today the release is only in that description, not in a structured field, so treat the parse as best effort and read the sentence yourself when the script cannot find exactly one release.
2. **The npm registry** for what exists: `npm view @morpho-org/calldata-verifier dist-tags versions`. A newer release on npm is not a reason to upgrade unless the spec names it for your tag.
3. **Morpho's own pin, for Morpho engineers only.** The backend sets `CALLDATA_VERIFIER_VERSION` in `apps/actions-api/src/calldata-verifier-shadow.ts` and the `@morpho-org/calldata-verifier` catalog entry in the root `package.json` of morpho-org/backend (private). It shows what the next deploy will name, not what the environment you call serves now.

Do not guess an endpoint: there is no separate version API.

Sources can disagree while a release rolls out. On 2026-12-11 production's spec named `0.7.0` for `v1`, while the decision record (amended 2026-12-09) and the backend source had moved `v1` to `0.8.0`. Follow the spec of the environment you call, and recheck after each Actions API release.

## The check

Run from the project that installs the verifier, with Node.js 20 or later. Pass a staging spec URL and your tag to check another environment.

```js
// node check-calldata-verifier.mjs [spec-url] [tag]
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const specUrl = process.argv[2] ?? "https://api.morpho.org/actions/docs/openapi.json";
const tag = process.argv[3] ?? "v1";
const name = "@morpho-org/calldata-verifier";

function installedVersion() {
  let dir = dirname(createRequire(join(process.cwd(), "index.js")).resolve(name));
  while (!dir.endsWith(join("node_modules", name))) dir = dirname(dir);
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
}

const cmp = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split(/[.-]/).slice(0, 3).map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

const spec = await (await fetch(specUrl)).json();
const params = Object.values(spec.paths)
  .flatMap((item) => Object.values(item))
  .flatMap((op) => op.parameters ?? [])
  .filter((p) => p.in === "header" && p.name === "Morpho-Actions-Version");
const tags = [...new Set(params.flatMap((p) => p.schema?.enum ?? []))];
// Not a structured field yet: the release is only named in the header's description.
const releases = [
  ...new Set(params.flatMap((p) => [...(p.description ?? "").matchAll(/calldata verifier (\d+\.\d+\.\d+)/g)].map((m) => m[1]))),
];
const registry = await (await fetch(`https://registry.npmjs.org/${name.replace("/", "%2F")}`)).json();
const latest = registry["dist-tags"].latest;
const exportsProofCheck = "verifyActionProof" in (await import(name));
const installed = installedVersion();
const newerTags = tags.filter((t) => Number(t.slice(1)) > Number(tag.slice(1)));

console.log({ specUrl, tag, servedTags: tags, specReleases: releases, installed, npmLatest: latest });
if (!tags.includes(tag)) {
  process.exitCode = 1;
  console.log(`STOP: ${tag} is not served by this spec; choose a served tag and its release.`);
}
if (releases.length !== 1) console.log("CHECK BY HAND: the spec does not name exactly one verifier release.");
else if (installed !== releases[0]) {
  const behind = cmp(installed, releases[0]) < 0;
  process.exitCode = 1;
  console.log(`${behind ? "UPGRADE" : "PIN"}: install ${name}@${releases[0]} exactly; installed ${installed} is ${behind ? "behind" : "ahead of"} the release the API tests ${tag} against.`);
}
else console.log(`OK: installed ${installed} is the release the spec names for ${tag}.`);
if (newerTags.length) console.log(`PLAN: newer tag(s) ${newerTags.join(", ")} are served; move tag and verifier together.`);
if (latest !== installed && latest !== releases[0])
  console.log(`INFO: npm latest is ${latest}; do not install it unless the spec names it for your tag.`);
if (exportsProofCheck)
  console.log("SWITCH: this release exports verifyActionProof; use it instead of the jose proof check for continuations.");
if (/api_version/.test(registry.readme ?? ""))
  console.log("READ: the published README mentions api_version; check whether verifyCalldata now checks it and drop the manual check if so.");
```

What to do with each line:

| Output | Action |
| --- | --- |
| `OK` | Nothing. |
| `UPGRADE` | Install the named release exactly, rerun your verification tests, deploy. |
| `PIN` | You are ahead of the tested release. Install the named one exactly, or confirm with Morpho that your release is accepted for the tag. |
| `PLAN` | A newer tag is served. Plan the move: change `Morpho-Actions-Version`, the verifier release the spec names for the new tag, and your tests in one deploy. Continuations finalize only under the tag that prepared them. |
| `STOP` | Your tag is not served (retired or never issued). Requests will get `410` or `400`; move to a served tag. |
| `SWITCH` | Replace the `jose` proof check for continuations with the package's `verifyActionProof`. |
| `READ` | The published release may now check `api_version`; if `verifyCalldata` does, drop the manual check in [the recipe](verify-responses.md#5-verify-a-prepared-response). |
| `CHECK BY HAND` | The spec does not name one release; read the `Morpho-Actions-Version` parameter description. |

It exits 1 on `UPGRADE`, `PIN` and `STOP`, so running it in CI fails a build on a stale pin rather than a user's transaction.
