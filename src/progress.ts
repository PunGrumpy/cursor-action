import type { SDKMessage } from "@cursor/sdk";

/** The argument that names what each tool acts on. */
const TARGET_FIELD: Readonly<Record<string, string>> = {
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
  task: "description",
};

const MAX_TARGET_LENGTH = 160;
const WHITESPACE = /\s+/gu;
const LEGACY_COMMAND_PREFIX = "##[";
const LEADING_COMMAND = /^(?<indent>\s*)::/u;

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const rawTarget = (name: string, args: unknown): string => {
  const field = TARGET_FIELD[name];
  if (field === undefined || typeof args !== "object" || args === null) {
    return "";
  }
  const value: unknown = Reflect.get(args, field);
  if (typeof value === "string") {
    return value;
  }
  return isStringArray(value) ? value.join(", ") : "";
};

const targetOf = (name: string, args: unknown): string => {
  const target = rawTarget(name, args).replace(WHITESPACE, " ").trim();
  return target.length > MAX_TARGET_LENGTH
    ? `${target.slice(0, MAX_TARGET_LENGTH)}…`
    : target;
};

const reportsError = (result: unknown): boolean =>
  typeof result === "object" &&
  result !== null &&
  Reflect.get(result, "status") === "error";

/**
 * The runner reads workflow commands from the step log: `::name::` at the
 * start of a line, and the older `##[name]` anywhere in one. The model picks
 * tool arguments, so a logged line must carry neither.
 */
const withoutWorkflowCommands = (line: string): string =>
  line
    .replaceAll(LEGACY_COMMAND_PREFIX, "## [")
    .replace(LEADING_COMMAND, "$<indent>: :");

/**
 * One log line per finished tool call. Running events are skipped because the
 * server can stream them while the model is still writing the arguments.
 */
export const toolCallLine = (event: SDKMessage): string | undefined => {
  if (event.type !== "tool_call" || event.status === "running") {
    return undefined;
  }
  const failed = event.status === "error" || reportsError(event.result);
  return withoutWorkflowCommands(
    [event.name, targetOf(event.name, event.args), failed ? "failed" : ""]
      .filter((part) => part !== "")
      .join(" ")
  );
};
