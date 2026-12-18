import { setOutput, setSecret, summary } from "@actions/core";

import type { ActionOutputs, AgentResult } from "./types";

/**
 * The SDK returns the final assistant message as plain text. Only whitespace
 * and stray terminal colour codes are removed; a JSON-shaped answer is
 * published as-is so callers can parse the whole object.
 */
const parseSummary = (stdout: string): string =>
  stdout.trim().replaceAll(
    // eslint-disable-next-line no-control-regex
    /\u001B\[[0-9;]*[mGKHF]/gu,
    ""
  );

const buildSummaryTableRows = (result: AgentResult): string[][] => {
  const status =
    result.exitCode === 0
      ? "✅ Success"
      : `❌ Failed (exit ${result.exitCode})`;

  const rows: string[][] = [
    ["Status", status],
    ["Exit Code", String(result.exitCode)],
  ];

  if (result.status) {
    rows.push(["Agent Status", result.status]);
  }

  if (result.durationMs !== undefined) {
    rows.push(["Duration", `${(result.durationMs / 1000).toFixed(1)}s`]);
  }

  const { usage } = result;
  if (usage?.inputTokens !== undefined) {
    rows.push(["Input Tokens", String(usage.inputTokens)]);
  }

  if (usage?.outputTokens !== undefined) {
    rows.push(["Output Tokens", String(usage.outputTokens)]);
  }

  if (usage?.cacheReadTokens !== undefined && usage.cacheReadTokens > 0) {
    rows.push(["Cache Read Tokens", String(usage.cacheReadTokens)]);
  }

  if (usage?.totalTokens !== undefined) {
    rows.push(["Total Tokens", String(usage.totalTokens)]);
  }

  return rows;
};

const BACKTICK_RUN = /`+/gu;

/** Wraps text in a fence longer than any backtick run inside it, so the text cannot close it. */
const fenced = (text: string): string => {
  let longest = 0;
  for (const [run] of text.matchAll(BACKTICK_RUN)) {
    longest = Math.max(longest, run.length);
  }
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `\n${fence}\n${text}\n${fence}\n`;
};

const writeJobSummary = async (
  text: string,
  result: AgentResult
): Promise<void> => {
  const tableRows = buildSummaryTableRows(result);

  await summary
    .addHeading("Cursor Agent Run", 2)
    .addTable([
      [
        { data: "Field", header: true },
        { data: "Value", header: true },
      ],
      ...tableRows,
    ])
    .addHeading("Agent Response", 3)
    .addRaw(text ? fenced(text) : "\n_No output was produced._\n");

  const errText = result.stderr.trim();
  if (errText) {
    await summary
      .addHeading("Agent Error (stderr)", 3)
      .addRaw(
        fenced(
          `${errText.slice(0, 20_000)}${errText.length > 20_000 ? "\n… (truncated)" : ""}`
        )
      );
  }

  const models = result.availableModels?.trim();
  if (models) {
    await summary
      .addHeading("Available models", 3)
      .addRaw(
        fenced(
          `${models.slice(0, 20_000)}${models.length > 20_000 ? "\n… (truncated)" : ""}`
        )
      );
  }

  await summary.write();
};

const setMetricOutputs = (result: AgentResult): void => {
  if (result.durationMs !== undefined) {
    setOutput("duration-ms", String(result.durationMs));
  }
  const { usage } = result;
  if (usage?.totalTokens !== undefined) {
    setOutput("total-tokens", String(usage.totalTokens));
  }
  if (usage?.inputTokens !== undefined) {
    setOutput("input-tokens", String(usage.inputTokens));
  }
  if (usage?.outputTokens !== undefined) {
    setOutput("output-tokens", String(usage.outputTokens));
  }
};

export const setOutputs = async (
  result: AgentResult
): Promise<ActionOutputs> => {
  const text = parseSummary(result.stdout);
  const status =
    result.status ?? (result.exitCode === 0 ? "finished" : "error");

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
    totalTokens: usage?.totalTokens,
  };
};

export const maskSecret = (apiKey: string): void => setSecret(apiKey);
