import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { antigravityProvider } from "../runtime/antigravity.ts";
import { ephemeralArgs, resolveModels } from "../src/system.ts";

test("Antigravity uses the run socket, not Pi credential export; built-ins still export", async () => {
	const dir = mkdtempSync(join(tmpdir(), "pistick-acp-auth-"));
	const { PATH, HOME } = process.env;
	try {
		process.env.HOME = dir;
		process.env.PATH = `${dir}:${PATH}`;
		writeFileSync(
			join(dir, "pi"),
			`#!/bin/sh\nprintf '%s\\n' "$*" >> "$HOME/calls"\ncase "$2" in\ncheck) echo '{"status":"ready","provider":"anthropic","authType":"api_key"}';;\nprint-api-key) echo fixture;;\n*) exit 1;;\nesac\n`,
		);
		chmodSync(join(dir, "pi"), 0o700);
		const { acpIds, credentials } = await resolveModels([
			"antigravity-acp/gemini-4-carbon",
			"anthropic/test",
			"antigravity-acp/another-model",
		]);
		assert.deepEqual(acpIds, ["gemini-4-carbon", "another-model"]);
		assert.deepEqual(Object.keys(credentials), ["anthropic"]);
		assert.equal(credentials.anthropic.token, "fixture");
		assert.doesNotMatch(readFileSync(join(dir, "calls"), "utf8"), /antigravity/);
		assert.deepEqual(
			antigravityProvider(acpIds, () => {})
				.getModels()
				.map((m) => m.id),
			acpIds,
		);
	} finally {
		if (HOME === undefined) delete process.env.HOME;
		else process.env.HOME = HOME;
		if (PATH === undefined) delete process.env.PATH;
		else process.env.PATH = PATH;
		rmSync(dir, { recursive: true, force: true });
	}
});

test(
	"agent gets only the Antigravity channel; ordinary jobs get neither mount",
	{ skip: process.getuid?.() === 0 },
	() => {
		const args = ephemeralArgs({ network: "none", acpChannel: "/private/channel" });
		assert.ok(args.includes("type=bind,src=/private/channel,dst=/channel,readonly"));
		assert.doesNotMatch(args.join(" "), /acp-profile|acp-google|docker\.sock/);
		assert.ok(!ephemeralArgs({ network: "none" }).join(" ").includes("/channel"));
	},
);
