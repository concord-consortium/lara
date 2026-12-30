import {
  isAiActionResultMessage, isAiActionsMessage, isAiContextMessage, isAiReplyStatusMessage,
  isGuidanceStepStatusMessage, isGuidanceTargetsMessage, isStartAiTurnRequest
} from "./payload-checks";

type Check = (v: unknown) => boolean;
const expectRows = (check: Check, valid: unknown[], invalid: Array<[string, unknown]>) => {
  valid.forEach(v => expect(check(v)).toBe(true));
  [undefined, null, [], "text"].forEach(v => expect(check(v)).toBe(false));
  invalid.forEach(([name, v]) => expect([name, check(v)]).toEqual([name, false]));
};

describe("payload checks", () => {
  it("checks guidanceTargets", () => {
    const target = { id: "wind", label: "Wind", visible: true };
    expectRows(isGuidanceTargetsMessage, [
      { targets: [target] }, { targets: [] }, { targets: Object.assign([target], { every: 1 }) }
    ], [
      ["targets missing", {}],
      ["targets as an object", { targets: { wind: target } }],
      ["id missing", { targets: [{ label: "Wind", visible: true }] }],
      ["id a number", { targets: [{ ...target, id: 1 }] }],
      ["label missing", { targets: [{ id: "wind", visible: true }] }],
      ["visible a string", { targets: [{ ...target, visible: "yes" }] }],
      ["target null", { targets: [null] }],
      ["duplicate ids", { targets: [target, { ...target, label: "Other" }] }],
      ["a hole", { targets: [ , target] }],
      ["duplicate __proto__ ids", JSON.parse(
        '{"targets":[{"id":"__proto__","label":"a","visible":true},{"id":"__proto__","label":"b","visible":true}]}')]
    ]);
  });

  it("checks guidanceStepStatus", () => {
    expectRows(isGuidanceStepStatusMessage, [
      { stepId: "s1", status: "waiting" },
      { stepId: "s1", status: "shown" },
      { stepId: "s1", status: "completed" },
      { stepId: "s1", status: "dismissed", reason: "replaced" },
      { stepId: "s1", status: "cannotShow", reason: "locked" }
    ], [
      ["stepId missing", { status: "shown" }],
      ["stepId a number", { stepId: 1, status: "shown" }],
      ["status out of list", { stepId: "s1", status: "previous" }],
      ["status inherited key", { stepId: "s1", status: "toString" }],
      ["reason a number", { stepId: "s1", status: "dismissed", reason: 3 }]
    ]);
  });

  it("checks aiActions", () => {
    const action = { name: "setWind", label: "Set wind", description: "Sets the wind", parameters: { type: "object" } };
    expectRows(isAiActionsMessage, [
      { actions: [action] },
      { actions: [] },
      { actions: [{ ...action, kind: "setting" }, { ...action, name: "start", kind: "command" }] }
    ], [
      ["actions missing", {}],
      ["actions as an object", { actions: { setWind: action } }],
      ["name missing", { actions: [{ ...action, name: undefined }] }],
      ["label a number", { actions: [{ ...action, label: 1 }] }],
      ["description a number", { actions: [{ ...action, description: 1 }] }],
      ["parameters missing", { actions: [{ ...action, parameters: undefined }] }],
      ["parameters an array", { actions: [{ ...action, parameters: [] }] }],
      ["kind out of list", { actions: [{ ...action, kind: "toggle" }] }],
      ["duplicate names", { actions: [action, { ...action, label: "Other" }] }],
      ["a hole", { actions: [ , action] }],
      ["duplicate __proto__ names", JSON.parse(
        '{"actions":[{"name":"__proto__","label":"a","parameters":{}},{"name":"__proto__","label":"b","parameters":{}}]}')]
    ]);
  });

  it("checks aiContext", () => {
    expectRows(isAiContextMessage, [
      { context: { wind: 3 } },
      { context: {}, hostRequestId: "h1" }
    ], [
      ["context missing", {}],
      ["context an array", { context: [] }],
      ["context null", { context: null }],
      ["hostRequestId a number", { context: {}, hostRequestId: 1 }],
      ["run with an unknown state", { context: {}, run: { state: "stopped", runId: "r1" } }]
    ]);
  });

  it("checks the run state on aiContext", () => {
    const withRun = (run: unknown) => ({ context: {}, run });
    expectRows(isAiContextMessage, [
      withRun({ state: "idle" }),
      withRun({ state: "running", runId: "r1" }),
      withRun({ state: "paused", runId: "r1" }),
      withRun({ state: "ended", runId: "r1" }),
      withRun({ state: "ended", runId: "r1", endReason: "completed" }),
      withRun({ state: "ended", runId: "r1", endReason: "reset" })
    ], [
      ["idle with a runId", withRun({ state: "idle", runId: "r1" })],
      ["idle with an endReason", withRun({ state: "idle", endReason: "completed" })],
      ["running without a runId", withRun({ state: "running" })],
      ["paused without a runId", withRun({ state: "paused" })],
      ["ended without a runId", withRun({ state: "ended" })],
      ["running with an empty runId", withRun({ state: "running", runId: "" })],
      ["paused with an empty runId", withRun({ state: "paused", runId: "" })],
      ["ended with an empty runId", withRun({ state: "ended", runId: "" })],
      ["running with an endReason", withRun({ state: "running", runId: "r1", endReason: "completed" })],
      ["ended with an unknown endReason", withRun({ state: "ended", runId: "r1", endReason: "stopped" })],
      ["run not an object", withRun("running")]
    ]);
  });

  it("checks startAiTurn", () => {
    const turn = { requestId: 1, text: "Why?", targetId: "help", replyTo: "interactive", context: { wind: 3 } };
    expectRows(isStartAiTurnRequest, [turn, { requestId: 2, targetId: "help", replyTo: "chat" }], [
      ["requestId a string", { ...turn, requestId: "1" }],
      ["text a number", { ...turn, text: 1 }],
      ["targetId missing", { ...turn, targetId: undefined }],
      ["targetId empty", { ...turn, targetId: "" }],
      ["targetId a number", { ...turn, targetId: 1 }],
      ["replyTo missing", { ...turn, replyTo: undefined }],
      ["replyTo out of list", { ...turn, replyTo: "panel" }],
      ["context an array", { ...turn, context: [] }]
    ]);
  });

  it("checks aiActionResult", () => {
    const result = { hostRequestId: "h1", status: "applied", changes: [{ field: "wind", from: 1, to: 3 }] };
    expectRows(isAiActionResultMessage, [
      result,
      { hostRequestId: "h1", status: "declined" },
      { hostRequestId: "h1", status: "refused", reason: "running" },
      { hostRequestId: "h1", status: "failed" },
      { hostRequestId: "h1", status: "declined", changeId: "c", confirmationId: "c-c1" }
    ], [
      ["hostRequestId missing", { status: "applied" }],
      ["status out of list", { hostRequestId: "h1", status: "done" }],
      ["reason a number", { hostRequestId: "h1", status: "refused", reason: 1 }],
      ["changeId a number", { ...result, changeId: 1 }],
      ["confirmationId a number", { ...result, confirmationId: 1 }],
      ["changes as an object", { ...result, changes: { wind: 3 } }],
      ["change without a field", { ...result, changes: [{ to: 3 }] }],
      ["a hole in changes", { ...result, changes: [ , { field: "wind" }] }]
    ]);
  });

  it("checks aiReplyStatus", () => {
    expectRows(isAiReplyStatusMessage, [{ turnId: "t1", shown: true }, { turnId: "t1", shown: false }], [
      ["turnId missing", { shown: true }],
      ["shown a string", { turnId: "t1", shown: "true" }],
      ["shown missing", { turnId: "t1" }]
    ]);
  });
});
