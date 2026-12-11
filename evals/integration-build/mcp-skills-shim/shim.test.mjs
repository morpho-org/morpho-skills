import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const dir = mkdtempSync(join(tmpdir(), "skills-shim-test-"));
const log = join(dir, "calls.jsonl");
const port = 18000 + (process.pid % 1000);
let server;

before(async () => {
  server = spawn(process.execPath, ["server.mjs"], {
    cwd: import.meta.dirname,
    env: { ...process.env, PORT: String(port), SHIM_LOG: log, SHIM_PIN: "test-pin" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve) => server.stdout.once("data", resolve));
});

after(() => {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
});

async function connect(cell) {
  const client = new Client({ name: "shim-test", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { "x-eval-cell": cell } } }),
  );
  return client;
}

test("serves the guide and review as two read-only tools with server instructions", async () => {
  const client = await connect("t1");
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["morpho_integration_guide", "morpho_integration_review"]);
  assert.ok(tools.every((t) => t.annotations?.readOnlyHint));
  assert.match(client.getInstructions(), /morpho_integration_guide/);
  await client.close();
});

test("returns the pinned skill text and its references, and logs each call by cell", async () => {
  const client = await connect("t2");
  const main = await client.callTool({ name: "morpho_integration_guide", arguments: {} });
  assert.match(main.content[0].text, /^---\nname: morpho-integration/);
  assert.match(main.content[0].text, /pinned morpho-skills test-pin/);
  const ref = await client.callTool({ name: "morpho_integration_guide", arguments: { reference: "vault-v2" } });
  assert.ok(ref.content[0].text.length > 1000);
  const checker = await client.callTool({ name: "morpho_integration_review", arguments: { checker: "math-correctness" } });
  assert.ok(checker.content[0].text.length > 500);
  const bad = await client.callTool({ name: "morpho_integration_guide", arguments: { reference: "../../../README" } });
  assert.equal(bad.isError, true);
  await client.close();
  const calls = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.session === "t2" && e.tool);
  assert.deepEqual(calls.map((c) => [c.tool, c.args]), [
    ["morpho_integration_guide", {}],
    ["morpho_integration_guide", { reference: "vault-v2" }],
    ["morpho_integration_review", { checker: "math-correctness" }],
  ]);
});
