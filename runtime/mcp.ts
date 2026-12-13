import { defineExtension, defineTool, type Extension, type Registry } from "@earendil-works/pi-durable";
import {
	createMcpToolName,
	limitMcpContent,
	McpClient,
	mcpNamespace,
	normalizeMcpInputSchema,
	StreamableHttpTransport,
	toMcpModelContent,
} from "@earendil-works/pi-mcp";
import { type McpConnection, RunFailure } from "./protocol.ts";

export function connectMcp(
	registry: Registry,
	servers: Record<string, McpConnection> = {},
	progress: (message: string) => void,
) {
	const clients: McpClient[] = [];
	let closing = false;
	const close = () => {
		closing = true;
		return Promise.allSettled(clients.map((client) => client.close()));
	};
	const extensions: Extension[] = [];
	async function discover(server: string, { url, token }: McpConnection) {
		const namespace = { name: mcpNamespace(server), description: `Tools from MCP server '${server}'.` };
		const pending = defineExtension({ name: namespace.name, namespace: { ...namespace, pending: true } });
		registry.install(pending);
		extensions.push(pending);
		const client = new McpClient({
			name: "pi-pets",
			version: "1",
			connectTimeoutMs: 10000,
			requestTimeoutMs: 60000,
		});
		clients.push(client);
		try {
			await client.connect(
				new StreamableHttpTransport({
					url,
					headers: token ? { Authorization: `Bearer ${token}` } : undefined,
					fetch: (input, init) => fetch(input, { ...init, redirect: "error" }),
					openGetStream: false,
				}),
			);
			const listed = client.serverCapabilities?.tools
				? await client.listTools({ signal: AbortSignal.timeout(30000) })
				: [];
			const tools = listed.map((tool) => {
				// A sanitized name must never rebind to another remote tool after a restart.
				const name = createMcpToolName(server, tool.name, () => /[^A-Za-z0-9_]/.test(tool.name));
				return defineTool({
					name,
					description: tool.description ?? `${server}: ${tool.name}`,
					parameters: normalizeMcpInputSchema(tool.inputSchema),
					replay: "unsafe",
					async execute(args, _api, context) {
						try {
							const result = await client.callTool(tool.name, args as Record<string, unknown>, {
								signal: context.abortSignal,
							});
							const { content } = await limitMcpContent(await toMcpModelContent(server, result));
							return { output: content, isError: result.isError };
						} catch {
							throw Error(`MCP call to '${name}' failed`);
						}
					},
				});
			});
			if (new Set(tools.map((t) => t.name)).size !== tools.length) throw Error("Duplicate MCP tool names");
			registry.install(defineExtension({ name: namespace.name, namespace, tools }));
		} catch {
			if (closing) return;
			// Replacing the pending namespace wakes parked calls with tool_unavailable.
			const description = `MCP server '${server}' unavailable: tool discovery failed`;
			registry.install(defineExtension({ name: namespace.name, namespace: { name: namespace.name, description } }));
			progress(`Warning: ${description}`);
			return new RunFailure(
				`Could not initialize tools from MCP server '${server}'; check its endpoint, credential and availability from the agent container`,
			);
		}
	}
	const ready = Promise.all(Object.entries(servers).map(([name, config]) => discover(name, config))).then((results) =>
		results.find((result) => result !== undefined),
	);
	// Discovery can fail while the harness is still opening.
	ready.catch(() => {});
	return { extensions, ready, close };
}
