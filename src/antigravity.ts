import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { RunFailure } from "../runtime/protocol.ts";
import { acpChannelDir, isolatedRun } from "./container.ts";
import { ASSETS, closed, devMode, ROOT, run } from "./platform.ts";

const image = `pi-stick-acp:${devMode ? "dev" : "current"}`;
const profile = `pi-stick-${devMode && ROOT === join(homedir(), "pi-stick-dev") ? "dev" : createHash("sha256").update(ROOT).digest("hex").slice(0, 16)}-acp-google`;
const mount = `type=volume,src=${profile},dst=/acp-profile`;

export function checkAntigravityProfile() {
	try {
		run(
			[
				...isolatedRun("none"),
				"--pull=never",
				"--mount",
				`${mount},readonly`,
				image,
				"test",
				"-s",
				"/acp-profile/antigravity-acp/acp_token.json",
			],
			{ stdio: "ignore", timeout: 30000 },
		);
	} catch {
		throw Error("Antigravity profile not ready. Run pistick auth login antigravity-acp.");
	}
}

export function checkAntigravity(modelId: string) {
	run([...acpArgs(), image, "node", "/app/service.mjs", "check", modelId]);
}

function acpArgs() {
	return [...isolatedRun("bridge"), "--pull=never", "--log-driver", "none", "--mount", mount];
}

export function loginAntigravity() {
	if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error("Run Google login in a private terminal");
	if (process.arch !== "x64") throw Error("The pinned Antigravity ACP image requires Linux x86-64");
	const args = acpArgs();
	run([
		"docker",
		"build",
		"--build-arg",
		`PISTICK_UID=${process.getuid?.()}`,
		"-t",
		image,
		join(ASSETS, "antigravity"),
	]);
	// HeadlessOAuthRelay executes a temporary browser helper; keep /tmp noexec.
	run([
		...args,
		"--tmpfs",
		`/login-tmp:rw,exec,nosuid,nodev,size=16m,mode=0700,uid=${process.getuid?.()}`,
		"--env",
		"TMPDIR=/login-tmp",
		"-t",
		image,
		"sh",
		"-c",
		"stty -echo && exec node /app/service.mjs login",
	]);
}

export async function withAntigravity<T>(runId: string, ids: string[], execute: (channel?: string) => Promise<T>) {
	if (!ids.length) return execute();
	const channel = acpChannelDir(runId);
	mkdirSync(channel, { mode: 0o700 });
	const args = [
		...acpArgs().slice(1),
		"--name",
		`pi-stick-acp-${runId}`,
		"--label",
		`pi-stick.run=${runId}`,
		"--tmpfs",
		`/acp-profile/antigravity-acp/conversations:uid=${process.getuid?.()},mode=0700`,
		"--mount",
		`type=bind,src=${channel},dst=/channel`,
		image,
		"node",
		"/app/service.mjs",
		"serve",
		...ids,
	];
	const child = spawn("docker", args, { stdio: ["pipe", "pipe", "ignore"] });
	const exit = closed(child);
	void exit.catch(() => {});
	const lines = createInterface({ input: child.stdout });
	try {
		const ready = await lines[Symbol.asyncIterator]().next();
		if (ready.value !== "ready")
			throw new RunFailure("Cannot start Antigravity. Run pistick auth login antigravity-acp and check Docker.");
		return await execute(channel);
	} finally {
		lines.close();
		child.stdin.end();
		try {
			await exit;
		} finally {
			rmSync(channel, { recursive: true, force: true });
		}
	}
}
