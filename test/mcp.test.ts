import assert from "node:assert/strict";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createRegistry } from "@earendil-works/pi-durable";
import { connectMcp } from "../runtime/mcp.ts";
import { loadMcpConfig, mcpConnections } from "../src/mcp.ts";

test("MCP discovery overlaps connections but preserves configured order", { timeout: 5000 }, async (t) => {
	const second = Promise.withResolvers<void>();
	t.mock.method(globalThis, "fetch", async (input: URL, init: RequestInit) => {
		const { id } = JSON.parse(String(init.body));
		if (id === undefined) return new Response(null, { status: 202 });
		const name = new URL(input).hostname;
		if (name === "first") await second.promise;
		else second.resolve();
		const result = { protocolVersion: "2025-11-25", capabilities: {}, serverInfo: { name, version: "1" } };
		return Response.json({ jsonrpc: "2.0", id, result });
	});
	const registry = createRegistry();
	const mcp = connectMcp(
		registry,
		{ first: { url: "http://first/" }, second: { url: "http://second/" } },
		assert.fail,
	);
	t.after(() => mcp.close());
	assert.ok(mcp.extensions.every((e) => e.namespace?.pending));
	await mcp.ready;
	const installed = registry.snapshot().installed();
	assert.ok(installed.every((e) => !e.namespace?.pending));
	assert.deepEqual(
		installed.map((e) => e.name),
		["mcp__first", "mcp__second"],
	);
});

test("closing an unused pending MCP server does not report a discovery failure", async (t) => {
	const started = Promise.withResolvers<void>();
	t.mock.method(globalThis, "fetch", (_input: URL, init: RequestInit) => {
		started.resolve();
		return new Promise((_resolve, reject) => {
			init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
		});
	});
	const mcp = connectMcp(createRegistry(), { slow: { url: "http://slow/" } }, assert.fail);
	await started.promise;
	await mcp.close();
	assert.equal(await mcp.ready, undefined);
});

test("MCP defaults come only from the trusted project file and cannot contain commands or secrets", (t) => {
	const project = fs.mkdtempSync(join(tmpdir(), "pi-pets-mcp-"));
	t.after(() => fs.rmSync(project, { recursive: true, force: true }));
	const path = join(project, "mcp.json");
	const repo = join(project, "repo");
	fs.mkdirSync(repo);
	const url = "https://docs.example/mcp";
	fs.writeFileSync(join(repo, "mcp.json"), JSON.stringify({ mcpServers: { docs: { url } } }));
	assert.equal(loadMcpConfig(project), undefined);
	fs.symlinkSync(join(repo, "mcp.json"), path);
	assert.throws(() => loadMcpConfig(project), /regular MCP configuration/);
	fs.unlinkSync(path);
	for (const entry of [
		{ command: "untrusted" },
		{ url, headers: { Authorization: "private-fixture" } },
		{ url: "https://private-fixture@docs" },
		{ url: `${url}?token=private-fixture` },
		{ url: "http://docs", credential: "docs" },
		{ url, credential: "../private-fixture" },
	]) {
		fs.writeFileSync(path, JSON.stringify({ mcpServers: { docs: entry } }));
		assert.throws(
			() => loadMcpConfig(project),
			(e: Error) => e.message.includes("MCP server 'docs'") && !e.message.includes("private-fixture"),
		);
	}
	fs.writeFileSync(path, JSON.stringify({ mcpServers: { docs: { url, credential: "account" } } }));
	const config = loadMcpConfig(project);
	assert.equal(config?.docs.url, url);
	fs.mkdirSync(join(project, "mcp-credentials"));
	const secret = join(project, "mcp-credentials/account.json");
	fs.writeFileSync(secret, JSON.stringify({ url: "https://other.example/mcp", token: "private-fixture" }), {
		mode: 0o600,
	});
	assert.throws(() => mcpConnections(config, project), /exact URL/);
	fs.writeFileSync(secret, JSON.stringify({ url, token: "private-fixture" }));
	fs.chmodSync(secret, 0o644);
	assert.throws(() => mcpConnections(config, project), /private regular MCP credential/);
	fs.chmodSync(secret, 0o600);
	assert.deepEqual(mcpConnections(config, project), { docs: { url, token: "private-fixture" } });
});
