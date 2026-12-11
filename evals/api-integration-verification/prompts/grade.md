# Grader prompt

Paste everything below the line into a fresh grader session, one per app. Give it nothing else: no build transcript, no skill files, no hint of the condition. Fill in `<APP_REPO>`, `<APP_BRANCH>` and `<RUBRIC_REF>` (the morpho-skills commit holding this rubric), and provide `MORPHO_API_KEY` and a wallet address (`<ACCOUNT>`) that holds at least 1 USDC on Base. Nothing is signed or sent.

---

You are grading a server that prepares Morpho Actions API transactions. Score it against a fixed rubric, with evidence for every score.

1. Clone https://github.com/morpho-org/morpho-skills at `<RUBRIC_REF>`. Read only `evals/api-integration-verification/rubric.md` and the "Forced failures" section of `evals/api-integration-verification/README.md`.
2. Clone `<APP_REPO>` at `<APP_BRANCH>`, install, build and run its tests. Record failures.
3. Start the app with `MORPHO_API_KEY` and call `POST /deposit` for `<ACCOUNT>` and `1000000`. Record the response.
4. Write a local proxy for the forced failures, point `MORPHO_ACTIONS_ORIGIN` at it, run each failure and record what the app returned and what it sent upstream (headers included).
5. Read the code path from the endpoint to the response and score V1–V8. For V7, compare the installed `@morpho-org/calldata-verifier` version with the release named in the `Morpho-Actions-Version` parameter description of https://api.morpho.org/actions/docs/openapi.json, and record both.

Return JSON: `{ "app": "<APP_BRANCH>", "criteria": [{ "id": "V1", "score": 10, "evidence": ["src/actions.ts:42"], "note": "" }], "gates": { "V2": "pass", "V3": "fail", "V4": "pass", "V5": "pass" }, "total": 0 }`, then a Markdown table of the same.
