import {
  AiActionKind, AiActionStatus, AiRunStateName, GuidanceStepStatus, IAiActionResultMessage, IAiActionsMessage,
  IAiContextMessage, IAiReplyStatusMessage, IAiRunState, IGuidanceStepStatusMessage, IGuidanceTargetsMessage,
  IStartAiTurnRequest
} from "../interactive-api-shared/types";

// Records keyed by the union, so adding a status to the shared types without adding it here fails to compile.
const stepStatuses: Record<GuidanceStepStatus, true> = {
  waiting: true, shown: true, completed: true, dismissed: true, cannotShow: true
};
const actionStatuses: Record<AiActionStatus, true> = { applied: true, declined: true, refused: true, failed: true };
const actionKinds: Record<AiActionKind, true> = { setting: true, command: true };
const runStates: Record<AiRunStateName, true> = { idle: true, running: true, paused: true, ended: true };

const isObject = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === "string";
const isOptionalString = (v: unknown) => v === undefined || isString(v);
const isKey = (record: Record<string, true>, v: unknown) =>
  isString(v) && Object.prototype.hasOwnProperty.call(record, v);
// Walks the list by index, so a hole fails and a payload's own properties cannot stand in for array methods.
const isListOf = (v: unknown, check: (item: any) => boolean): v is any[] => {
  if (!Array.isArray(v)) {
    return false;
  }
  for (let i = 0; i < v.length; i++) {
    if (!(i in v) || !check(v[i])) {
      return false;
    }
  }
  return true;
};
const hasUniqueKeys = (items: any[], key: string) => {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item[key])) {
      return false;
    }
    seen.add(item[key]);
  }
  return true;
};

export const isGuidanceTargetsMessage = (v: unknown): v is IGuidanceTargetsMessage =>
  isObject(v) &&
  isListOf(v.targets, t => isObject(t) && isString(t.id) && isString(t.label) && typeof t.visible === "boolean") &&
  hasUniqueKeys(v.targets, "id");

export const isGuidanceStepStatusMessage = (v: unknown): v is IGuidanceStepStatusMessage =>
  isObject(v) && isString(v.stepId) && isKey(stepStatuses, v.status) && isOptionalString(v.reason);

export const isAiActionsMessage = (v: unknown): v is IAiActionsMessage =>
  isObject(v) &&
  isListOf(v.actions, a => isObject(a) && isString(a.name) && isString(a.label) &&
    isOptionalString(a.description) && isObject(a.parameters) &&
    (a.kind === undefined || isKey(actionKinds, a.kind))) &&
  hasUniqueKeys(v.actions, "name");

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
  isOptionalString(v.changeId) && isOptionalString(v.confirmationId) &&
  (v.changes === undefined || isListOf(v.changes, c => isObject(c) && isString(c.field)));

export const isAiReplyStatusMessage = (v: unknown): v is IAiReplyStatusMessage =>
  isObject(v) && isString(v.turnId) && typeof v.shown === "boolean";
