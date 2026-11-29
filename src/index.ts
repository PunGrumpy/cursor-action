import { EOL } from "node:os";

import { endGroup, setFailed, startGroup } from "@actions/core";

import { getInputs } from "./input";
import { maskSecret, setOutputs } from "./output";
import { runAgent } from "./runner";

/** How long a finished action may keep the process alive before it is ended. */
const EXIT_GRACE_MS = 5000;

export const run = async (): Promise<void> => {
  try {
    const inputs = getInputs();
    maskSecret(inputs.apiKey);

    startGroup("🤖 Running cursor-agent");
    const result = await runAgent(inputs);
    endGroup();

    const outputs = await setOutputs(result);

    if (outputs.exitCode !== 0) {
      setFailed(
        `cursor-agent exited with code ${outputs.exitCode}. ` +
          `See the job summary for details.`
      );
    }
  } catch (error) {
    if (error instanceof Error) {
      setFailed(error.message);
    } else {
      setFailed(String(error));
    }
  }
};

/**
 * A handle the SDK never closed, such as a request nobody aborted, keeps Node
 * alive after the outputs are written, and the step with it. The timer is
 * unreferenced, so a process that exits on its own is not delayed.
 */
const endLingeringProcess = (): void => {
  const timer = setTimeout(() => {
    process.stdout.write(
      `The action finished ${EXIT_GRACE_MS}ms ago but the process is still alive. Ending it.${EOL}`,
      () => process.exit()
    );
  }, EXIT_GRACE_MS);
  timer.unref();
};

const main = async (): Promise<void> => {
  await run();
  endLingeringProcess();
};

main();
