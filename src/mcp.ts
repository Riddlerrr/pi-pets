import * as fs from "node:fs";
import { join } from "node:path";
import { type McpConnection, validMcpEndpoint, validMcpName } from "../runtime/protocol.ts";
import { ROOT } from "./platform.ts";

type Servers = Record<string, { url: string; credential?: string }>;

function object(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function readConfig(path: string, credential = false): unknown {
	const label = credential ? "private regular MCP credential" : "regular MCP configuration";
	const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
	let fd: number;
	try {
		fd = fs.openSync(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
	} catch {
		throw Error(`Expected a ${label} file: ${path}`);
	}
	try {
		const stat = fs.fstatSync(fd);
		if (!stat.isFile() || (credential && (stat.mode & 0o077) !== 0)) throw Error(`Expected a ${label} file: ${path}`);
		const text = fs.readFileSync(fd, "utf8");
		try {
			return JSON.parse(text);
		} catch {
			// JSON.parse errors can include the source text, including a misplaced credential.
			throw Error(`Invalid JSON in ${path}`);
		}
	} finally {
		fs.closeSync(fd);
	}
}

export function loadMcpConfig(projectDir: string, override?: string): Servers | undefined {
	const path = override ?? join(projectDir, "mcp.json");
	if (override === undefined && !fs.lstatSync(path, { throwIfNoEntry: false })) return undefined;
	const config = readConfig(path);
	if (!object(config) || !object(config.mcpServers) || Object.keys(config).length !== 1)
		throw Error(`${path}: expected an object containing mcpServers`);
	const servers: Servers = Object.create(null);
	for (const [name, entry] of Object.entries(config.mcpServers)) {
		if (!validMcpName(name)) throw Error(`${path}: invalid MCP server name`);
		if (
			!object(entry) ||
			Object.keys(entry).some((key) => key !== "url" && key !== "credential") ||
			!validMcpEndpoint(entry.url)
		)
			throw Error(
				`${path}: MCP server '${name}' requires an HTTP(S) url without user info, query or fragment; only credential is optional`,
			);
		const credential = entry.credential;
		if (credential !== undefined && (!validMcpName(credential) || !entry.url.startsWith("https://")))
			throw Error(`${path}: MCP server '${name}' requires a named credential and HTTPS for bearer authentication`);
		servers[name] = { url: entry.url, credential };
	}
	return servers;
}

export function mcpConnections(servers: Servers | undefined, root = ROOT): Record<string, McpConnection> | undefined {
	if (!servers) return undefined;
	return Object.fromEntries(
		Object.entries(servers).map(([name, { url, credential }]) => {
			if (!credential) return [name, { url }];
			const path = join(root, "mcp-credentials", `${credential}.json`);
			const secret = readConfig(path, true);
			if (
				!object(secret) ||
				secret.url !== url ||
				typeof secret.token !== "string" ||
				!/^[\x21-\x7e]+$/.test(secret.token)
			)
				throw Error(`MCP credential '${credential}' needs a bearer token bound to the exact URL for '${name}'`);
			return [name, { url, token: secret.token }];
		}),
	);
}
