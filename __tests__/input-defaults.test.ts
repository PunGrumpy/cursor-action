import { describe, expect, it, mock } from "bun:test";

import * as actionsCore from "@actions/core";

import { formatModel } from "../src/model";

interface Manifest {
  inputs: Record<string, { default?: string }>;
}

const isManifest = (value: unknown): value is Manifest =>
  typeof value === "object" &&
  value !== null &&
  "inputs" in value &&
  typeof value.inputs === "object" &&
  value.inputs !== null;

const mockGetInput = mock<typeof actionsCore.getInput>();

mock.module("@actions/core", () => ({
  ...actionsCore,
  getInput: mockGetInput,
  warning: mock<typeof actionsCore.warning>(),
}));

const { getInputs } = await import("../src/input");

const parsed: unknown = Bun.YAML.parse(await Bun.file("action.yml").text());
if (!isManifest(parsed)) {
  throw new Error("action.yml has no inputs map");
}
const manifest = parsed;

// A workflow that sets only the required inputs, on a runner that supplies no defaults.
const provided: Record<string, string> = {
  "api-key": "test-api-key",
  prompt: "Review this code",
};
mockGetInput.mockImplementation((name) => provided[name] ?? "");
const inputs = getInputs();

const fallbacks: [string, string][] = [
  ["model", formatModel(inputs.model)],
  ["working-directory", inputs.workingDirectory],
  ["permissions", inputs.permissions],
  ["timeout", String(inputs.timeout)],
];

describe("input defaults match action.yml", () => {
  it.each(fallbacks)(
    "%s falls back to its default in action.yml",
    (name, fallback) => {
      const manifestDefault = manifest.inputs[name]?.default;
      expect(manifestDefault).toBeString();
      expect(manifestDefault).not.toBe("");
      expect(manifestDefault).toBe(fallback);
    }
  );
});
