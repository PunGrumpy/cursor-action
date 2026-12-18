import { beforeEach, describe, expect, it, mock } from "bun:test";

import * as actionsCore from "@actions/core";

const mockSetOutput = mock<typeof actionsCore.setOutput>();
const mockSetSecret = mock<typeof actionsCore.setSecret>();

const mockSummaryChain = {
  addHeading: mock(() => mockSummaryChain),
  addRaw: mock(() => mockSummaryChain),
  addTable: mock(() => mockSummaryChain),
  write: mock(() => Promise.resolve()),
};

mock.module("@actions/core", () => ({
  ...actionsCore,
  setOutput: mockSetOutput,
  setSecret: mockSetSecret,
  summary: mockSummaryChain,
}));

const { setOutputs, maskSecret } = await import("../src/output");

const rawSummaryWrites = (): unknown[] =>
  (mockSummaryChain.addRaw.mock.calls as unknown[][]).map(([raw]) => raw);

describe("setOutputs", () => {
  beforeEach(() => {
    mock.clearAllMocks();
    mockSummaryChain.addHeading.mockReturnValue(mockSummaryChain);
    mockSummaryChain.addTable.mockReturnValue(mockSummaryChain);
    mockSummaryChain.addRaw.mockReturnValue(mockSummaryChain);
    mockSummaryChain.write.mockResolvedValue();
  });

  it("sets outputs for plain text response", async () => {
    const result = {
      exitCode: 0,
      stderr: "",
      stdout: "Here is my analysis.",
    };
    const outputs = await setOutputs(result);

    expect(mockSetOutput).toHaveBeenCalledWith(
      "summary",
      "Here is my analysis."
    );
    expect(mockSetOutput).toHaveBeenCalledWith("exit-code", "0");
    expect(mockSetOutput).toHaveBeenCalledWith("status", "finished");
    expect(outputs.summary).toBe("Here is my analysis.");
    expect(outputs.exitCode).toBe(0);
    expect(outputs.status).toBe("finished");
    expect(mockSummaryChain.write).toHaveBeenCalled();
  });

  it("passes a JSON-shaped answer through unchanged", async () => {
    const stdout = JSON.stringify({
      findings: ["hardcoded token in config.ts"],
      summary: "only this field used to survive",
    });
    const outputs = await setOutputs({ exitCode: 0, stderr: "", stdout });

    expect(outputs.summary).toBe(stdout);
    expect(mockSetOutput).toHaveBeenCalledWith("summary", stdout);
  });

  it("wraps a plain answer in a three-backtick fence", async () => {
    await setOutputs({ exitCode: 0, stderr: "", stdout: "plain" });

    expect(rawSummaryWrites()).toContain("\n```\nplain\n```\n");
  });

  it("fences an answer containing a code block with a longer fence", async () => {
    const stdout = "Fix:\n```ts\nconst a = 1;\n```\nDone.";
    await setOutputs({ exitCode: 0, stderr: "", stdout });

    expect(rawSummaryWrites()).toContain(`\n\`\`\`\`\n${stdout}\n\`\`\`\`\n`);
  });

  it("fences stderr longer than its longest backtick run", async () => {
    const stderr = "oops `````  here";
    await setOutputs({ exitCode: 1, stderr, stdout: "answer" });

    expect(rawSummaryWrites()).toContain(
      `\n\`\`\`\`\`\`\n${stderr}\n\`\`\`\`\`\`\n`
    );
  });

  it("lists the available models under their own heading", async () => {
    const availableModels =
      "Models this API key can use:\n- stub-model (Stub Model)";
    await setOutputs({
      availableModels,
      exitCode: 1,
      status: "error",
      stderr: "Cannot use this model",
      stdout: "",
    });

    expect(mockSummaryChain.addHeading).toHaveBeenCalledWith(
      "Available models",
      3
    );
    expect(rawSummaryWrites()).toContain(
      `\n\`\`\`\n${availableModels}\n\`\`\`\n`
    );
  });

  it("leaves the model heading out when there is no list", async () => {
    await setOutputs({ exitCode: 1, stderr: "boom", stdout: "" });

    expect(mockSummaryChain.addHeading).not.toHaveBeenCalledWith(
      "Available models",
      3
    );
  });

  it("cuts stderr and the model list at 20000 characters", async () => {
    await setOutputs({
      availableModels: "y".repeat(20_001),
      exitCode: 1,
      stderr: "x".repeat(20_001),
      stdout: "",
    });

    expect(rawSummaryWrites()).toContain(
      `\n\`\`\`\n${"x".repeat(20_000)}\n… (truncated)\n\`\`\`\n`
    );
    expect(rawSummaryWrites()).toContain(
      `\n\`\`\`\n${"y".repeat(20_000)}\n… (truncated)\n\`\`\`\n`
    );

    mock.clearAllMocks();
    await setOutputs({
      availableModels: "y".repeat(20_000),
      exitCode: 1,
      stderr: "x".repeat(20_000),
      stdout: "",
    });

    expect(rawSummaryWrites()).toContain(
      `\n\`\`\`\n${"x".repeat(20_000)}\n\`\`\`\n`
    );
    expect(rawSummaryWrites()).toContain(
      `\n\`\`\`\n${"y".repeat(20_000)}\n\`\`\`\n`
    );
    expect(
      rawSummaryWrites().some((raw) => String(raw).includes("(truncated)"))
    ).toBe(false);
  });

  it("writes a note that renders when the run produced no output", async () => {
    const outputs = await setOutputs({ exitCode: 0, stderr: "", stdout: "" });

    expect(outputs.summary).toBe("");
    // A blank line has to separate the note from the <h3> before it, or
    // Markdown keeps it inside the HTML block and prints the underscores.
    expect(rawSummaryWrites()).toContain("\n_No output was produced._\n");
  });

  it("strips ANSI escape codes from stdout", async () => {
    const result = {
      exitCode: 0,
      stderr: "",
      stdout: "\u001B[32mGreen text\u001B[0m",
    };
    const outputs = await setOutputs(result);
    expect(outputs.summary).toBe("Green text");
  });

  it("strips terminal sequences other than colours", async () => {
    const outputs = await setOutputs({
      exitCode: 0,
      stderr: "",
      stdout: "\u001B[2K\u001B[1Aanswer\u001B]0;title\u0007",
    });
    expect(outputs.summary).toBe("answer");
  });

  it("passes through non-zero exit codes", async () => {
    const result = {
      exitCode: 1,
      stderr: "something failed",
      stdout: "error output",
    };
    const outputs = await setOutputs(result);
    expect(outputs.exitCode).toBe(1);
    expect(mockSetOutput).toHaveBeenCalledWith("exit-code", "1");
    expect(mockSetOutput).toHaveBeenCalledWith("status", "error");
    expect(outputs.status).toBe("error");
  });

  it("includes custom status, duration, and token usage in job summary", async () => {
    const result = {
      durationMs: 3500,
      exitCode: 1,
      status: "cancelled",
      stderr: "",
      stdout: "Done",
      usage: {
        cacheReadTokens: 50,
        inputTokens: 100,
        outputTokens: 150,
        totalTokens: 250,
      },
    };
    const outputs = await setOutputs(result);
    expect(outputs.status).toBe("cancelled");
    expect(outputs.durationMs).toBe(3500);
    expect(outputs.inputTokens).toBe(100);
    expect(outputs.outputTokens).toBe(150);
    expect(outputs.totalTokens).toBe(250);

    expect(mockSetOutput).toHaveBeenCalledWith("status", "cancelled");
    expect(mockSetOutput).toHaveBeenCalledWith("duration-ms", "3500");
    expect(mockSetOutput).toHaveBeenCalledWith("input-tokens", "100");
    expect(mockSetOutput).toHaveBeenCalledWith("output-tokens", "150");
    expect(mockSetOutput).toHaveBeenCalledWith("total-tokens", "250");

    expect(mockSummaryChain.addTable).toHaveBeenCalledWith(
      expect.arrayContaining([
        ["Agent Status", "cancelled"],
        ["Duration", "3.5s"],
        ["Input Tokens", "100"],
        ["Output Tokens", "150"],
        ["Cache Read Tokens", "50"],
        ["Total Tokens", "250"],
      ])
    );
  });
});

describe("maskSecret", () => {
  it("calls setSecret with the api key", () => {
    maskSecret("my-secret-key");
    expect(mockSetSecret).toHaveBeenCalledWith("my-secret-key");
  });
});
