import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { AgentExecutionEnv } from "../runtime/tools/agent-execution-env.ts";
import { editTool, withEditHandle } from "../runtime/tools/edit.ts";
import { writeTool as write } from "../runtime/tools/write.ts";

test("write creates parents and shares edit's queue, including when creating the file", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "pi-pets-write-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const resolve = (path: string) => join(dir, path);
	const edit = withEditHandle(editTool);
	const api = (env = new AgentExecutionEnv("writer", resolve)) =>
		({ env }) as unknown as Parameters<typeof write.execute>[1];
	const path = "nested/note";
	const overwrite = (content: string) => write.execute({ path, content }, api(), BACKGROUND_CONTEXT);
	const replace = (env?: AgentExecutionEnv) =>
		edit.execute({ path, edits: [{ oldText: "до", newText: "после" }] }, api(env), BACKGROUND_CONTEXT);
	await Promise.all([overwrite("до"), replace()]);
	assert.equal(await readFile(resolve(path), "utf8"), "после");
	await overwrite("до");
	// Pi queues by resolved path, not call order. Start the overwrite while the edit holds the queue.
	const reading = Promise.withResolvers<void>();
	const env = new AgentExecutionEnv("writer", resolve);
	const read = env.readTextFile.bind(env);
	env.readTextFile = (...args) => {
		reading.resolve();
		return read(...args);
	};
	await Promise.all([replace(env), reading.promise.then(() => overwrite(""))]);
	assert.equal(await readFile(resolve(path), "utf8"), "");
	await symlink(resolve("missing"), resolve("link"));
	await assert.rejects(write.execute({ path: "link", content: "denied" }, api(), BACKGROUND_CONTEXT), {
		message: 'Cannot write "link": ELOOP',
	});
	await assert.rejects(readFile(resolve("missing")), { code: "ENOENT" });
});
