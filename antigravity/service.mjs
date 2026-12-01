import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { createInterface } from "node:readline/promises";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const pkg = "./node_modules/pi-antigravity-acp-provider/src/";
const { AntigravityAcpConnection } = await jiti.import(`${pkg}acp/connection.ts`);
const tokenFile = "/acp-profile/antigravity-acp/acp_token.json";
process.umask(0o077);

async function login() {
	const { HeadlessOAuthRelay } = await jiti.import(`${pkg}acp/headless-oauth.ts`);
	const relay = new HeadlessOAuthRelay();
	const acp = new AntigravityAcpConnection({ cwd: "/tmp", env: relay.env });
	const tty = createInterface({ input: process.stdin, output: process.stdout, terminal: false });
	try {
		const { authMethods } = await acp.initialize();
		if (!authMethods.some((m) => m.id === "oauth-personal")) throw Error();
		const auth = acp.authenticate({ methodId: "oauth-personal" }, undefined, 600000);
		const consent = await Promise.race([auth.then(() => undefined), relay.waitForAuthorization()]);
		if (consent) {
			console.log(`Open this URL and select your Google account:\n${consent.url}`);
			const url = await tty.question("Paste the final localhost URL here (input hidden): ", {
				signal: AbortSignal.timeout(580000),
			});
			await relay.forwardCallback(url, consent);
		}
		await auth;
		if (!existsSync(tokenFile)) throw Error();
		console.log("\nAntigravity Google login ready.");
	} finally {
		tty.close();
		relay.dispose();
		await acp.close();
	}
}

function failure(message) {
	if (/CERTIFICATE_VERIFY_FAILED|unable to get local issuer certificate/i.test(message)) return "tls";
	if (/quota|resource_exhausted|rate limit|\b429\b/i.test(message)) return "quota";
	if (/not advertised|did not confirm|requested entity was not found|permission_denied|\b403\b/i.test(message))
		return "model";
	if (/oauth|unauthenticated|auth.required|credential|\b401\b/i.test(message)) return "login";
	return "provider";
}

async function makeRuntime(id) {
	const { AntigravityRuntime } = await jiti.import(`${pkg}runtime.ts`);
	const { findSessionSelector, selectorValues } = await jiti.import(`${pkg}acp/session-state.ts`);
	if (!existsSync(tokenFile)) throw Error("login");
	// Pinned 0.1.23 connection hook applies to new/load/resume. The pinned ACP
	// server interprets [] as an empty allowlist, not its default tool set.
	if (typeof AntigravityAcpConnection.prototype.sessionToolMetadata !== "function")
		throw Error("Unsupported ACP tool policy");
	class RestrictedConnection extends AntigravityAcpConnection {
		sessionToolMetadata() {
			return { antigravity: { enabledTools: [] } };
		}
		async newSession(...args) {
			const init = await this.initialize();
			if (init.agentInfo?.version !== "1.5.2") throw Error("Unsupported ACP runtime");
			try {
				await this.authenticate({ methodId: "oauth-personal" }, args[1], 30000);
			} catch (e) {
				if (failure(e.message) === "tls") throw e;
				throw Error("Google OAuth authentication failed");
			}
			const session = await super.newSession(...args);
			const selector = findSessionSelector(session, "model");
			if (!selector || !selectorValues(selector).some((o) => o.value === id)) throw Error("Model not advertised");
			return session;
		}
		prompt(params, signal) {
			if (findSessionSelector(this.getSessionState(params.sessionId), "model")?.currentValue !== id)
				throw Error("ACP did not confirm model selection");
			return super.prompt(params, signal);
		}
	}
	return new AntigravityRuntime(
		(opts) =>
			new RestrictedConnection({
				...opts,
				env: { ...opts.env, GEMINI_HOME: "/acp-profile", BROWSER: "/bin/false" },
				handlers: { ...opts.handlers, onPermission: async () => ({ outcome: { outcome: "cancelled" } }) },
			}),
	);
}

async function generate(runtime, id, context, options) {
	const model = {
		api: "antigravity-acp",
		provider: "antigravity-acp",
		id,
		reasoning: false,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
	const { stream } = runtime.stream(model, context, options);
	for await (const event of stream) {
		if (event.type === "error") throw Error(event.error.errorMessage);
		if (event.type === "done") return event;
	}
	throw Error("Missing model response");
}

async function check(id) {
	const runtime = await makeRuntime(id);
	try {
		const event = await generate(
			runtime,
			id,
			{ messages: [{ role: "user", content: "Reply with OK.", timestamp: Date.now() }] },
			{},
		);
		if (event.reason !== "stop" || !event.message.content.some((c) => c.type === "text" && c.text.trim()))
			throw Error();
		console.log(`Authenticated model returned text: ${id}`);
	} finally {
		await runtime.close();
	}
}

async function serve(ids) {
	const runtimes = new Map(await Promise.all(ids.map(async (id) => [id, await makeRuntime(id)])));
	const server = createServer(async (req, res) => {
		const abort = new AbortController();
		res.on("close", () => {
			if (!res.writableEnded) abort.abort();
		});
		try {
			if (req.method !== "POST" || req.url !== "/") throw Error();
			const chunks = [];
			let size = 0;
			for await (const chunk of req) {
				size += chunk.length;
				if (size > 32 * 1024 * 1024) throw Error();
				chunks.push(chunk);
			}
			const { id, context, sessionId } = JSON.parse(Buffer.concat(chunks).toString());
			const runtime = runtimes.get(id);
			if (!runtime) throw Error("Model not advertised");
			res.end(JSON.stringify(await generate(runtime, id, context, { sessionId, signal: abort.signal })));
		} catch (e) {
			res.writeHead(502).end(failure(e.message));
		}
	});
	process.stdin.once("end", () => process.exit(0)); // Docker kills the entire container when PID 1 exits.
	process.stdin.resume();
	server.listen("/channel/acp.sock", () => console.log("ready"));
}

try {
	if (process.argv[2] === "login") await login();
	else if (process.argv[2] === "check") await check(process.argv[3]);
	else if (process.argv[2] === "serve") await serve(process.argv.slice(3));
	else throw Error("Invalid operation");
} catch (e) {
	console.error(
		e.message === "login"
			? "Run pistick auth login antigravity-acp first."
			: `Antigravity setup failed: ${failure(e.message)}`,
	);
	process.exitCode = 1;
}
