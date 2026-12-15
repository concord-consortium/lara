import {
  AiActionStatus, AiRunStateName, GuidanceStepStatus, IAiActionResultMessage, IAiActionsMessage, IAiContextMessage,
  IAiReplyStatusMessage, IAiRunState, IGuidanceStepStatusMessage, IGuidanceTargetsMessage, IStartAiTurnRequest
} from "../interactive-api-shared/types";

// Records keyed by the union, so adding a status to the shared types without adding it here fails to compile.
const stepStatuses: Record<GuidanceStepStatus, true> = {
  waiting: true, shown: true, completed: true, dismissed: true, cannotShow: true
};
const actionStatuses: Record<AiActionStatus, true> = { applied: true, declined: true, refused: true, failed: true };
const runStates: Record<AiRunStateName, true> = { idle: true, running: true, paused: true, ended: true };

const isObject = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === "string";
const isOptionalString = (v: unknown) => v === undefined || isString(v);
const isKey = (record: Record<string, true>, v: unknown) =>
  isString(v) && Object.prototype.hasOwnProperty.call(record, v);

export const isGuidanceTargetsMessage = (v: unknown): v is IGuidanceTargetsMessage =>
  isObject(v) && Array.isArray(v.targets) &&
  v.targets.every((t: unknown) => isObject(t) && isString(t.id) && isString(t.label) && typeof t.visible === "boolean");

export const isGuidanceStepStatusMessage = (v: unknown): v is IGuidanceStepStatusMessage =>
  isObject(v) && isString(v.stepId) && isKey(stepStatuses, v.status) && isOptionalString(v.reason);

export const isAiActionsMessage = (v: unknown): v is IAiActionsMessage =>
  isObject(v) && Array.isArray(v.actions) &&
  v.actions.every((a: unknown) => isObject(a) && isString(a.name) && isString(a.label) &&
    isOptionalString(a.description) && isObject(a.parameters));

const isAiRunState = (v: unknown): v is IAiRunState => {
  if (!isObject(v) || !isKey(runStates, v.state)) {
    return false;
  }
  if (v.state === "idle") {
    return v.runId === undefined && v.endReason === undefined;
  }
  if (!isString(v.runId) || v.runId === "") {
    return false;
  }
  return v.endReason === undefined || (v.state === "ended" && (v.endReason === "completed" || v.endReason === "reset"));
};

export const isAiContextMessage = (v: unknown): v is IAiContextMessage =>
  isObject(v) && isObject(v.context) && (v.run === undefined || isAiRunState(v.run)) &&
  isOptionalString(v.hostRequestId);

export const isStartAiTurnRequest = (v: unknown): v is IStartAiTurnRequest =>
  isObject(v) && typeof v.requestId === "number" && isOptionalString(v.text) &&
  isString(v.targetId) && v.targetId !== "" &&
  (v.replyTo === "interactive" || v.replyTo === "chat") && (v.context === undefined || isObject(v.context));

export const isAiActionResultMessage = (v: unknown): v is IAiActionResultMessage =>
  isObject(v) && isString(v.hostRequestId) && isKey(actionStatuses, v.status) && isOptionalString(v.reason) &&
  (v.changes === undefined ||
    (Array.isArray(v.changes) && v.changes.every((c: unknown) => isObject(c) && isString(c.field))));

export const isAiReplyStatusMessage = (v: unknown): v is IAiReplyStatusMessage =>
  isObject(v) && isString(v.turnId) && typeof v.shown === "boolean";
