import { request } from "node:http";
import {
	createAssistantMessageEventStream,
	type Model,
	type Provider,
	type StreamOptions,
	type TranscriptContext,
} from "@earendil-works/pi-ai";

export const acpProviderId = "antigravity-acp";
const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const failures = {
	quota: "Antigravity quota exceeded or rate limited",
	model: "Antigravity model unavailable for this account or selection not confirmed",
	login: "Antigravity authentication failed; run pistick auth login antigravity-acp",
	tls: "Antigravity TLS certificate verification failed",
	provider: "Antigravity ACP request failed",
};

export function antigravityProvider(ids: string[], diagnostic: (text: string) => void): Provider<typeof acpProviderId> {
	const catalog: Model<typeof acpProviderId>[] = [...new Set(ids)].map((id) => ({
		id,
		name: id,
		api: acpProviderId,
		provider: acpProviderId,
		baseUrl: "",
		reasoning: false,
		input: ["text"],
		cost,
		contextWindow: 1_000_000,
		maxTokens: 65_536,
	}));
	function stream(model: Model<typeof acpProviderId>, context: TranscriptContext, options?: StreamOptions) {
		const events = createAssistantMessageEventStream();
		const fail = (reason: keyof typeof failures) => {
			const errorMessage = `${failures[reason]} (${model.id})`;
			if (!options?.signal?.aborted) diagnostic(errorMessage);
			const stopReason = options?.signal?.aborted ? "aborted" : "error";
			events.push({
				type: "error",
				reason: stopReason,
				error: {
					role: "assistant",
					content: [],
					api: model.api,
					provider: model.provider,
					model: model.id,
					usage: { ...cost, totalTokens: 0, cost: { ...cost, total: 0 } },
					stopReason,
					errorMessage,
					timestamp: Date.now(),
				},
			});
			events.end();
		};
		const req = request(
			{ socketPath: "/channel/acp.sock", path: "/", method: "POST", signal: options?.signal },
			async (res) => {
				try {
					const chunks: Buffer[] = [];
					for await (const chunk of res) chunks.push(chunk);
					const data = Buffer.concat(chunks).toString();
					if (res.statusCode !== 200)
						return fail(Object.hasOwn(failures, data) ? (data as keyof typeof failures) : "provider");
					const event = JSON.parse(data);
					if (event.type !== "done" || event.message.model !== model.id) throw Error();
					events.push(event);
					events.end();
				} catch {
					fail("provider");
				}
			},
		);
		req.on("error", () => fail("provider"));
		req.end(JSON.stringify({ id: model.id, context, sessionId: options?.sessionId }));
		return events;
	}
	return {
		id: acpProviderId,
		name: "Google Antigravity (ACP)",
		auth: { apiKey: { name: "Dedicated Google login", resolve: async () => ({ auth: {}, source: "ACP socket" }) } },
		getModels: () => catalog,
		stream,
		streamSimple: stream,
	};
}
