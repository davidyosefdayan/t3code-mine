import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "vite-plus/test";

import { wroteAfterStayingQuiet } from "./quietRun.ts";

const turn = (...steps: ReadonlyArray<string>) =>
  steps.map(
    (step, ordinal) =>
      (step.startsWith("says")
        ? { type: "assistant_message", text: step.slice(5), ordinal }
        : step === "command"
          ? { type: "command_execution", ordinal }
          : {
              type: "dynamic_tool",
              toolName: `mcp__t3-code__${step}`,
              ordinal,
            }) as OrchestrationV2TurnItem,
  );

describe("wroteAfterStayingQuiet", () => {
  it.each([
    ["ends on staying quiet", ["says Checking", "command", "t3_stay_quiet"], false],
    ["finishes the job anyway", ["t3_stay_quiet", "command", "says All three passed"], true],
    ["works again and stays quiet", ["t3_stay_quiet", "says Hm", "t3_stay_quiet"], false],
    ["only tidies up afterwards", ["t3_stay_quiet", "t3_background_wait", "says "], false],
  ])("%s", (_name, steps, wrote) => {
    expect(wroteAfterStayingQuiet(turn(...steps))).toBe(wrote);
  });
});
