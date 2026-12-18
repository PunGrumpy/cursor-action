import { EOL } from "node:os";
import { endGroup, getInput, info, setFailed, setOutput, setSecret, startGroup, summary, warning } from "@actions/core";
import { stripVTControlCharacters } from "node:util";
import path from "node:path";
import { setTimeout as setTimeout$1 } from "node:timers/promises";
import { Agent, Cursor } from "@cursor/sdk";
//#region src/model.ts
const USAGE = "Use <id> or <id>[<param>=<value>,...], for example grok-4.7[reasoning_effort=medium].";
const invalid = (raw, reason) => /* @__PURE__ */ new Error(`Invalid 'model' value: '${raw}'. ${reason}. ${USAGE}`);
const fail = (raw, reason) => {
	throw invalid(raw, reason);
};
const parseParam = (raw, entry) => {
	if (entry.trim() === "") return fail(raw, "Found an empty entry between commas");
	const parts = entry.split("=");
	if (parts.length === 1) return fail(raw, `Entry '${entry.trim()}' has no '='`);
	if (parts.length > 2) return fail(raw, `Entry '${entry.trim()}' has more than one '='`);
	const name = parts[0]?.trim() ?? "";
	const value = parts[1]?.trim() ?? "";
	if (name === "") return fail(raw, "A parameter has an empty name");
	if (value === "") return fail(raw, `Parameter '${name}' has an empty value`);
	if (name.includes("[") || value.includes("[")) return fail(raw, `Unexpected '[' in entry '${entry.trim()}'`);
	return {
		id: name,
		value
	};
};
/** Parses `<id>` or `<id>[<param>=<value>,...]`, the official CLI's --model syntax. */
const parseModel = (raw) => {
	const text = raw.trim();
	const open = text.indexOf("[");
	if (open === -1) {
		if (text.includes("]")) return fail(raw, "Found ']' without a matching '['");
		if (text === "") return fail(raw, "The model id is empty");
		return { id: text };
	}
	const id = text.slice(0, open).trim();
	if (id === "") return fail(raw, "The model id before '[' is empty");
	if (id.includes("]")) return fail(raw, "Found ']' before '['");
	const close = text.indexOf("]", open);
	if (close === -1) return fail(raw, "Missing closing ']'");
	if (close !== text.length - 1) return fail(raw, "Unexpected text after ']'");
	const body = text.slice(open + 1, close);
	if (body.trim() === "") return fail(raw, "The brackets are empty");
	const params = [];
	const seen = /* @__PURE__ */ new Set();
	for (const entry of body.split(",")) {
		const param = parseParam(raw, entry);
		if (seen.has(param.id)) return fail(raw, `Parameter '${param.id}' appears more than once`);
		seen.add(param.id);
		params.push(param);
	}
	return {
		id,
		params
	};
};
/** Inverse of parseModel, for the log line. `grok-4.7[reasoning_effort=medium,fast=false]`. */
const formatModel = (model) => {
	if (!model.params || model.params.length === 0) return model.id;
	const entries = model.params.map(({ id, value }) => `${id}=${value}`);
	return `${model.id}[${entries.join(",")}]`;
};
const formatVariant = (id, variant) => {
	const selection = formatModel({
		id,
		params: variant.params
	});
	const flags = `${variant.isDefault ? " [default]" : ""}${variant.isMaxMode ? " [max mode]" : ""}`;
	return `  - ${selection} (${variant.displayName})${flags}`;
};
/** Lists each model and its variants in the exact form the `model` input accepts. */
const formatCatalog = (models) => {
	const lines = ["Models this API key can use:"];
	for (const model of models) {
		lines.push(`- ${model.id} (${model.displayName})`);
		for (const variant of model.variants ?? []) lines.push(formatVariant(model.id, variant));
	}
	return lines.join("\n");
};
/**
* Fills in the catalog's default settings for a model the author gave fewer
* settings than it has. Cursor does not apply them itself, and rejects a
* parameterized model that arrives without them on plans with fixed settings.
* The author's values win and keep the default variant's order.
*/
const withDefaultSettings = (selection, catalog) => {
	const defaults = catalog.find(({ aliases, id }) => id === selection.id || aliases?.includes(selection.id))?.variants?.find((variant) => variant.isDefault)?.params;
	if (!defaults || defaults.length === 0) return selection;
	const authored = selection.params ?? [];
	const authoredValues = new Map(authored.map(({ id, value }) => [id, value]));
	const params = defaults.map(({ id, value }) => ({
		id,
		value: authoredValues.get(id) ?? value
	}));
	const defaultIds = new Set(defaults.map(({ id }) => id));
	for (const param of authored) if (!defaultIds.has(param.id)) params.push({ ...param });
	return {
		id: selection.id,
		params
	};
};
//#endregion
//#region src/input.ts
const DEFAULT_MODEL = "composer-2.5";
const VALID_PERMISSIONS = [
	"read-only",
	"read-write",
	"full"
];
/** Longest delay Node's timers accept; the runner skips the deadline beyond it. */
const MAX_TIMER_MS$1 = 2147483647;
const WHOLE_NUMBER = /^\d+$/u;
/** The variable `@actions/core` reads for the `api-key` input. */
const API_KEY_ENV = "INPUT_API-KEY";
const getInputs = () => {
	const cursorVersionRaw = getInput("cursor-version", { required: false });
	const cursorVersion = cursorVersionRaw.trim().length > 0 ? cursorVersionRaw.trim() : void 0;
	const apiKey = getInput("api-key", { required: true });
	Reflect.deleteProperty(process.env, API_KEY_ENV);
	const prompt = getInput("prompt", { required: true });
	const model = parseModel(getInput("model", { required: false }) || DEFAULT_MODEL);
	const workingDirectory = getInput("working-directory", { required: false }) || ".";
	const permissionsRaw = getInput("permissions", { required: false }) || "read-only";
	const timeoutRaw = getInput("timeout", { required: false }) || "300";
	if (cursorVersion && cursorVersion !== "latest") warning("The 'cursor-version' input is deprecated. The Action now uses the official @cursor/sdk which automatically manages the agent version.");
	if (!VALID_PERMISSIONS.includes(permissionsRaw)) throw new Error(`Invalid 'permissions' value: '${permissionsRaw}'. Must be one of: ${VALID_PERMISSIONS.join(", ")}`);
	const timeout = WHOLE_NUMBER.test(timeoutRaw) ? Number(timeoutRaw) : NaN;
	if (!Number.isFinite(timeout) || timeout <= 0 || timeout * 1e3 > MAX_TIMER_MS$1) throw new Error(`Invalid 'timeout' value: '${timeoutRaw}'. Must be a positive integer (seconds) of at most ${Math.floor(MAX_TIMER_MS$1 / 1e3)}.`);
	if (timeout > 3600) warning(`Timeout is set to ${timeout}s (${Math.round(timeout / 60)}min). This is unusually long. Consider if your prompt can be shortened.`);
	if (!prompt.trim()) throw new Error("The 'prompt' input cannot be empty.");
	return {
		apiKey,
		...cursorVersion === void 0 ? {} : { cursorVersion },
		model,
		permissions: permissionsRaw,
		prompt,
		timeout,
		workingDirectory
	};
};
//#endregion
//#region src/output.ts
/**
* The SDK returns the final assistant message as plain text. Only whitespace
* and stray terminal control sequences are removed; a JSON-shaped answer is
* published as-is so callers can parse the whole object.
*/
const parseSummary = (stdout) => stripVTControlCharacters(stdout).trim();
const buildSummaryTableRows = (result) => {
	const rows = [["Status", result.exitCode === 0 ? "✅ Success" : `❌ Failed (exit ${result.exitCode})`], ["Exit Code", String(result.exitCode)]];
	if (result.status) rows.push(["Agent Status", result.status]);
	if (result.durationMs !== void 0) rows.push(["Duration", `${(result.durationMs / 1e3).toFixed(1)}s`]);
	const { usage } = result;
	if (usage?.inputTokens !== void 0) rows.push(["Input Tokens", String(usage.inputTokens)]);
	if (usage?.outputTokens !== void 0) rows.push(["Output Tokens", String(usage.outputTokens)]);
	if (usage?.cacheReadTokens !== void 0 && usage.cacheReadTokens > 0) rows.push(["Cache Read Tokens", String(usage.cacheReadTokens)]);
	if (usage?.totalTokens !== void 0) rows.push(["Total Tokens", String(usage.totalTokens)]);
	return rows;
};
const BACKTICK_RUN = /`+/gu;
/** Wraps text in a fence longer than any backtick run inside it, so the text cannot close it. */
const fenced = (text) => {
	let longest = 0;
	for (const [run] of text.matchAll(BACKTICK_RUN)) longest = Math.max(longest, run.length);
	const fence = "`".repeat(Math.max(3, longest + 1));
	return `\n${fence}\n${text}\n${fence}\n`;
};
const writeJobSummary = async (text, result) => {
	const tableRows = buildSummaryTableRows(result);
	await summary.addHeading("Cursor Agent Run", 2).addTable([[{
		data: "Field",
		header: true
	}, {
		data: "Value",
		header: true
	}], ...tableRows]).addHeading("Agent Response", 3).addRaw(text ? fenced(text) : "\n_No output was produced._\n");
	const errText = result.stderr.trim();
	if (errText) await summary.addHeading("Agent Error (stderr)", 3).addRaw(fenced(`${errText.slice(0, 2e4)}${errText.length > 2e4 ? "\n… (truncated)" : ""}`));
	const models = result.availableModels?.trim();
	if (models) await summary.addHeading("Available models", 3).addRaw(fenced(`${models.slice(0, 2e4)}${models.length > 2e4 ? "\n… (truncated)" : ""}`));
	await summary.write();
};
const setMetricOutputs = (result) => {
	if (result.durationMs !== void 0) setOutput("duration-ms", String(result.durationMs));
	const { usage } = result;
	if (usage?.totalTokens !== void 0) setOutput("total-tokens", String(usage.totalTokens));
	if (usage?.inputTokens !== void 0) setOutput("input-tokens", String(usage.inputTokens));
	if (usage?.outputTokens !== void 0) setOutput("output-tokens", String(usage.outputTokens));
};
const setOutputs = async (result) => {
	const text = parseSummary(result.stdout);
	const status = result.status ?? (result.exitCode === 0 ? "finished" : "error");
	setOutput("summary", text);
	setOutput("exit-code", String(result.exitCode));
	setOutput("status", status);
	setMetricOutputs(result);
	await writeJobSummary(text, result);
	const { usage } = result;
	return {
		durationMs: result.durationMs,
		exitCode: result.exitCode,
		inputTokens: usage?.inputTokens,
		outputTokens: usage?.outputTokens,
		status,
		summary: text,
		totalTokens: usage?.totalTokens
	};
};
const maskSecret = (apiKey) => setSecret(apiKey);
//#endregion
//#region src/permissions.ts
/**
* Tool names come from the SDK's `ToolName` vocabulary
* (node_modules/@cursor/sdk/dist/esm/options.d.ts). `Agent.create` throws a
* ConfigurationError for a name it does not know, so only use names from that
* literal list.
*/
const READ_ONLY_TOOLS = [
	"read",
	"grep",
	"glob",
	"ls",
	"semSearch",
	"readLints",
	"webSearch",
	"webFetch",
	"readTodos",
	"updateTodos"
];
/** File edits stay available; commands and subagents (which carry their own shell) do not. */
const READ_WRITE_DISALLOWED_TOOLS = ["shell", "task"];
const toolRestrictionsFor = (permission) => {
	switch (permission) {
		case "read-only": return { tools: [...READ_ONLY_TOOLS] };
		case "read-write": return { disallowedTools: [...READ_WRITE_DISALLOWED_TOOLS] };
		case "full": return {};
		default: throw new Error(`Unhandled permissions value: ${String(permission)}`);
	}
};
//#endregion
//#region src/progress.ts
/** The argument that names what each tool acts on. */
const TARGET_FIELD = {
	delete: "path",
	edit: "path",
	glob: "globPattern",
	grep: "pattern",
	ls: "path",
	mcp: "toolName",
	read: "path",
	readLints: "paths",
	semSearch: "query",
	shell: "command",
	task: "description"
};
const MAX_TARGET_LENGTH = 160;
const WHITESPACE = /\s+/gu;
const LEGACY_COMMAND_PREFIX = "##[";
const LEADING_COMMAND = /^(?<indent>\s*)::/u;
const isStringArray = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
const rawTarget = (name, args) => {
	const field = TARGET_FIELD[name];
	if (field === void 0 || typeof args !== "object" || args === null) return "";
	const value = Reflect.get(args, field);
	if (typeof value === "string") return value;
	return isStringArray(value) ? value.join(", ") : "";
};
const targetOf = (name, args) => {
	const target = rawTarget(name, args).replace(WHITESPACE, " ").trim();
	return target.length > MAX_TARGET_LENGTH ? `${target.slice(0, MAX_TARGET_LENGTH)}…` : target;
};
const reportsError = (result) => typeof result === "object" && result !== null && Reflect.get(result, "status") === "error";
/**
* The runner reads workflow commands from the step log: `::name::` at the
* start of a line, and the older `##[name]` anywhere in one. The model picks
* tool arguments, so a logged line must carry neither.
*/
const withoutWorkflowCommands = (line) => line.replaceAll(LEGACY_COMMAND_PREFIX, "## [").replace(LEADING_COMMAND, "$<indent>: :");
/**
* One log line per finished tool call. Running events are skipped because the
* server can stream them while the model is still writing the arguments.
*/
const toolCallLine = (event) => {
	if (event.type !== "tool_call" || event.status === "running") return;
	const failed = event.status === "error" || reportsError(event.result);
	return withoutWorkflowCommands([
		event.name,
		targetOf(event.name, event.args),
		failed ? "failed" : ""
	].filter((part) => part !== "").join(" "));
};
//#endregion
//#region src/runner.ts
/** Longest delay Node's timers accept; larger values would fire immediately. */
const MAX_TIMER_MS = 2147483647;
/** How long to wait for the SDK to settle after a cancel request. */
const DEFAULT_CANCEL_GRACE_MS = 1e4;
/** How long to wait for the agent to release its local executor. */
const DEFAULT_DISPOSE_TIMEOUT_MS = 15e3;
/** How long to wait for the model catalog before the run starts. */
const CATALOG_TIMEOUT_MS = 1e4;
const MODEL_ERROR = /model/iu;
const extractErrorMessage = (error) => {
	if (error instanceof Error) return error.cause ? `${error.message}\nCause: ${error.cause}` : error.message;
	return String(error);
};
/** Resolves to `undefined` when `promise` has not settled within `ms`. */
const withTimeout = async (promise, ms) => {
	const controller = new AbortController();
	try {
		return await Promise.race([promise, setTimeout$1(ms, void 0, { signal: controller.signal })]);
	} finally {
		controller.abort();
	}
};
/** When the `timeoutSeconds` deadline ends; `undefined` means no deadline. */
const deadlineFor = (timeoutSeconds) => {
	const timeoutMs = timeoutSeconds * 1e3;
	return timeoutMs > 0 && timeoutMs <= MAX_TIMER_MS ? performance.now() + timeoutMs : void 0;
};
/** Milliseconds left before `endsAt`, never below zero. */
const msUntil = (endsAt) => endsAt === void 0 ? void 0 : Math.max(0, endsAt - performance.now());
/** Like `withTimeout`, but waits for ever when `ms` is `undefined`. */
const waitFor = (promise, ms) => ms === void 0 ? promise : withTimeout(promise, ms);
/** Resolves to `undefined` instead of rejecting. */
const quietly = async (promise) => {
	try {
		return await promise;
	} catch {
		return;
	}
};
/** Resolves to the rejection as a value instead of rejecting. */
const settle = async (promise) => {
	try {
		return { result: await promise };
	} catch (error) {
		return { error };
	}
};
const disposeAgent = async (agent, timeoutMs) => {
	try {
		if (await withTimeout(agent[Symbol.asyncDispose]().then(() => true), timeoutMs) === void 0) warning(`The agent did not release its resources within ${timeoutMs}ms.`);
	} catch (error) {
		warning(`Failed to release the agent: ${extractErrorMessage(error)}`);
	}
};
/**
* The SDK streams the answer as `assistant` events, one text delta per event.
* `thinking` and `task` events also carry a `text` field, but that is the
* model's reasoning and subagent chatter, not the answer.
*/
const assistantText = (event) => {
	if (event.type !== "assistant") return "";
	let text = "";
	for (const block of event.message.content) if (block.type === "text") text += block.text;
	return text;
};
const mapUsage = (usage) => {
	if (!usage) return;
	const { cacheReadTokens, cacheWriteTokens, inputTokens, outputTokens, totalTokens } = usage;
	return {
		cacheReadTokens,
		cacheWriteTokens,
		inputTokens,
		outputTokens,
		totalTokens
	};
};
/**
* Creates the agent with `create`, hands it to `hold`, and sends the prompt,
* waiting at most `remainingMs`. Resolves to `undefined` when the deadline
* passes first. An agent created after that is released here, never held, and
* never sent the prompt. A run that starts after that is cancelled when it can
* be, and its agent is released again. A rejection before the deadline rejects
* out of this function.
*/
const startRun = async (create, prompt, hold, remainingMs, disposeTimeoutMs) => {
	let gaveUp = false;
	const started = await waitFor(settle((async () => {
		const agent = await create();
		if (gaveUp) {
			await disposeAgent(agent, disposeTimeoutMs);
			return;
		}
		hold(agent);
		const run = await agent.send(prompt);
		if (!gaveUp) return run;
		if (run.supports("cancel")) quietly(run.cancel());
		await disposeAgent(agent, disposeTimeoutMs);
	})()), remainingMs);
	if (started === void 0) {
		gaveUp = true;
		return;
	}
	if ("error" in started) throw started.error;
	return started.result;
};
/**
* Waits for `consume` for `remainingMs` (`undefined` for no deadline), then
* asks the SDK to cancel when it can and waits at most `cancelGraceMs` for the
* run to stop. A rejection before the deadline rejects out of this function.
*/
const settleRun = async (run, consume, remainingMs, cancelGraceMs) => {
	const settled = settle(consume);
	const result = await waitFor(consume, remainingMs);
	if (result !== void 0) return {
		kind: "settled",
		result,
		timedOut: false
	};
	const cancelRequested = run.supports("cancel");
	if (cancelRequested) quietly(run.cancel());
	const late = await withTimeout(settled, cancelGraceMs);
	if (late === void 0) return {
		cancelRequested,
		kind: "unsettled"
	};
	if ("error" in late) return {
		cancelRequested,
		error: late.error,
		kind: "failed-late"
	};
	return {
		kind: "settled",
		result: late.result,
		timedOut: true
	};
};
/** Only `finished` passes, so a status the SDK adds later fails the step. */
const judgeResult = (result, timedOut, timeoutSeconds) => {
	const { status } = result;
	if (status === "finished") return {
		exitCode: 0,
		status,
		warning: timedOut ? `Agent run exceeded the ${timeoutSeconds}s timeout but finished within the grace period.` : void 0
	};
	if (status === "error") {
		const error = result.error?.message ?? "Agent run failed with error.";
		return {
			error,
			exitCode: 1,
			status,
			warning: `Agent execution failed: ${error}`
		};
	}
	let error = `Agent run ended with status '${status}'.`;
	if (status === "cancelled") error = timedOut ? `Agent run timed out after ${timeoutSeconds}s and was cancelled.` : "Agent run was cancelled.";
	return {
		error,
		exitCode: 1,
		status,
		warning: error
	};
};
const judgeOutcome = (outcome, timeoutSeconds, cancelGraceMs) => {
	if (outcome.kind === "settled") return judgeResult(outcome.result, outcome.timedOut, timeoutSeconds);
	if (outcome.kind === "failed-late") {
		const error = `Agent run timed out after ${timeoutSeconds}s and ended with an error: ${extractErrorMessage(outcome.error)}`;
		return {
			error,
			exitCode: 1,
			status: outcome.cancelRequested ? "cancelled" : "error",
			warning: error
		};
	}
	if (outcome.kind === "not-started") {
		const error = `Agent run timed out after ${timeoutSeconds}s before the run started.`;
		return {
			error,
			exitCode: 1,
			status: "cancelled",
			warning: error
		};
	}
	const error = outcome.cancelRequested ? `Agent run timed out after ${timeoutSeconds}s and did not stop within ${cancelGraceMs}ms of the cancel request.` : `Agent run timed out after ${timeoutSeconds}s. It cannot be cancelled and did not finish within ${cancelGraceMs}ms.`;
	return {
		error,
		exitCode: 1,
		status: "cancelled",
		warning: error
	};
};
/** Best-effort: `undefined` when the catalog cannot be fetched in time. */
const fetchCatalog = (apiKey, timeoutMs) => withTimeout(quietly(Cursor.models.list({ apiKey })), timeoutMs);
const describeAvailableModels = (catalog, status, stderr) => {
	if (!catalog || status !== "error" || !MODEL_ERROR.test(stderr)) return;
	const listing = formatCatalog(catalog);
	info(listing);
	return listing;
};
const runAgent = async (inputs, options = {}) => {
	const cwd = path.resolve(inputs.workingDirectory);
	const cancelGraceMs = options.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS;
	const disposeTimeoutMs = options.disposeTimeoutMs ?? DEFAULT_DISPOSE_TIMEOUT_MS;
	info(`Running Cursor Agent in: ${cwd}`);
	const catalog = await fetchCatalog(inputs.apiKey, options.catalogTimeoutMs ?? CATALOG_TIMEOUT_MS);
	const model = catalog ? withDefaultSettings(inputs.model, catalog) : inputs.model;
	info(`Model: ${formatModel(model)}`);
	info(`Permissions: ${inputs.permissions}`);
	let stdout = "";
	let stderr = "";
	let exitCode = 0;
	let status = "finished";
	let durationMs;
	let usage;
	let agent;
	const endsAt = deadlineFor(inputs.timeout);
	try {
		const run = await startRun(() => Agent.create({
			apiKey: inputs.apiKey,
			local: { cwd },
			model,
			...toolRestrictionsFor(inputs.permissions)
		}), inputs.prompt, (created) => {
			agent = created;
		}, msUntil(endsAt), disposeTimeoutMs);
		let outcome = { kind: "not-started" };
		if (run !== void 0) outcome = await settleRun(run, (async () => {
			for await (const event of run.stream()) {
				stdout += assistantText(event);
				const line = toolCallLine(event);
				if (line !== void 0) info(line);
			}
			return await run.wait();
		})(), msUntil(endsAt), cancelGraceMs);
		if (outcome.kind === "settled") {
			const { result: runResult } = outcome;
			({durationMs} = runResult);
			usage = mapUsage(runResult.usage);
			if (runResult.result && typeof runResult.result === "string") stdout = runResult.result;
		}
		const verdict = judgeOutcome(outcome, inputs.timeout, cancelGraceMs);
		({exitCode, status} = verdict);
		if (verdict.error !== void 0) stderr += stderr ? `\n${verdict.error}` : verdict.error;
		if (verdict.warning !== void 0) warning(verdict.warning);
	} catch (error) {
		exitCode = 1;
		status = "error";
		stderr += extractErrorMessage(error);
		warning(`Agent execution failed: ${stderr}`);
	} finally {
		if (agent !== void 0) await disposeAgent(agent, disposeTimeoutMs);
	}
	return {
		availableModels: describeAvailableModels(catalog, status, stderr),
		durationMs,
		exitCode,
		status,
		stderr,
		stdout,
		usage
	};
};
//#endregion
//#region src/index.ts
/** How long a finished action may keep the process alive before it is ended. */
const EXIT_GRACE_MS = 5e3;
const run = async () => {
	try {
		const inputs = getInputs();
		maskSecret(inputs.apiKey);
		startGroup("🤖 Running cursor-agent");
		const result = await runAgent(inputs);
		endGroup();
		const outputs = await setOutputs(result);
		if (outputs.exitCode !== 0) setFailed(`cursor-agent exited with code ${outputs.exitCode}. See the job summary for details.`);
	} catch (error) {
		if (error instanceof Error) setFailed(error.message);
		else setFailed(String(error));
	}
};
/**
* A handle the SDK never closed, such as a request nobody aborted, keeps Node
* alive after the outputs are written, and the step with it. The timer is
* unreferenced, so a process that exits on its own is not delayed.
*/
const endLingeringProcess = () => {
	setTimeout(() => {
		process.stdout.write(`The action finished ${EXIT_GRACE_MS}ms ago but the process is still alive. Ending it.${EOL}`, () => process.exit());
	}, EXIT_GRACE_MS).unref();
};
const main = async () => {
	await run();
	endLingeringProcess();
};
main();
//#endregion
export { run };
