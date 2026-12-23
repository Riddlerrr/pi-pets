import type { ToolExecutionResult } from "@earendil-works/pi-durable";
import type { CodemodeNestedCall, CodemodeToolDetails } from "@earendil-works/pi-durable/codemode";

function callLine({ name, status, subject, durationMs }: CodemodeNestedCall) {
	// Never fall back to args or error: both can contain commands, file contents or credentials.
	const path = ["read", "write", "edit", "find", "grep"].includes(name) ? subject?.path : undefined;
	const service = name === "bash" || name === "logs" ? subject?.service : undefined;
	let target = "";
	if (typeof path === "string") target = ` ${JSON.stringify(path.length > 200 ? `${path.slice(0, 200)}…` : path)}`;
	if (typeof service === "string" && /^[\w.-]{1,200}$/.test(service)) target = ` ${service}`;
	if (name === "logs" && service === null) target = " (all permitted services)";
	const tool = /^[\w.-]{1,200}$/.test(name) ? name : "unknown tool";
	let time = "";
	if (typeof durationMs === "number")
		time = durationMs < 1000 ? ` (${durationMs}ms)` : ` (${(durationMs / 1000).toFixed(1)}s)`;
	const mark = status === "ok" ? "✓" : status === "error" ? "✗" : "?";
	return `  ${mark} ${tool}${target}${status === "ok" ? "" : ` — ${status}`}${time}`;
}

function scriptError(result: ToolExecutionResult) {
	const text = result.output?.findLast((block) => block.type === "text")?.text ?? "";
	const marker = "Script error:\n";
	const start = text.lastIndexOf(marker);
	return start === -1 ? "" : text.slice(start + marker.length);
}

export function missingTool(name: string, result: ToolExecutionResult) {
	if (!result.isError) return;
	if (result.diagnostics?.some((d) => d.code === "tool_unavailable")) return name;
	// Missing members fail in the VM before a nested ToolTask exists. Confirm against the resolved agent.
	if (name === "codemode") return /^TypeError: tools\.(\w+) does not exist\./.exec(scriptError(result))?.[1];
}

export function toolProgress(name: string, result: ToolExecutionResult, unavailable?: string) {
	const interrupted =
		result.isError && result.diagnostics?.some((d) => d.code === "interrupted" || d.code === "restart_limit");
	if (result.diagnostics?.some((d) => d.code === "tool_unavailable")) return unavailable;
	if (name !== "codemode")
		return interrupted ? `${name} interrupted; check for partial effects before retrying` : undefined;

	const calls = (result.details as CodemodeToolDetails | undefined)?.calls ?? [];
	if (!result.isError && !calls.length) return;
	let heading = "Codemode completed";
	if (result.isError) {
		// Durable reports timeout and replay failures in the output, not as diagnostic codes.
		const text = result.output?.findLast((block) => block.type === "text")?.text ?? "";
		if (interrupted) heading = "Codemode interrupted";
		else if (
			text.startsWith("The script cannot resume:") ||
			text.startsWith("The script took a different path when resumed")
		)
			heading = "Codemode replay incompatible";
		else if (scriptError(result).startsWith("Script timed out:")) heading = "Codemode timed out";
		else heading = unavailable ? `Codemode failed: ${unavailable}` : "Codemode failed";
	}
	if (result.isError || calls.some((c) => c.status === "cancelled" || c.status === "running"))
		heading += "; check for partial effects before retrying";
	// Keep the start and end of large scripts together in one agent-labeled progress event.
	const rows =
		calls.length <= 50
			? calls.map(callLine)
			: [
					...calls.slice(0, 25).map(callLine),
					`  … ${calls.length - 50} calls omitted`,
					...calls.slice(-25).map(callLine),
				];
	return [heading, ...rows].join("\n");
}
