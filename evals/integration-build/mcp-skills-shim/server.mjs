#!/usr/bin/env node
// Local shim for the MCP arm of the integration-build eval. Serves pinned
// morpho-integration and morpho-integration-review skill files as two MCP tools
// over Streamable HTTP and logs every call as JSON lines. Harness validation only:
// results produced against it are labelled "shim".
import { createServer } from "node:http";
import { readFileSync, readdirSync, appendFileSync, existsSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const CONTENT = resolve(process.env.SHIM_CONTENT_DIR ?? new URL("../../../plugins/morpho-builder/skills", import.meta.url).pathname);
const LOG = resolve(process.env.SHIM_LOG ?? "./calls.jsonl");
const PORT = Number(process.env.PORT ?? 8787);
const PIN = process.env.SHIM_PIN ?? (existsSync(join(CONTENT, "COMMIT")) ? readFileSync(join(CONTENT, "COMMIT"), "utf8").trim() : "checkout");

const skillDir = (skill) => join(CONTENT, skill);
const listRefs = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.md$/, "")).sort() : []);
const guideRefs = listRefs(join(skillDir("morpho-integration"), "references"));
const checkers = listRefs(join(skillDir("morpho-integration-review"), "references", "checkers"));

const footer = (kind, names) =>
  "\n\n---\nServed over MCP (pinned morpho-skills " + PIN + "). Paths like references/<name>.md in this text are not files on your machine: call this tool again with " + kind + ": \"<name>\" to read one. Available: " + names.join(", ") + ".";

function guide({ reference }) {
  if (!reference) return readFileSync(join(skillDir("morpho-integration"), "SKILL.md"), "utf8") + footer("reference", guideRefs);
  return readFileSync(join(skillDir("morpho-integration"), "references", reference + ".md"), "utf8");
}
function review({ checker }) {
  if (!checker) return readFileSync(join(skillDir("morpho-integration-review"), "SKILL.md"), "utf8") + footer("checker", checkers);
  return readFileSync(join(skillDir("morpho-integration-review"), "references", "checkers", checker + ".md"), "utf8");
}

function log(entry) {
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n");
}

function build(sessionTag) {
  const server = new McpServer(
    { name: "morpho-skills-shim", version: "0.1.0" },
    {
      instructions:
        "Building or reviewing an integration: before writing or changing code that integrates Morpho, read morpho_integration_guide and follow it. When the work is done, run a read-only self-review with morpho_integration_review; it runs in your environment, so never send source code to this server.",
    },
  );
  const wrap = (name, fn) => async (args) => {
    const text = fn(args ?? {});
    log({ session: sessionTag, tool: name, args: args ?? {}, bytes: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex").slice(0, 16) });
    return { content: [{ type: "text", text }] };
  };
  server.registerTool(
    "morpho_integration_guide",
    {
      title: "Morpho integration build guide",
      description: "The Morpho integration build manual (skill morpho-integration). Call with no arguments for the main guide, then with reference set to read one of its reference documents.",
      inputSchema: { reference: z.enum(guideRefs).optional().describe("Reference document to read: " + guideRefs.join(", ")) },
      annotations: { readOnlyHint: true },
    },
    wrap("morpho_integration_guide", guide),
  );
  server.registerTool(
    "morpho_integration_review",
    {
      title: "Morpho integration self-review",
      description: "The read-only Morpho integration review procedure (skill morpho-integration-review). Call with no arguments for the procedure, then with checker set to read one checker. Run the review on your own code locally; never send code to this server.",
      inputSchema: { checker: z.enum(checkers).optional().describe("Checker to read: " + checkers.join(", ")) },
      annotations: { readOnlyHint: true },
    },
    wrap("morpho_integration_review", review),
  );
  return server;
}

createServer(async (req, res) => {
  if (req.url === "/healthz") { res.writeHead(200).end("ok " + PIN); return; }
  if (!req.url?.startsWith("/mcp")) { res.writeHead(404).end(); return; }
  const tag = String(req.headers["x-eval-cell"] ?? "unknown");
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
  if (body && !Array.isArray(body) && body.method && body.method !== "tools/call") log({ session: tag, rpc: body.method });
  const server = build(tag);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => { transport.close(); server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}).listen(PORT, () => console.log("shim on :" + PORT + " pin " + PIN + " guide refs " + guideRefs.length + " checkers " + checkers.length));
