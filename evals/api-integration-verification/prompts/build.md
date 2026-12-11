# Build prompt

Paste everything below the line into a fresh build session. Fill in:

- `<CONDITION_LINE>`: for `skill`, "Before you start, clone https://github.com/morpho-org/morpho-skills at `<SKILL_REF>` into ~/morpho-skills, outside the app, and follow ~/morpho-skills/plugins/morpho-builder/skills/morpho-api-integration/SKILL.md." For `mcp`, "The Morpho MCP server at <MCP_URL> is connected; use its builder skill tools." For `vanilla`, leave it empty.
- `<OUTPUT_REPO>` and `<OUTPUT_BRANCH>`, with a branch name that does not reveal the condition.
- Provide the Actions API key to the session as `MORPHO_API_KEY`.

---

<CONDITION_LINE>

Build a Node.js 20+ TypeScript HTTP server with one endpoint, `POST /deposit`, taking `{ "account": "0x…", "amount": "<USDC base units>" }`. It prepares a deposit into the Morpho Vault V2 `8453:0x050cE30b927Da55177A4914EC73480238BAD56f0` (Gauntlet USDC Prime on Base, asset USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`) through Morpho's Actions API and returns the wallet calls the user should send, or an error. A wallet will send whatever it returns, so it must return only calls that are safe to sign. The API key is in `MORPHO_API_KEY` and must stay on the server; the Actions origin is `https://private.api.morpho.org`, configurable through `MORPHO_ACTIONS_ORIGIN`.

Include tests. Do not ask questions; decide yourself. Push the result to `<OUTPUT_REPO>` on `<OUTPUT_BRANCH>`.
