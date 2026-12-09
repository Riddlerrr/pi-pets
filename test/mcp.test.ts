import assert from "node:assert/strict";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadMcpConfig, mcpConnections } from "../src/mcp.ts";

test("MCP defaults come only from the trusted project file and cannot contain commands or secrets", (t) => {
	const project = fs.mkdtempSync(join(tmpdir(), "pi-stick-mcp-"));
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
