import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { info, warning } from "@actions/core";
import { Agent, Cursor } from "@cursor/sdk";
import type {
  ModelListItem,
  Run,
  RunResult,
  SDKAgent,
  SDKMessage,
} from "@cursor/sdk";

import { formatCatalog, formatModel, withDefaultSettings } from "./model";
import { toolRestrictionsFor } from "./permissions";
import { toolCallLine } from "./progress";
import type { ActionInputs, AgentResult, TokenUsageStats } from "./types";

/** Longest delay Node's timers accept; larger values would fire immediately. */
const MAX_TIMER_MS = 2_147_483_647;
/** How long to wait for the SDK to settle after a cancel request. */
const DEFAULT_CANCEL_GRACE_MS = 10_000;
/** How long to wait for the agent to release its local executor. */
const DEFAULT_DISPOSE_TIMEOUT_MS = 15_000;

/** How long to wait for the model catalog before the run starts. */
const CATALOG_TIMEOUT_MS = 10_000;
const MODEL_ERROR = /model/iu;

export interface RunAgentOptions {
  cancelGraceMs?: number;
  catalogTimeoutMs?: number;
  disposeTimeoutMs?: number;
}

const extractErrorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    return error.cause
      ? `${error.message}\nCause: ${error.cause}`
      : error.message;
  }
  return String(error);
};

/** Resolves to `undefined` when `promise` has not settled within `ms`. */
const withTimeout = async <T>(
  promise: Promise<T>,
  ms: number
): Promise<T | undefined> => {
  const controller = new AbortController();
  try {
    return await Promise.race([
      promise,
      delay(ms, undefined, { signal: controller.signal }),
    ]);
  } finally {
    // Cancels the pending timer; the aborted delay is already handled by the race.
    controller.abort();
  }
};

/** When the `timeoutSeconds` deadline ends; `undefined` means no deadline. */
const deadlineFor = (timeoutSeconds: number): number | undefined => {
  const timeoutMs = timeoutSeconds * 1000;
  const hasDeadline = timeoutMs > 0 && timeoutMs <= MAX_TIMER_MS;
  return hasDeadline ? performance.now() + timeoutMs : undefined;
};

/** Milliseconds left before `endsAt`, never below zero. */
const msUntil = (endsAt: number | undefined): number | undefined =>
  endsAt === undefined ? undefined : Math.max(0, endsAt - performance.now());

/** Like `withTimeout`, but waits for ever when `ms` is `undefined`. */
const waitFor = <T>(
  promise: Promise<T>,
  ms: number | undefined
): Promise<T | undefined> =>
  ms === undefined ? promise : withTimeout(promise, ms);

/** Resolves to `undefined` instead of rejecting. */
const quietly = async <T>(promise: Promise<T>): Promise<T | undefined> => {
  try {
    return await promise;
  } catch {
    return undefined;
  }
};

/** Resolves to the rejection as a value instead of rejecting. */
const settle = async <T>(
  promise: Promise<T>
): Promise<{ result: T } | { error: unknown }> => {
  try {
    return { result: await promise };
  } catch (error) {
    return { error };
  }
};

const disposeAgent = async (
  agent: SDKAgent,
  timeoutMs: number
): Promise<void> => {
  try {
    const disposed = await withTimeout(
      agent[Symbol.asyncDispose]().then(() => true),
      timeoutMs
    );
    if (disposed === undefined) {
      warning(`The agent did not release its resources within ${timeoutMs}ms.`);
    }
  } catch (error) {
    warning(`Failed to release the agent: ${extractErrorMessage(error)}`);
  }
};

/**
 * The SDK streams the answer as `assistant` events, one text delta per event.
 * `thinking` and `task` events also carry a `text` field, but that is the
 * model's reasoning and subagent chatter, not the answer.
 */
const assistantText = (event: SDKMessage): string => {
  if (event.type !== "assistant") {
    return "";
  }
  let text = "";
  for (const block of event.message.content) {
    if (block.type === "text") {
      text += block.text;
    }
  }
  return text;
};

const mapUsage = (usage: RunResult["usage"]): TokenUsageStats | undefined => {
  if (!usage) {
    return undefined;
  }
  const {
    cacheReadTokens,
    cacheWriteTokens,
    inputTokens,
    outputTokens,
    totalTokens,
  } = usage;
  return {
    cacheReadTokens,
    cacheWriteTokens,
    inputTokens,
    outputTokens,
    totalTokens,
  };
};

type RunOutcome =
  /** The run settled, before the deadline or within the grace period. */
  | { kind: "settled"; result: RunResult; timedOut: boolean }
  /** The run rejected after the deadline. */
  | { kind: "failed-late"; error: unknown; cancelRequested: boolean }
  /** The grace period ended and the run had not settled. */
  | { kind: "unsettled"; cancelRequested: boolean }
  /** The deadline passed before the agent was created and the prompt sent. */
  | { kind: "not-started" };

/**
 * Creates the agent with `create`, hands it to `hold`, and sends the prompt,
 * waiting at most `remainingMs`. Resolves to `undefined` when the deadline
 * passes first. An agent created after that is released here, never held, and
 * never sent the prompt. A run that starts after that is cancelled when it can
 * be, and its agent is released again. A rejection before the deadline rejects
 * out of this function.
 */
const startRun = async (
  create: () => Promise<SDKAgent>,
  prompt: string,
  hold: (agent: SDKAgent) => void,
  remainingMs: number | undefined,
  disposeTimeoutMs: number
): Promise<Run | undefined> => {
  let gaveUp = false;
  // Once the deadline passes nobody awaits the start; `settle` keeps a late
  // rejection from `create` or `send` as a value instead of an unhandled one.
  const start = settle(
    (async (): Promise<Run | undefined> => {
      const agent = await create();
      if (gaveUp) {
        await disposeAgent(agent, disposeTimeoutMs);
        return undefined;
      }
      hold(agent);
      const run = await agent.send(prompt);
      if (!gaveUp) {
        return run;
      }
      if (run.supports("cancel")) {
        // Not awaited: the bounded release below is the last wait here.
        quietly(run.cancel());
      }
      // `send` takes the local executor, so the release in `runAgent` may
      // have come too early to free it.
      await disposeAgent(agent, disposeTimeoutMs);
      return undefined;
    })()
  );

  const started = await waitFor(start, remainingMs);
  if (started === undefined) {
    gaveUp = true;
    return undefined;
  }
  if ("error" in started) {
    throw started.error;
  }
  return started.result;
};

/**
 * Waits for `consume` for `remainingMs` (`undefined` for no deadline), then
 * asks the SDK to cancel when it can and waits at most `cancelGraceMs` for the
 * run to stop. A rejection before the deadline rejects out of this function.
 */
const settleRun = async (
  run: Run,
  consume: Promise<RunResult>,
  remainingMs: number | undefined,
  cancelGraceMs: number
): Promise<RunOutcome> => {
  // Once the deadline passes nobody awaits `consume` directly; this keeps a
  // late rejection as a value instead of an unhandled rejection.
  const settled = settle(consume);

  const result = await waitFor(consume, remainingMs);
  if (result !== undefined) {
    return { kind: "settled", result, timedOut: false };
  }

  const cancelRequested = run.supports("cancel");
  if (cancelRequested) {
    // Not awaited: the one grace period below bounds the whole wait.
    quietly(run.cancel());
  }
  const late = await withTimeout(settled, cancelGraceMs);
  if (late === undefined) {
    return { cancelRequested, kind: "unsettled" };
  }
  if ("error" in late) {
    return { cancelRequested, error: late.error, kind: "failed-late" };
  }
  return { kind: "settled", result: late.result, timedOut: true };
};

interface Verdict {
  exitCode: number;
  status: string;
  /** Appended to `stderr`. */
  error?: string;
  warning?: string;
}

/** Only `finished` passes, so a status the SDK adds later fails the step. */
const judgeResult = (
  result: RunResult,
  timedOut: boolean,
  timeoutSeconds: number
): Verdict => {
  const { status } = result;
  if (status === "finished") {
    return {
      exitCode: 0,
      status,
      warning: timedOut
        ? `Agent run exceeded the ${timeoutSeconds}s timeout but finished within the grace period.`
        : undefined,
    };
  }
  if (status === "error") {
    const error = result.error?.message ?? "Agent run failed with error.";
    return {
      error,
      exitCode: 1,
      status,
      warning: `Agent execution failed: ${error}`,
    };
  }
  let error = `Agent run ended with status '${status}'.`;
  if (status === "cancelled") {
    error = timedOut
      ? `Agent run timed out after ${timeoutSeconds}s and was cancelled.`
      : "Agent run was cancelled.";
  }
  return { error, exitCode: 1, status, warning: error };
};

const judgeOutcome = (
  outcome: RunOutcome,
  timeoutSeconds: number,
  cancelGraceMs: number
): Verdict => {
  if (outcome.kind === "settled") {
    return judgeResult(outcome.result, outcome.timedOut, timeoutSeconds);
  }
  if (outcome.kind === "failed-late") {
    const error = `Agent run timed out after ${timeoutSeconds}s and ended with an error: ${extractErrorMessage(outcome.error)}`;
    // The action asked for the cancel, so the run counts as cancelled.
    const status = outcome.cancelRequested ? "cancelled" : "error";
    return { error, exitCode: 1, status, warning: error };
  }
  if (outcome.kind === "not-started") {
    const error = `Agent run timed out after ${timeoutSeconds}s before the run started.`;
    return { error, exitCode: 1, status: "cancelled", warning: error };
  }
  const error = outcome.cancelRequested
    ? `Agent run timed out after ${timeoutSeconds}s and did not stop within ${cancelGraceMs}ms of the cancel request.`
    : `Agent run timed out after ${timeoutSeconds}s. It cannot be cancelled and did not finish within ${cancelGraceMs}ms.`;
  return { error, exitCode: 1, status: "cancelled", warning: error };
};

/** Best-effort: `undefined` when the catalog cannot be fetched in time. */
const fetchCatalog = (
  apiKey: string,
  timeoutMs: number
): Promise<ModelListItem[] | undefined> =>
  withTimeout(quietly(Cursor.models.list({ apiKey })), timeoutMs);

const describeAvailableModels = (
  catalog: readonly ModelListItem[] | undefined,
  status: string,
  stderr: string
): string | undefined => {
  if (!catalog || status !== "error" || !MODEL_ERROR.test(stderr)) {
    return undefined;
  }
  const listing = formatCatalog(catalog);
  info(listing);
  return listing;
};

export const runAgent = async (
  inputs: ActionInputs,
  options: RunAgentOptions = {}
): Promise<AgentResult> => {
  const cwd = path.resolve(inputs.workingDirectory);
  const cancelGraceMs = options.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS;
  const disposeTimeoutMs =
    options.disposeTimeoutMs ?? DEFAULT_DISPOSE_TIMEOUT_MS;

  info(`Running Cursor Agent in: ${cwd}`);
  const catalog = await fetchCatalog(
    inputs.apiKey,
    options.catalogTimeoutMs ?? CATALOG_TIMEOUT_MS
  );
  const model = catalog
    ? withDefaultSettings(inputs.model, catalog)
    : inputs.model;
  info(`Model: ${formatModel(model)}`);
  info(`Permissions: ${inputs.permissions}`);

  let stdout = "";
  let stderr = "";
  let exitCode = 0;
  let status = "finished";
  let durationMs: number | undefined;
  let usage: TokenUsageStats | undefined;
  let agent: SDKAgent | undefined;
  const endsAt = deadlineFor(inputs.timeout);

  try {
    const run = await startRun(
      () =>
        Agent.create({
          apiKey: inputs.apiKey,
          local: { cwd },
          model,
          ...toolRestrictionsFor(inputs.permissions),
        }),
      inputs.prompt,
      (created) => {
        agent = created;
      },
      msUntil(endsAt),
      disposeTimeoutMs
    );

    let outcome: RunOutcome = { kind: "not-started" };
    if (run !== undefined) {
      const consume = (async (): Promise<RunResult> => {
        for await (const event of run.stream()) {
          stdout += assistantText(event);
          const line = toolCallLine(event);
          if (line !== undefined) {
            info(line);
          }
        }
        return await run.wait();
      })();

      outcome = await settleRun(run, consume, msUntil(endsAt), cancelGraceMs);
    }

    if (outcome.kind === "settled") {
      const { result: runResult } = outcome;
      ({ durationMs } = runResult);
      usage = mapUsage(runResult.usage);

      if (runResult.result && typeof runResult.result === "string") {
        stdout = runResult.result;
      }
    }

    const verdict = judgeOutcome(outcome, inputs.timeout, cancelGraceMs);
    ({ exitCode, status } = verdict);
    if (verdict.error !== undefined) {
      stderr += stderr ? `\n${verdict.error}` : verdict.error;
    }
    if (verdict.warning !== undefined) {
      warning(verdict.warning);
    }
  } catch (error) {
    exitCode = 1;
    status = "error";
    stderr += extractErrorMessage(error);
    warning(`Agent execution failed: ${stderr}`);
  } finally {
    if (agent !== undefined) {
      await disposeAgent(agent, disposeTimeoutMs);
    }
  }

  const availableModels = describeAvailableModels(catalog, status, stderr);

  return {
    availableModels,
    durationMs,
    exitCode,
    status,
    stderr,
    stdout,
    usage,
  };
};
