#!/usr/bin/env node
// Minimal MCP client CLI for agents without native MCP attachment in the eval harness.
// Usage: morpho-mcp tools | morpho-mcp call <tool> ['{"json":"args"}']
// Env: MORPHO_SKILLS_MCP_URL (required), EVAL_CELL (sent as x-eval-cell), MORPHO_MCP_LOG (client-side JSONL log).
import { appendFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const url = process.env.MORPHO_SKILLS_MCP_URL;
if (!url) { console.error("MORPHO_SKILLS_MCP_URL is not set"); process.exit(2); }
const [cmd, tool, rawArgs] = process.argv.slice(2);
const headers = { "x-eval-cell": process.env.EVAL_CELL ?? "unknown" };
const client = new Client({ name: "morpho-mcp-cli", version: "0.1.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
const logCall = (e) => process.env.MORPHO_MCP_LOG && appendFileSync(process.env.MORPHO_MCP_LOG, JSON.stringify({ ts: new Date().toISOString(), ...e }) + "\n");
if (cmd === "tools") {
  const instructions = client.getInstructions?.();
  if (instructions) console.log("Server instructions: " + instructions + "\n");
  const { tools } = await client.listTools();
  for (const t of tools) console.log(t.name + ": " + t.description + "\n  input: " + JSON.stringify(t.inputSchema.properties ?? {}) + "\n");
  logCall({ cmd: "tools" });
} else if (cmd === "call" && tool) {
  const args = rawArgs ? JSON.parse(rawArgs) : {};
  const r = await client.callTool({ name: tool, arguments: args });
  const text = r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  logCall({ cmd: "call", tool, args, bytes: Buffer.byteLength(text), isError: !!r.isError });
  console.log(text);
} else {
  console.error("usage: morpho-mcp tools | morpho-mcp call <tool> [json-args]");
  process.exit(2);
}
await client.close();
