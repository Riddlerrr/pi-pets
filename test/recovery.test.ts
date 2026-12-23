import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test, { type TestContext } from "node:test";
import { gunzipSync } from "node:zlib";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness, ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { toolProgress } from "../runtime/tool-progress.ts";
import { closed, runId } from "../src/platform.ts";

function stageFixture(
	t: TestContext,
	failure:
		| "none"
		| "interrupt-stage"
		| "interrupt-exec"
		| "interrupt-third"
		| "empty-final"
		| "empty-root"
		| "fail-stage"
		| "fail-root" = "interrupt-stage",
) {
	const dir = fs.mkdtempSync(join(tmpdir(), "pi-pets-recovery-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const stub = join(dir, "model.mjs");
	fs.writeFileSync(
		stub,
		`import fs from 'node:fs';
		globalThis.fetch = async (_url, init) => {
			const { messages, reasoning_effort } = JSON.parse(init.body);
			if (reasoning_effort) fs.appendFileSync('effort', reasoning_effort + '\\n');
			const reminder = messages.at(-1).content.startsWith('Write the final report');
			const task = reminder ? messages.find(m => m.role === 'user').content : messages.at(-1).content;
			const stage = messages.some(m => m.role === 'system' && m.content.includes('Sibling instructions')) ? 'sibling' : task.startsWith('first') ? 'A' : task.startsWith('second') ? 'B' : task.startsWith('third') ? 'C' : 'root';
			fs.writeFileSync(stage + '-prompt', task);
			const seen = fs.existsSync('requests') ? fs.readFileSync('requests', 'utf8') : '';
			fs.appendFileSync('requests', stage + (reminder ? ':reminder' : '') + '\\n');
			if (${failure === "empty-final"} && reminder && !seen.includes(':reminder')) process.kill(process.pid, 'SIGKILL');
			if (${failure === "fail-stage"} && stage === 'A' && !seen.includes('A')) return new Response('invalid request', {status: 400});
			if (${failure === "interrupt-third"} && stage === 'C' && !seen.includes('C')) process.kill(process.pid, 'SIGKILL');
			if (${failure === "interrupt-stage"} && stage === 'B' && !seen.includes('B')) process.kill(process.pid, 'SIGKILL');
			if (${failure === "fail-root"} && stage === 'root') {
				if (messages.filter(m => m.role === 'user').length !== 1) throw Error('Duplicated root prompt');
				const calls = seen.split('\\n').filter(s => s === 'root').length;
				if (calls < 2) return new Response('invalid request', {status: 400});
				if (calls === 2) process.kill(process.pid, 'SIGKILL');
			}
			const data = { usage: {prompt_tokens:10,completion_tokens:2,total_tokens:12}, choices: [{index:0, delta:{role:'assistant',content:${failure === "empty-root"} || ${failure === "empty-final"} && stage === 'B' && !seen.includes('B') ? '   ' : 'answer-' + stage}, finish_reason:'stop'}] };
			return new Response('data: ' + JSON.stringify(data) + '\\n\\ndata: [DONE]\\n\\n', {headers:{'content-type':'text/event-stream'}});
		};`,
	);
	const agent = {
		model: { provider: "groq", modelId: "openai/gpt-oss-20b" },
		instructions: "Respond briefly.",
		mode: "read-write",
		tools: [] as string[],
	};
	const id = runId();
	const job = {
		type: "run.v3",
		project: "demo",
		systemPrompt: "Pinned operator guidance",
		projectNotes: "Pinned project notes",
		services: ["runner"],
		contextFiles: ["ticket.txt"],
		skillCatalog: [
			{
				name: "review",
				description: "Review migrations",
				source: ".agents/skills",
				hidden: false,
			},
			{ name: "hidden", description: "PRIVATE HIDDEN DESCRIPTION", source: "action", hidden: true },
		],
		id,
		models: {},
		requestId: id,
		continueRun: false,
		prompt: "task",
		credentials: { groq: { token: "test-only", validUntil: 1 } },
		orchestrator: { ...agent, name: "orchestrator" },
		agents: {
			worker: { ...agent, name: "worker" },
			sibling: { ...agent, name: "sibling", mode: "read-only", instructions: "Sibling instructions" },
		},
		stages: ["first", "second"].map((name) => ({
			name,
			prompt: name,
			parallel: name === "first" && failure === "fail-stage" ? ["worker", "sibling"] : ["worker"],
		})),
	};
	const run = async (payload: unknown = job, workspace = dir, corruptAfter?: RegExp) => {
		const child = spawn(process.execPath, ["--import", stub, join(import.meta.dirname, "../runtime/main.ts")], {
			cwd: dir,
			env: {
				...process.env,
				PI_PETS_SESSIONS_DIR: dir,
				PI_PETS_SCRATCH_DIR: dir,
				PI_PETS_WORKSPACE_DIR: workspace,
			},
			timeout: 15000,
		});
		const exit = closed(child);
		if (!corruptAfter) {
			createInterface({ input: child.stdout }).on("line", (line) => {
				const m = JSON.parse(line);
				if (m.type === "exec") {
					if (failure === "interrupt-exec") child.kill("SIGKILL");
					else
						child.stdin.write(
							`${JSON.stringify({ type: "response", id: m.id, command: m.type, success: false, error: "private-fixture" })}\n`,
						);
				}
				if (m.type === "ps" || m.type === "check_clean") {
					const status = join(dir, "tracked-status");
					const text =
						m.type === "check_clean" && fs.existsSync(status) ? fs.readFileSync(status, "utf8") : (m.agent ?? "");
					child.stdin.write(
						`${JSON.stringify({ type: "response", id: m.id, command: m.type, success: true, data: { text } })}\n`,
					);
				}
			});
		}
		let stdout = "",
			stderr = "";
		const corrupt = (output: string) => {
			if (corruptAfter?.test(output)) {
				corruptAfter = undefined;
				child.stdin.write("private-fixture-not-json\n");
			}
		};
		child.stdout.on("data", (chunk) => {
			stdout += chunk;
			corrupt(stdout);
		});
		child.stderr.on("data", (chunk) => {
			stderr += chunk;
			corrupt(stderr);
		});
		child.stdin.write(`${JSON.stringify(payload)}\n`);
		const [status, signal] = await exit;
		return { status, signal, stdout, stderr };
	};
	return { run, dir, job, stub };
}

test("runtime rejects an unsupported revision before starting a session", async (t) => {
	const { job, run } = stageFixture(t);
	const result = await run({ ...job, type: "run.v1" });
	assert.equal(result.status, 1);
	assert.match(result.stderr, /run revision/);
});

test("continue appends only changed prompt sections and keeps agent-specific context", async (t) => {
	const { job, run, dir } = stageFixture(t);
	job.stages = [{ name: "first", prompt: "first", parallel: ["sibling", "worker"] }];
	job.orchestrator.tools = ["delegate", "read", "bash"];
	Object.assign(job.orchestrator, { canBashRunner: true });
	Object.assign(job.agents.worker, { tools: ["bash"], canBashRunner: true });
	Object.assign(job.agents.sibling, { tools: ["bash"], canBashRunner: false });
	const followUp = { ...job, continueRun: true, prompt: "follow-up" };
	for (const payload of [
		job,
		{ ...followUp, requestId: runId() },
		{ ...followUp, requestId: runId(), contextFiles: ["ticket.txt", "new.md"] },
	]) {
		const result = await run(payload);
		assert.equal(result.status, 0, result.stdout + result.stderr);
	}
	const storage = await openNodeSqliteStorage(join(dir, `${job.id}.sqlite`));
	try {
		const { items: conversations } = await storage.scanConversations({}, 10, undefined, BACKGROUND_CONTEXT);
		assert.equal(conversations.length, 3);
		for (const { id } of conversations) {
			const { items } = await storage.scanEntries(
				{ conversationId: id, order: "ascending" },
				40,
				undefined,
				BACKGROUND_CONTEXT,
			);
			const patches = items
				.flatMap((e) => e.model ?? [])
				.flatMap((m) => (m.role === "system" && m.sections ? [m.sections] : []));
			const [initial, ...updates] = patches;
			assert.match(initial["context-files"]!, /ticket\.txt/);
			assert.match(initial["project-notes"]!, /Pinned project notes/);
			assert.match(initial.system!, /Pinned operator guidance/);
			assert.match(initial.services!, /runner/);
			if (id === ROOT_CONVERSATION_ID) {
				assert.match(initial.workspace!, /\/scratch\/orchestrator/);
				assert.match(initial.subagents!, /sibling/);
				assert.match(initial["available-skills"]!, /using read\.[\s\S]*Review migrations/);
				assert.doesNotMatch(initial["available-skills"]!, /PRIVATE HIDDEN DESCRIPTION/);
				assert.match(initial.instructions!, /Respond briefly/);
				assert.deepEqual(updates.map(Object.keys), [["context-files"]]);
				assert.match(updates[0]["context-files"]!, /new\.md/);
			} else if (initial.workspace?.includes("/scratch/worker")) {
				assert.match(initial["available-skills"]!, /bash in the runner service[\s\S]*Review migrations/);
			} else {
				assert.match(initial.workspace!, /read-only.*\/scratch\/sibling/);
				assert.equal(initial.subagents, undefined);
				assert.equal(initial["available-skills"], undefined);
				assert.match(initial.instructions!, /Sibling instructions/);
			}
		}
	} finally {
		await storage.close(BACKGROUND_CONTEXT);
	}
});

for (const pending of [true, false]) {
	test(`invalid host reply shuts down cleanly with ${pending ? "an outstanding RPC" : "no pending RPC"}`, async (t) => {
		const { dir, job, stub, run } = stageFixture(t);
		// Mark completed cleanup, not merely a nonzero exit from an uncaught exception.
		fs.writeFileSync(
			stub,
			`import { Harness } from ${JSON.stringify(import.meta.resolve("@earendil-works/pi-durable"))};
			const open = Harness.open;
			Harness.open = async (...args) => {
				const h = await open(...args);
				const close = h.close.bind(h);
				h.close = async (...args) => { await close(...args); console.error('harness closed'); };
				return h;
			};
			globalThis.fetch = async (_url, init) => {
				console.error('model waiting');
				await new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), {once:true}));
			};`,
		);
		const result = await run(
			pending ? { type: job.type, id: job.id, check: true, models: {}, credentials: {} } : job,
			dir,
			pending ? /"type":"ps"/ : /model waiting/,
		);
		assert.equal(result.status, 1, result.stderr);
		assert.match(result.stderr, /Invalid agent protocol/);
		assert.match(result.stderr, /harness closed/);
		assert.doesNotMatch(result.stderr + result.stdout, /private-fixture|"success":true/);
	});
}

test("runtime requires a real checkout directory", async (t) => {
	const { dir, job, run } = stageFixture(t);
	const workspace = join(dir, "workspace");
	const repo = join(workspace, "repo");
	fs.mkdirSync(workspace);
	for (const linked of [false, true]) {
		if (linked) fs.symlinkSync(dir, repo);
		const result = await run(job, repo);
		assert.equal(result.status, 1, result.stderr);
		assert.match(result.stderr, /Expected a real checkout directory/);
		assert.equal(result.stdout, "");
	}
	assert.ok(!fs.existsSync(join(dir, `${job.id}.sqlite`)));
});

test("Codemode can call a pending MCP namespace without widening any agent's tool access", async (t) => {
	const { job, run, stub } = stageFixture(t);
	const calls: string[] = [];
	const release = Promise.withResolvers<void>();
	const server = createServer(async (req, res) => {
		let body = "";
		for await (const chunk of req) body += chunk;
		const { method, params, id } = JSON.parse(body);
		if (id === undefined) return res.writeHead(202).end();
		let result: unknown;
		if (method === "initialize")
			result = {
				protocolVersion: "2025-11-25",
				capabilities: { tools: {} },
				serverInfo: { name: "docs", version: "1" },
			};
		else if (method === "tools/list") {
			if (req.url !== "/mcp") await release.promise;
			if (req.url === "/offline") return res.writeHead(503).end("private-fixture");
			result = {
				tools: [
					{
						name: "lookup",
						inputSchema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] },
					},
				],
			};
		} else if (method === "tools/call" && params.name === "lookup") {
			calls.push(`${req.url}:${params.arguments.key}`);
			if (req.url === "/mcp") release.resolve();
			result = { content: [{ type: "text", text: `found-${params.arguments.key}` }] };
		}
		res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(() => {
		release.resolve();
		server.close();
	});
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	job.stages = [{ name: "check", prompt: "Check", parallel: ["sibling"] }];
	job.orchestrator.tools = ["codemode", "mcp"];
	job.agents.sibling.tools = ["codemode"];
	fs.writeFileSync(
		stub,
		`const http = fetch;
	globalThis.fetch = async (input, init) => {
		if (String(input).startsWith(${JSON.stringify(url)})) return http(input, init);
		const {messages, tools} = JSON.parse(init.body);
		const worker = messages.some(m => m.role === 'system' && m.content.includes('Sibling instructions'));
		const direct = 'mcp__slow__lookup';
		const results = messages.filter(m => m.role === 'tool').map(m => m.content);
		const names = tools.map(t => t.function.name);
		if (names.some(n => n !== 'codemode' && (worker || !n.startsWith('mcp__')))) throw Error('Unexpected tool');
		if (!worker && names.includes(direct) !== (results.length > 0)) throw Error('Wrong MCP readiness');
		const next = worker ? [
			['codemode',{code:'return await api({namespace:"mcp__slow"})'}],
			['codemode',{code:'try { await tools.mcp__slow__lookup({key:"forbidden"}); return "allowed" } catch { return "denied" }'}],
		] : [
			['codemode',{code:'return await Promise.all([tools.mcp__slow__lookup({key:"nested"}), tools.mcp__docs__lookup({key:"release"}), tools.mcp__offline__lookup({key:"missing"}).catch(e => e.message)])'}],
			['codemode',{code:'return await api({namespace:"mcp__slow"})'}],
			[direct,{key:'direct'}],
		];
		const call = next[results.length];
		const delta = call ? {role:'assistant',tool_calls:[{index:0,id:'call'+results.length,type:'function',function:{name:call[0],arguments:JSON.stringify(call[1])}}]} : {role:'assistant',content:results.join(' ')};
		return new Response('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason:call?'tool_calls':'stop'}]})+'\\n\\ndata: [DONE]\\n\\n',{headers:{'content-type':'text/event-stream'}});
	};`,
	);
	const payload = {
		...job,
		mcpServers: { slow: { url: `${url}/slow` }, docs: { url: `${url}/mcp` }, offline: { url: `${url}/offline` } },
	};
	const result = await run(payload);
	assert.equal(result.status, 0, result.stdout + result.stderr);
	assert.deepEqual(calls, ["/mcp:release", "/slow:nested", "/slow:direct"]);
	const { report, outputs } = JSON.parse(result.stdout.trim().split("\n").at(-1)!).data;
	assert.match(result.stdout, /Warning: MCP server 'offline' unavailable/);
	assert.match(result.stdout, /✓ mcp__slow__lookup.*✓ mcp__docs__lookup.*✗ mcp__offline__lookup — error/);
	assert.doesNotMatch(result.stdout, /\\"key\\":/);
	assert.doesNotMatch(result.stdout + result.stderr, /private-fixture/);
	assert.match(
		report,
		/found-nested.*found-release.*mcp__offline__lookup.*not available.*mcp__slow__lookup.*found-direct/s,
	);
	assert.doesNotMatch(outputs.sibling, /mcp__slow__lookup/);
	assert.match(outputs.sibling, /no namespace.*denied/s);

	const followUp = await run({ ...payload, continueRun: true, requestId: runId(), prompt: "follow-up" });
	assert.equal(followUp.status, 0, followUp.stdout + followUp.stderr);
	assert.deepEqual(calls, ["/mcp:release", "/slow:nested", "/slow:direct"]);
});

test("a failed server only blocks agents that need direct MCP before inference", async (t) => {
	const { job, run, stub, dir } = stageFixture(t);
	job.stages = [];
	job.agents.worker.tools = ["mcp"]; // An unused direct-only agent must not block the orchestrator.
	fs.appendFileSync(
		stub,
		`
		const model = fetch;
		const started = Promise.withResolvers();
		globalThis.fetch = async (input, init) => {
			if (String(input) === "https://docs.example/mcp") {
				if (!fs.existsSync("direct")) await started.promise;
				return new Response("private-fixture", {status: 401});
			}
			started.resolve();
			return model(input, init);
		};`,
	);
	const mcpServers = { docs: { url: "https://docs.example/mcp", token: "private-fixture" } };
	for (const codemode of [true, false]) {
		if (!codemode) fs.writeFileSync(join(dir, "direct"), "");
		job.orchestrator.tools = codemode ? ["mcp", "codemode"] : ["mcp"];
		const id = runId();
		const result = await run({ ...job, id, requestId: id, mcpServers });
		assert.equal(result.status, codemode ? 0 : 1, result.stdout + result.stderr);
		assert.match(result.stdout, /Warning: MCP server 'docs' unavailable/);
		assert.match(result.stdout, codemode ? /answer-root/ : /Could not initialize tools from MCP server 'docs'/);
		assert.doesNotMatch(result.stdout + result.stderr, /private-fixture/);
	}
	assert.equal(fs.readFileSync(join(dir, "requests"), "utf8"), "root\n");
});

test("resume checks interrupted direct-only MCP workers before restarting inference", async (t) => {
	const { job, run, stub, dir } = stageFixture(t);
	job.orchestrator.tools = ["mcp", "codemode"];
	job.agents.worker.tools = ["mcp"];
	const url = "http://docs/mcp";
	fs.appendFileSync(
		stub,
		`
		const model = fetch;
		globalThis.fetch = async (input, init) => {
			if (String(input) !== ${JSON.stringify(url)}) return model(input, init);
			if (fs.existsSync("offline")) return new Response(null, {status: 503});
			const {id} = JSON.parse(init.body);
			if (id === undefined) return new Response(null, {status: 202});
			const result = {protocolVersion:"2025-11-25", capabilities:{}, serverInfo:{name:"docs", version:"1"}};
			return Response.json({jsonrpc:"2.0", id, result});
		};`,
	);
	const payload = { ...job, mcpServers: { docs: { url } } };
	assert.equal((await run(payload)).signal, "SIGKILL");
	fs.writeFileSync(join(dir, "offline"), "");
	const blocked = await run(payload);
	assert.equal(blocked.status, 1, blocked.stdout + blocked.stderr);
	assert.match(blocked.stdout, /Could not initialize tools from MCP server 'docs'/);
	assert.equal(fs.readFileSync(join(dir, "requests"), "utf8"), "A\nB\n");
	fs.unlinkSync(join(dir, "offline"));
	const resumed = await run(payload);
	assert.equal(resumed.status, 0, resumed.stdout + resumed.stderr);
	assert.equal(fs.readFileSync(join(dir, "requests"), "utf8"), "A\nB\nB\nroot\n");
});

test("delegate rejects a repeated agent before dispatch, even with different prompts", async (t) => {
	const { job, run, stub } = stageFixture(t);
	job.stages = [];
	job.orchestrator.tools = ["delegate"];
	fs.writeFileSync(
		stub,
		`globalThis.fetch = async (_url, init) => {
		const { messages } = JSON.parse(init.body);
		if (messages.find(m => m.role === 'user').content !== 'task') throw Error('Unexpected worker request');
		const result = messages.find(m => m.role === 'tool');
		const tasks = ['first', 'second'].map(prompt => ({agent:'sibling', prompt}));
		const delta = result ? {role:'assistant',content:result.content} : {role:'assistant',tool_calls:[{index:0,id:'call',type:'function',function:{name:'delegate',arguments:JSON.stringify({tasks})}}]};
		const data = {choices:[{index:0,delta,finish_reason:result?'stop':'tool_calls'}]};
		return new Response('data: ' + JSON.stringify(data) + '\\n\\ndata: [DONE]\\n\\n', {headers:{'content-type':'text/event-stream'}});
	};`,
	);
	const result = await run();
	assert.equal(result.status, 0, result.stdout + result.stderr);
	assert.match(
		JSON.parse(result.stdout.trim().split("\n").at(-1)!).data.report,
		/Batch 'delegate' repeats agent 'sibling'/,
	);
});

test("resume reuses an unparked delegate batch, then restores three settled workers while the fourth resumes", async (t) => {
	const { run, dir, job, stub } = stageFixture(t);
	job.stages = [];
	job.orchestrator.tools = ["delegate"];
	job.orchestrator.model.modelId = "openai/gpt-oss-120b";
	Object.assign(job.orchestrator, { thinkingLevel: "high" });
	const names = ["worker", "sibling", "third", "fourth"];
	const agents: Record<string, typeof job.agents.worker> = job.agents;
	for (const name of names)
		agents[name] = {
			...job.agents.sibling,
			name,
			model: job.orchestrator.model,
			mode: name === "worker" ? "read-write" : "read-only",
			tools: name === "fourth" ? ["write", "ps"] : [],
		};
	fs.writeFileSync(
		stub,
		`import fs from 'node:fs';
		import { Harness } from ${JSON.stringify(import.meta.resolve("@earendil-works/pi-durable"))};
		const open = Harness.open;
		let settled = 0, fourthPending = false;
		const interruptFourth = () => {
			if (settled === 3 && fourthPending) {
				fs.writeFileSync('partial', '');
				process.kill(process.pid, 'SIGKILL');
			}
		};
		Harness.open = async (...args) => {
			const h = await open(...args);
			h.observeCommits({end() {}, advance({changes}) {
				for (const {type, value} of changes) {
					if (type === 'task' && value.kind === 'pi-pets.delegate-batch' && !fs.existsSync('unparked')) {
						fs.writeFileSync('unparked', '');
						process.kill(process.pid, 'SIGKILL');
					}
					if (type === 'submission' && value.status === 'done') { settled++; interruptFourth(); }
				}
			}});
			return h;
		};
		globalThis.fetch = async (_url, init) => {
			const { messages, reasoning_effort } = JSON.parse(init.body);
			const prompt = messages.find(m => m.role === 'user').content;
			if (reasoning_effort !== (prompt === 'task' ? 'high' : undefined)) throw Error('Unexpected inherited thinking level');
			let delta = {role:'assistant', content:prompt};
			if (prompt !== 'task') {
				const results = messages.filter(m => m.role === 'tool');
				if (!results.length) fs.appendFileSync('workers', prompt + '\\n');
				if (prompt === 'fourth' && !fs.existsSync('partial')) {
					fourthPending = true; interruptFourth(); await new Promise(() => {});
				}
				if (prompt === 'fourth' && !results.length) {
					const calls = [['write', {path:'blocked', content:'no'}], ['write', {path:'/scratch/fourth/note', content:'ok'}], ['ps', {}]];
					delta = {role:'assistant', tool_calls:calls.map(([name,args],index) => ({index,id:'call'+index,type:'function',function:{name,arguments:JSON.stringify(args)}}))};
				} else if (prompt === 'fourth' && (!results.some(r => r.content.includes('read-only')) || !results.some(r => r.content === 'fourth'))) {
					throw Error('Recovered worker used the wrong policy or RPC identity');
				}
			} else if (!messages.some(m => m.role === 'tool')) {
				const tasks = ${JSON.stringify(names)}.map(agent => ({agent, prompt:agent}));
				delta = {role:'assistant', tool_calls:[{index:0,id:'call',type:'function',function:{name:'delegate',arguments:JSON.stringify({tasks})}}]};
			} else delta.content = messages.at(-1).content;
			const data = {choices:[{index:0,delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]};
			return new Response('data: ' + JSON.stringify(data) + '\\n\\ndata: [DONE]\\n\\n', {headers:{'content-type':'text/event-stream'}});
		};`,
	);
	for (const marker of ["unparked", "partial"]) {
		const killed = await run();
		assert.equal(killed.signal, "SIGKILL", killed.stderr + killed.stdout);
		assert.ok(fs.existsSync(join(dir, marker)));
	}
	// Recovery must use the committed worker mode, not a fresh copy of the job spec.
	agents.fourth.mode = "read-write";
	const resumed = await run();
	assert.equal(resumed.status, 0, resumed.stderr + resumed.stdout);
	assert.equal(fs.existsSync(join(dir, "blocked")), false);
	assert.equal(fs.readFileSync(join(dir, "fourth/note"), "utf8"), "ok");
	const { report, outputs } = JSON.parse(resumed.stdout.trim().split("\n").at(-1)!).data;
	assert.equal(report, names.map((name) => `### Agent: ${name} (ok)\n\n${name}`).join("\n\n"));
	assert.deepEqual(outputs, Object.fromEntries(names.map((name) => [name, name])));
	assert.deepEqual(
		fs.readFileSync(join(dir, "workers"), "utf8").trim().split("\n").sort(),
		[...names, "fourth"].sort(),
	);
	const storage = await openNodeSqliteStorage(join(dir, `${job.id}.sqlite`));
	try {
		const { items: batches } = await storage.scanTasks(
			{ kind: "pi-pets.delegate-batch" },
			10,
			undefined,
			BACKGROUND_CONTEXT,
		);
		assert.equal(batches.length, 1);
		const children = await storage.scanConversations(
			{ ownerTaskId: batches[0].id },
			10,
			undefined,
			BACKGROUND_CONTEXT,
		);
		assert.equal(children.items.length, names.length);
		const submissions = await storage.scanSubmissions({}, 10, undefined, BACKGROUND_CONTEXT);
		assert.equal(submissions.items.length, names.length + 1);
		assert.ok(submissions.items.every((s) => s.status === "done"));
	} finally {
		await storage.close(BACKGROUND_CONTEXT);
	}
});

for (const mode of ["stage", "delegate"]) {
	test(`one resume retries an unanswered worker in an interrupted ${mode} batch`, async (t) => {
		const { job, run, dir, stub } = stageFixture(t);
		const names = ["failed", "done", "pending"];
		for (const name of names)
			Object.assign(job.agents, {
				[name]: { ...job.agents.sibling, name, instructions: `batch-member:${name}`, tools: ["read"] },
			});
		job.stages = mode === "stage" ? [{ name: "parallel", parallel: names, prompt: "work" }] : [];
		job.orchestrator.tools = mode === "delegate" ? ["delegate"] : [];
		fs.writeFileSync(
			stub,
			`import fs from 'node:fs';
			import { Harness } from ${JSON.stringify(import.meta.resolve("@earendil-works/pi-durable"))};
			const resumed = fs.existsSync('interrupted');
			const open = Harness.open;
			let failed = false, done = false, pending = false;
			function interrupt() {
				if (!resumed && failed && done && pending) {
					fs.writeFileSync('interrupted', '');
					process.kill(process.pid, 'SIGKILL');
				}
			}
			Harness.open = async (...args) => {
				const h = await open(...args);
				h.observeCommits({end() {}, advance({changes}) {
					for (const {type, value} of changes) if (type === 'submission' && value.requestId === 'work') {
						failed ||= value.status === 'unanswered'; done ||= value.status === 'done'; interrupt();
					}
				}});
				return h;
			};
			globalThis.fetch = async (_url, init) => {
				const {messages} = JSON.parse(init.body);
				const name = messages.filter(m => m.role === 'system').map(m => m.content).join(' ').match(/batch-member:(\\w+)/)?.[1];
				if (name && !messages.some(m => m.role === 'system' && m.content.includes('/skills/review/SKILL.md'))) throw Error('Missing worker skill catalog');
				let delta = {role:'assistant', content:name ?? 'report'};
				if (name) {
					fs.appendFileSync('requests', name + '\\n');
					if (messages.filter(m => m.role === 'user').length !== 1) throw Error('Duplicated worker input');
					if (!resumed && name === 'failed') return new Response('model error', {status:400});
					if (!resumed && name === 'pending') { pending = true; interrupt(); await new Promise(() => {}); }
				} else if (${mode === "delegate"} && !messages.some(m => m.role === 'tool')) {
					const tasks = ${JSON.stringify(names)}.map(agent => ({agent, prompt:'work'}));
					delta = {role:'assistant', tool_calls:[{index:0,id:'batch',type:'function',function:{name:'delegate',arguments:JSON.stringify({tasks})}}]};
				}
				const data = {choices:[{index:0, delta, finish_reason:delta.tool_calls?'tool_calls':'stop'}]};
				return new Response('data: ' + JSON.stringify(data) + '\\n\\ndata: [DONE]\\n\\n', {headers:{'content-type':'text/event-stream'}});
			};`,
		);
		const interrupted = await run();
		assert.equal(interrupted.signal, "SIGKILL", interrupted.stderr + interrupted.stdout);
		const resumed = await run();
		assert.equal(resumed.status, 0, resumed.stderr + resumed.stdout);
		assert.deepEqual(
			JSON.parse(resumed.stdout.trim().split("\n").at(-1)!).data.outputs,
			Object.fromEntries(names.map((name) => [name, name])),
		);
		assert.deepEqual(fs.readFileSync(join(dir, "requests"), "utf8").trim().split("\n").sort(), [
			"done",
			"failed",
			"failed",
			"pending",
			"pending",
		]);
	});
}

test("same-turn delegates run sequentially, survive resume once, and do not carry into continue", async (t) => {
	const { run, dir, job, stub } = stageFixture(t);
	job.stages = [];
	job.orchestrator.tools = ["delegate"];
	fs.writeFileSync(
		stub,
		`import fs from 'node:fs';
		globalThis.fetch = async (_url, init) => {
			const { messages } = JSON.parse(init.body);
			const prompt = messages.filter(m => m.role === 'user').at(-1).content;
			const results = messages.filter(m => m.role === 'tool');
			let delta = {role:'assistant', content:'done'};
			if (prompt === 'fail') return new Response('private-fixture', {status:400});
			if (prompt.startsWith('worker-')) {
				fs.appendFileSync('workers', prompt + '\\n');
				delta.content = prompt;
			} else if (prompt === 'task' && !results.length) {
				const tool_calls = [0, 1].map(index => ({index, id:'call'+index, type:'function', function:{
					name:'delegate', arguments:JSON.stringify({tasks:[{agent:'worker', prompt:'worker-'+index},
						...(index === 0 ? [{agent:'sibling', prompt:'fail'}] : [])]})
				}}));
				delta = {role:'assistant', tool_calls};
			} else if (!fs.existsSync('interrupted')) {
				fs.writeFileSync('interrupted', '1');
				process.kill(process.pid, 'SIGKILL');
			}
			const data = {choices:[{index:0,delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]};
			return new Response('data: ' + JSON.stringify(data) + '\\n\\ndata: [DONE]\\n\\n', {headers:{'content-type':'text/event-stream'}});
		};`,
	);
	const first = await run();
	assert.equal(first.signal, "SIGKILL", first.stderr + first.stdout);
	assert.match(first.stdout, /"message":"failed: model_error","agent":"agent:sibling"/);
	assert.doesNotMatch(first.stdout + first.stderr, /private-fixture/);
	const lifecycle = first.stdout
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line))
		.filter((e) => e.agent === "agent:worker" && ["started", "completed"].includes(e.message));
	assert.deepEqual(
		lifecycle.map((e) => e.message),
		["started", "completed", "started", "completed"],
	);
	const resumed = await run();
	assert.equal(resumed.status, 0, resumed.stderr + resumed.stdout);
	assert.match(resumed.stdout, /"message":"completed with 1 failed worker task","agent":"orchestrator"/);
	assert.doesNotMatch(resumed.stdout, /agent:sibling/);
	assert.deepEqual(JSON.parse(resumed.stdout.trim().split("\n").at(-1)!).data.outputs, {
		worker: "worker-0\n\n---\n\nworker-1",
	});
	const next = await run({ ...job, requestId: runId(), continueRun: true, prompt: "follow-up" });
	assert.equal(next.status, 0, next.stderr + next.stdout);
	assert.equal(JSON.parse(next.stdout.trim().split("\n").at(-1)!).data.outputs, undefined);
	assert.match(next.stdout, /"message":"completed","agent":"orchestrator"/);
	assert.doesNotMatch(next.stdout, /failed worker/);
	assert.equal(fs.readFileSync(join(dir, "workers"), "utf8"), "worker-0\nworker-1\n");
});

test("unsupported thinking levels fail before a request; valid levels reach each agent", async (t) => {
	const { job, run, dir } = stageFixture(t);
	const model = { provider: "groq", modelId: "openai/gpt-oss-120b" };
	const payload = {
		...job,
		stages: job.stages.slice(0, 1),
		orchestrator: { ...job.orchestrator, model, thinkingLevel: "high" },
		agents: { ...job.agents, worker: { ...job.agents.worker, model, thinkingLevel: "off" } },
	};
	const failed = await run(payload);
	assert.equal(failed.status, 1);
	assert.match(failed.stdout, /worker: groq\/openai\/gpt-oss-120b does not support thinkingLevel/);
	assert.ok(!fs.existsSync(join(dir, "requests")));
	payload.agents.worker.thinkingLevel = "low";
	const result = await run(payload);
	assert.equal(result.status, 0, result.stderr);
	assert.equal(fs.readFileSync(join(dir, "effort"), "utf8"), "low\nhigh\n");
});

test("an unavailable pinned subagent model fails explicitly before any model request", async (t) => {
	const { job, run, dir } = stageFixture(t);
	job.agents.worker.model = { provider: "groq", modelId: "missing-model" };
	const result = await run();
	assert.equal(result.status, 1);
	assert.match(result.stderr, /Configured model unavailable for worker: groq\/missing-model/);
	assert.ok(!fs.existsSync(join(dir, "requests")));
});

test("follow distinguishes disabled tools and direct-only calls from ordinary failures", async (t) => {
	const { job, run, stub } = stageFixture(t);
	job.stages = [];
	job.orchestrator.tools = ["codemode", "restart", "read", "ps", "bash"];
	fs.writeFileSync(
		stub,
		`import { Harness } from ${JSON.stringify(import.meta.resolve("@earendil-works/pi-durable"))};
		// Simulate a tool offered only to scripts.
		const open = Harness.open;
		Harness.open = (...args) => {
			const ext = args[1].registry.snapshot().extension('pi-pets');
			ext.tools.find(t => t.name === 'ps').callers = ['tools'];
			return open(...args);
		};
		globalThis.fetch = async (_url, init) => {
			const results = JSON.parse(init.body).messages.filter(m => m.role === 'tool');
			const calls = [
				['bash', {command:'private-command'}],
				['logs', {service:'private-fixture'}],
				['ps', {}],
				['private-fixture', {}],
				['codemode', {code:'await tools.restart({service:"private-fixture"})'}],
				['codemode', {code:'await tools.write({path:"private-fixture",content:"no"})'}],
				['codemode', {code:'throw Error("private-fixture")'}],
				['read', {path:'missing'}],
			];
			const call = calls[results.length];
			const delta = call ? {role:'assistant',tool_calls:[{index:0,id:'call'+results.length,type:'function',function:{name:call[0],arguments:JSON.stringify(call[1])}}]} : {role:'assistant',content:'done'};
			return new Response('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason:call?'tool_calls':'stop'}]})+'\\n\\ndata: [DONE]\\n\\n',{headers:{'content-type':'text/event-stream'}});
		};`,
	);
	const result = await run();
	assert.equal(result.status, 0, result.stdout + result.stderr);
	assert.match(result.stdout, /"message":"bash","agent":"orchestrator"/);
	assert.match(result.stdout, /logs is not enabled for this agent.*"agent":"orchestrator"/);
	assert.match(result.stdout, /ps is only available through Codemode/);
	assert.match(result.stdout, /Codemode failed: restart is only available as a direct tool call/);
	assert.match(result.stdout, /Codemode failed: write is not enabled for this agent/);
	// Only the broker request may carry the Bash command.
	const visible = result.stdout
		.trim()
		.split("\n")
		.filter((line) => JSON.parse(line).type !== "exec");
	assert.doesNotMatch(
		visible.join("\n") + result.stderr,
		/private-fixture|private-command|read is not enabled|denied:/,
	);
});

test("Codemode progress bounds large batches and only prints safe subjects", () => {
	const calls = Array.from({ length: 53 }, (_, id) => ({
		id,
		name: "write",
		status: "ok",
		args: "private-fixture",
		subject: { path: `file-${id}` },
	}));
	const message = toolProgress("codemode", {
		details: {
			calls: [
				{ name: "bash", status: "cancelled", args: "private-fixture" },
				{ name: "read", status: "error", error: "private-fixture", subject: { path: "line\nbreak" } },
				{ name: "logs", status: "ok", subject: { service: "api" }, durationMs: 2345 },
				{ name: "mcp__test__search", status: "ok", subject: { path: "private-fixture" } },
				...calls,
			],
		},
	});
	assert.ok(message);
	assert.match(message, /check for partial effects.*\n {2}\? bash — cancelled/);
	assert.ok(message.includes('✗ read "line\\nbreak" — error'));
	assert.ok(message.includes("✓ logs api (2.3s)"));
	assert.match(message, /7 calls omitted/);
	assert.match(message, /✓ write "file-52"$/);
	assert.doesNotMatch(message, /private-fixture/);
});

test("follow shows completed Codemode calls when a deadline expires during downtime", async (t) => {
	const { job, run, stub, dir } = stageFixture(t, "interrupt-exec");
	job.stages = [];
	job.orchestrator.tools = ["codemode", "read", "write", "edit", "bash"];
	const code = `// @options: {"timeout_ms": 60000}
		await tools.write({content: "private-fixture".repeat(100), path: "note"});
		await tools.read({path: "note"});
		await tools.edit({path: "note", edits: [{oldText: "private-fixture".repeat(100), newText: "done"}]});
		await tools.bash({command: "private-fixture"});`;
	fs.writeFileSync(
		stub,
		`globalThis.fetch = async (_url, init) => {
			const done = JSON.parse(init.body).messages.some(m => m.role === 'tool');
			const delta = done ? {role:'assistant', content:'recovered'} : {role:'assistant', tool_calls:[{
				index:0, id:'script', type:'function', function:{name:'codemode', arguments:${JSON.stringify(JSON.stringify({ code }))}}
			}]};
			return new Response('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason:done?'stop':'tool_calls'}]})+'\\n\\ndata: [DONE]\\n\\n',{headers:{'content-type':'text/event-stream'}});
		};`,
	);
	const first = await run();
	assert.equal(first.signal, "SIGKILL", first.stdout + first.stderr);
	assert.equal(fs.readFileSync(join(dir, "note"), "utf8"), "done");
	fs.appendFileSync(stub, `\nconst now = Date.now; Date.now = () => now() + 120000;`);
	const resumed = await run();
	assert.equal(resumed.status, 0, resumed.stdout + resumed.stderr);
	const summary = resumed.stdout
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line))
		.find((m) => m.type === "progress" && m.message.startsWith("Codemode timed out"));
	assert.equal(summary?.agent, "orchestrator");
	assert.match(summary.message, /check for partial effects before retrying/);
	assert.match(summary.message, /✓ write "note" \(\d+ms\).*✓ read "note".*✓ edit "note".*bash.*— (error|cancelled)/s);
	assert.doesNotMatch(resumed.stdout + resumed.stderr, /private-fixture|"type":"exec"/);
});

test("follow warns about interrupted tools and incompatible Codemode replay without leaking arguments", async (t) => {
	const { run, dir, job } = stageFixture(t, "none");
	// Pi 1.9 (2396ce4), killed with restart and Codemode's nested ps awaiting broker replies.
	const id = "19000000000000000000000000000000";
	const fixture = fs.readFileSync(new URL("./fixtures/pi-1.9-tools.db.gz", import.meta.url));
	fs.writeFileSync(join(dir, `${id}.sqlite`), gunzipSync(fixture));
	job.orchestrator.tools = ["ps", "restart", "codemode"];
	const resumed = await run({ ...job, id, requestId: id, stages: [] });
	assert.equal(resumed.status, 0, resumed.stderr + resumed.stdout);
	assert.match(resumed.stdout, /restart interrupted;.*"agent":"orchestrator"/);
	assert.match(resumed.stdout, /Codemode replay incompatible;.*"agent":"orchestrator"/);
	assert.doesNotMatch(resumed.stdout + resumed.stderr, /private-fixture|"type":"restart"/);
});

test("resume migrates a Pi 1.7 session without rerunning its completed worker", async (t) => {
	const { run, dir, job } = stageFixture(t, "none");
	// Captured at 9050a5e after SIGKILL at B. Only the extension and workflow names were rebranded.
	const id = "17000000000000000000000000000000";
	const fixture = fs.readFileSync(new URL("./fixtures/pi-1.7-stage.db.gz", import.meta.url));
	fs.writeFileSync(join(dir, `${id}.sqlite`), gunzipSync(fixture));
	const resumed = await run({ ...job, id, requestId: id });
	assert.equal(resumed.status, 0, resumed.stderr + resumed.stdout);
	assert.equal(fs.readFileSync(join(dir, "requests"), "utf8"), "B\nroot\n");
	const { outputs, report } = JSON.parse(resumed.stdout.trim().split("\n").at(-1)!).data;
	assert.equal(outputs.worker, "answer-A\n\n---\n\nanswer-B");
	assert.equal(report, "answer-root");
});

test("after process death, resume restores the first stage's output and completes the second", async (t) => {
	const { run, dir, job } = stageFixture(t);
	const first = await run();
	assert.equal(first.signal, "SIGKILL", first.stderr + first.stdout);
	const resumed = await run();
	assert.equal(resumed.status, 0, resumed.stderr + resumed.stdout);
	const result = JSON.parse(resumed.stdout.trim().split("\n").at(-1)!).data;
	const storage = await openNodeSqliteStorage(join(dir, `${job.id}.sqlite`));
	try {
		const conversations = await storage.scanConversations({}, 10, undefined, BACKGROUND_CONTEXT);
		assert.equal(conversations.items.length, 3, "only the two stage conversations and the root should exist");
	} finally {
		await storage.close(BACKGROUND_CONTEXT);
	}
	assert.match(
		fs.readFileSync(join(dir, "B-prompt"), "utf8"),
		/Task context:\ntask[\s\S]*## Stage: first[\s\S]*answer-A/,
	);
	assert.equal(result.report, "answer-root");
	assert.equal(result.outputs.worker, "answer-A\n\n---\n\nanswer-B");
	assert.equal(fs.readFileSync(join(dir, "requests"), "utf8"), "A\nB\nB\nroot\n");
});

for (const stageContext of [undefined, "all"] as const) {
	test(`resume hands the third stage ${stageContext ?? "previous"} results without rerunning earlier stages`, async (t) => {
		const { job, run, dir } = stageFixture(t, "interrupt-third");
		if (stageContext) Object.assign(job, { stageContext });
		job.stages.push({ name: "third", prompt: "third", parallel: ["worker"] });
		assert.equal((await run()).signal, "SIGKILL");
		const resumed = await run();
		assert.equal(resumed.status, 0, resumed.stderr);
		const prompt = fs.readFileSync(join(dir, "C-prompt"), "utf8");
		assert.match(prompt, /Task context:\ntask[\s\S]*answer-B/);
		if (stageContext === "all") assert.match(prompt, /answer-A[\s\S]*answer-B/);
		else assert.doesNotMatch(prompt, /answer-A/);
		assert.match(fs.readFileSync(join(dir, "root-prompt"), "utf8"), /answer-A[\s\S]*answer-B[\s\S]*answer-C/);
		assert.equal(fs.readFileSync(join(dir, "requests"), "utf8"), "A\nB\nC\nC\nroot\n");
	});
}

test("a final-stage report retries an empty answer, then restores without synthesis", async (t) => {
	const { job, dir, run } = stageFixture(t, "empty-final");
	const payload = { ...job, orchestrator: undefined };
	const interrupted = await run(payload);
	assert.equal(interrupted.signal, "SIGKILL", interrupted.stderr);
	const { provider, modelId } = job.agents.worker.model;
	const model = `${provider}/${modelId}`;
	for (let i = 0; i < 2; i++) {
		const result = await run(payload);
		assert.equal(result.status, 0, result.stderr);
		const { report, outputs, usage } = JSON.parse(result.stdout.trim().split("\n").at(-1)!).data;
		assert.equal(usage.models[model].totalTokens, 36);
		assert.ok(usage.models[model].cost.total > 0);
		assert.deepEqual(usage.tools, {});
		assert.equal(report, "answer-B");
		assert.equal(outputs.worker, "answer-A\n\n---\n\nanswer-B");
	}
	assert.equal(fs.readFileSync(join(dir, "requests"), "utf8"), "A\nB\nB:reminder\nB:reminder\n");
	const storage = await openNodeSqliteStorage(join(dir, `${job.id}.sqlite`));
	try {
		const conversations = await storage.scanConversations({}, 10, undefined, BACKGROUND_CONTEXT);
		let reminders = 0;
		for (const { id } of conversations.items) {
			const entries = await storage.scanEntries({ conversationId: id }, 100, undefined, BACKGROUND_CONTEXT);
			reminders += entries.items
				.flatMap((e) => e.model ?? [])
				.filter(
					(m) =>
						m.role === "user" && typeof m.content === "string" && m.content.startsWith("Write the final report"),
				).length;
		}
		assert.equal(reminders, 1);
	} finally {
		await storage.close(BACKGROUND_CONTEXT);
	}
});

test("only mandatory reports get a reminder; a second empty answer fails without another request", async (t) => {
	const { dir, run } = stageFixture(t, "empty-root");
	for (let i = 0; i < 2; i++) {
		const failed = await run();
		assert.equal(failed.status, 1);
		assert.match(failed.stdout, /orchestrator returned an empty report after one reminder/);
		assert.match(failed.stdout, /"message":"failed: empty report after one reminder","agent":"orchestrator"/);
		assert.doesNotMatch(failed.stdout, /"message":"completed","agent":"orchestrator"/);
	}
	assert.equal(fs.readFileSync(join(dir, "requests"), "utf8"), "A\nB\nroot\nroot:reminder\n");
});

test("resume retries an unanswered root once and reattaches after interruption without replaying stages", async (t) => {
	const { run, dir } = stageFixture(t, "fail-root");
	for (let i = 0; i < 2; i++) {
		const failed = await run();
		assert.equal(failed.status, 1);
		assert.equal(failed.stdout.match(/"message":"failed: model_error","agent":"orchestrator"/g)?.length, 1);
		assert.equal(
			JSON.parse(failed.stdout.trim().split("\n").at(-1)!).error,
			"orchestrator submission did not complete: model_error",
		);
	}
	assert.equal((await run()).signal, "SIGKILL");
	for (let i = 0; i < 2; i++) {
		const resumed = await run();
		assert.equal(resumed.status, 0, resumed.stderr);
		assert.equal(JSON.parse(resumed.stdout.trim().split("\n").at(-1)!).data.report, "answer-root");
	}
	assert.equal(fs.readFileSync(join(dir, "requests"), "utf8"), "A\nB\nroot\nroot\nroot\nroot\n");
});

test("follow observes tool termination and interrupted post-answer tasks without changing the report", async (t) => {
	const { job, run, stub } = stageFixture(t, "none");
	job.stages = [];
	// Simulate an extension that terminates the generation and has its post-answer work cut short.
	fs.appendFileSync(
		stub,
		`
		import { Harness } from ${JSON.stringify(import.meta.resolve("@earendil-works/pi-durable"))};
		const open = Harness.open;
		Harness.open = async (...args) => {
			const extension = args[1].registry.snapshot().extension("pi-pets");
			const { handlers } = extension.hooks.find(h => h.handlers.onRunEnd);
			const observe = handlers.onRunEnd;
			handlers.onRunEnd = (end, api, ctx) =>
				observe({...end, reason:"terminate", cut:"restart_limit", detail:"private-fixture"}, api, ctx);
			return open(...args);
		};`,
	);
	const result = await run();
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /Generation ended by tool request.*"agent":"orchestrator"/);
	assert.match(result.stdout, /post-answer tasks interrupted: restart_limit.*"agent":"orchestrator"/);
	assert.doesNotMatch(result.stdout + result.stderr, /private-fixture/);
	assert.equal(JSON.parse(result.stdout.trim().split("\n").at(-1)!).data.report, "answer-root");
});

test("follow reports retry and compaction transitions once per conversation without provider text", async (t) => {
	const { job, run, stub } = stageFixture(t);
	job.stages.length = 1;
	fs.appendFileSync(
		stub,
		`
		import { Harness } from ${JSON.stringify(import.meta.resolve("@earendil-works/pi-durable"))};
		const open = Harness.open;
		Harness.open = async (...args) => {
			const h = await open(...args);
			h.observeDoc = async (_doc, _id, observer) => {
				const at = Date.now()+5000;
				const retry = {from:at-30000, at, error:'private-fixture'};
				const live = {generation:{attempt:1, retry}, compactions:[{taskId:2}]};
				observer.advance({kind:'value', value:live});
				const next = {...live, compactions:[{taskId:2, retry}, {taskId:3, retry:{...retry, from:0, at:0}}]};
				for (let i=0;i<2;i++) observer.advance({kind:'value', value:next});
				return {value: live, detach() {}};
			};
			return h;
		};`,
	);
	const result = await run();
	assert.equal(result.status, 0, result.stderr);
	const events = result.stdout
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line));
	for (const agent of ["agent:worker", "orchestrator"]) {
		const lines = events.filter((e) => e.agent === agent).map((e) => e.message);
		const retries = lines.filter((line) => line.includes(" retry in "));
		assert.equal(retries.length, 3);
		assert.match(retries[0], /^Model retry in [0-5]s \(30s backoff; due .*Z\)$/);
		assert.match(retries[1], /^Compaction retry in [0-5]s \(30s backoff; due .*Z\)$/);
		assert.equal(retries[2], "Compaction retry in 0s (due 1970-01-01T00:00:00.000Z)");
		assert.equal(lines.filter((line) => line === "Compacting context").length, 2);
	}
	assert.doesNotMatch(result.stdout + result.stderr, /private-fixture/);
});

test("read-only root keeps its tracked baseline across interruption and starts fresh on continue", async (t) => {
	const { job, run, stub } = stageFixture(t);
	job.stages = [];
	job.orchestrator.mode = "read-only";
	fs.appendFileSync(
		stub,
		`
		const respond = globalThis.fetch;
		globalThis.fetch = (...args) => {
			if (!fs.existsSync('tracked-status')) {
				fs.writeFileSync('tracked-status', ' M tracked.txt');
				process.kill(process.pid, 'SIGKILL');
			}
			return respond(...args);
		};`,
	);
	assert.equal((await run()).signal, "SIGKILL");
	const resumed = await run();
	assert.equal(resumed.status, 0, resumed.stderr);
	assert.equal(resumed.stdout.match(/"type":"check_clean"/g)?.length, 1);
	assert.match(resumed.stdout, /Tracked repository files changed during read-only round 'orchestrator'/);
	const continued = await run({ ...job, continueRun: true, requestId: runId() });
	assert.equal(continued.status, 0, continued.stderr);
	assert.equal(continued.stdout.match(/"type":"check_clean"/g)?.length, 2);
	assert.doesNotMatch(continued.stdout, /WARNING:/);
	job.orchestrator.tools = ["delegate"];
	const delegated = await run({ ...job, continueRun: true, requestId: runId() });
	assert.equal(delegated.status, 0, delegated.stderr);
	assert.doesNotMatch(delegated.stdout, /"type":"check_clean"/);
});

test("unexpected action exceptions log only a safe category and runtime location", async (t) => {
	const { job, run, stub } = stageFixture(t);
	job.stages = [];
	fs.writeFileSync(
		stub,
		`import { Harness } from ${JSON.stringify(import.meta.resolve("@earendil-works/pi-durable"))};
 const open = Harness.open;
 Harness.open = async (...args) => {
   args[1].onReport({ kind: "task_interrupted", reason: "restart_limit", restarts: 5, error: new Error("private-fixture-report") });
   const h = await open(...args); h.root = () => {
   throw Object.assign(new TypeError("failure\\nprivate-fixture-message"), { name: "private-fixture-name", code: "private-fixture-code" });
 }; return h; };`,
	);
	const failed = await run();
	assert.equal(failed.status, 1);
	const msg = JSON.parse(failed.stdout.trim().split("\n").at(-1)!);
	assert.equal(msg.success, false);
	assert.equal(msg.error, "Action failed");
	assert.match(failed.stderr, /Durable task_interrupted: restart_limit \(restarts: 5\)/);
	assert.match(failed.stderr, /^Unexpected TypeError at runtime\/main\.ts:\d+:\d+$/m);
	assert.doesNotMatch(failed.stdout, /Unexpected TypeError|runtime\/main\.ts/);
	assert.doesNotMatch(failed.stderr + failed.stdout, /private-fixture/);
});

test("resume resubmits an unanswered input that never entered the transcript", async (t) => {
	const { job, run, dir } = stageFixture(t);
	job.stages = [];
	const storage = await openNodeSqliteStorage(join(dir, `${job.id}.sqlite`));
	const h = await Harness.open(storage, { models: createModels(), registry: createRegistry() }, BACKGROUND_CONTEXT);
	try {
		const root = await h.root(BACKGROUND_CONTEXT, { agent: { model: job.orchestrator.model } });
		await root.commit(
			(tx) =>
				tx.createSubmission({
					conversationId: root.id,
					requestId: job.id,
					type: "input",
					status: "unanswered",
					reason: "aborted",
				}),
			BACKGROUND_CONTEXT,
		);
	} finally {
		await h.close(BACKGROUND_CONTEXT);
	}
	const resumed = await run();
	assert.equal(resumed.status, 0, resumed.stderr);
	assert.equal(fs.readFileSync(join(dir, "root-prompt"), "utf8"), job.prompt);
});

test("a failed required agent blocks downstream work; resume retries only the failed agent", async (t) => {
	const { run, dir } = stageFixture(t, "fail-stage");
	const first = await run();
	assert.equal(first.status, 1, first.stdout + first.stderr);
	assert.equal(JSON.parse(first.stdout.trim().split("\n").at(-1)!).error, "Stage 'first' failed: worker");
	assert.equal(first.stdout.match(/"message":"failed: model_error","agent":"agent:worker"/g)?.length, 1);
	assert.doesNotMatch(first.stdout, /submission did not complete|invalid request/);
	assert.match(first.stdout, /"message":"completed","agent":"agent:sibling"/);
	const requests = () => fs.readFileSync(join(dir, "requests"), "utf8").trim().split("\n");
	assert.deepEqual(requests().sort(), ["A", "sibling"]);
	const resumed = await run();
	assert.equal(resumed.status, 0, resumed.stderr + resumed.stdout);
	assert.deepEqual(requests().slice(2), ["A", "B", "root"]);
	assert.match(fs.readFileSync(join(dir, "B-prompt"), "utf8"), /answer-A[\s\S]*answer-sibling/);
	assert.match(fs.readFileSync(join(dir, "root-prompt"), "utf8"), /answer-A[\s\S]*answer-sibling[\s\S]*answer-B/);
});
