# Implementation Plan: AI, Guidance and Action Messages in the Interactive API

**Jira**: https://concord-consortium.atlassian.net/browse/LARA-235
**Requirements Spec**: [requirements.md](requirements.md)
**Status**: **In Development**

## Implementation Plan

All paths are under `lara-typescript/src/` unless they start with `specs/`. Tests run with `npx jest <path>` from `lara-typescript/`; lint with `npm run lint:build`. The TypeScript target is ES5 with TypeScript 4.4: `Map`, `Set`, `async`, object rest and spread compile, but iterate a `Map` or `Set` with `forEach` (no `for...of` or spread of iterables without `downlevelIteration`) and do not use `Promise.prototype.finally` (LARA-223 hit it). tslint's recommended rules apply (120-character lines; the testbed's `jsx-no-lambda` wants named handlers).

### Add the guidance and AI message types

**Summary**: The contract from requirements' Message Shapes, as types only, so every later step compiles against one definition (R1 to R7, R14). No behavior changes, so no tests; the next steps' tests exercise every type.

**Files affected**:
- `interactive-api-shared/types.ts`: message names in the two runtime unions, `IHostFeatures` and `ISupportedFeatures` fields, payload interfaces

**Estimated diff size**: ~170 lines

Union additions, one name per line as the file's comment asks:

```ts
// IRuntimeClientMessage, after "unlockQuestions"
                                       "unlockQuestions" |
                                       "guidanceTargets" |
                                       "guidanceStepStatus" |
                                       "aiActions" |
                                       "aiContext" |
                                       "startAiTurn" |
                                       "aiReplyStatus" |
                                       "aiActionResult"
// IRuntimeServerMessage, after "focusEnter"
                                       "focusEnter" |
                                       "showGuidanceStep" |
                                       "endGuidanceStep" |
                                       "getAiContext" |
                                       "aiTurnStarted" |
                                       "aiReply" |
                                       "aiAction" |
                                       "cancelAiAction"
```

Capability fields:

```ts
export interface IHostFeatures extends Record<string, IHostFeatureSupport | string | undefined> {
  // ...existing fields...
  // Set by hosts that handle the AI messages (startAiTurn, aiContext, aiActions and the rest). It says the host
  // speaks them, not that a conversation is available: startAiTurn answers that per turn.
  aiConversation?: IHostFeatureSupport;
  // Set by hosts that handle the guidance messages (guidanceTargets, showGuidanceStep and the rest).
  guidance?: IHostFeatureSupport;
}

export interface ISupportedFeatures {
  // ...existing fields...
  // When true, the interactive draws guidance steps that point inside it and reports their status.
  guidance?: boolean;
  // When true, the interactive answers getAiContext and, for the actions it declared, aiAction.
  aiConversation?: boolean;
}
```

Payloads, appended after the job types under a `// Guidance API` and an `// AI API` heading, exactly as in requirements' Message Shapes (`IGuidanceTarget`, `IGuidanceTargetsMessage`, `IGuidanceTourPosition`, `IShowGuidanceStepMessage`, `GuidanceStepStatus`, `IGuidanceStepStatusMessage`, `IEndGuidanceStepMessage`; `JsonObject`, `IAiActionDeclaration`, `IAiActionsMessage`, `AiRunStateName`, `IAiRunState`, `IAiContextMessage`, `IGetAiContextMessage`, `AiReplySurface`, `IStartAiTurnRequest`, `AiTurnError`, `IAiTurnStartedResponse`, `AiReplyError`, `IAiReplyMessage`, `IAiReplyStatusMessage`, `IAiActionRequest`, `IAiActionChange`, `AiActionStatus`, `IAiActionResultMessage`, `ICancelAiActionMessage`). Field comments carry the meanings from Message Shapes (the R14 text rule on `title` and `text`, the three `AiTurnError` meanings, the `cannotShow` reasons), rewrapped to 120 characters: Message Shapes' `reason` comment copied verbatim is 128. `IStartAiTurnRequest` and `IAiTurnStartedResponse` extend the file's private `IBaseRequestResponse` rather than redeclaring `requestId`. A short block comment above the guidance heading states the `hostRequestId` rule (R5) and why: the client drops a host message with a top-level `requestId`.

---

### Add the guidance client helpers

**Summary**: The interactive side of guidance (R10 to R13): declare targets, receive and end steps, report status. Thin wrappers over `post` and `addListener`, as `unlockQuestions` and `addCustomMessageListener` are.

**Files affected**:
- `interactive-api-client/api.ts`: five exports and their imports
- `interactive-api-client/api.spec.ts`: tests

**Estimated diff size**: ~110 lines

```ts
// Guidance API

/**
 * Declares the interactive's guidance targets: the full list each time, replacing the last one. Send it after
 * initInteractive arrives and again whenever a target's visibility changes.
 */
export const setGuidanceTargets = (targets: IGuidanceTarget[]) => {
  const message: IGuidanceTargetsMessage = { targets };
  getClient().post("guidanceTargets", message);
};

export const addGuidanceStepListener = (listener: (step: IShowGuidanceStepMessage) => void) =>
  getClient().addListener("showGuidanceStep", listener);

export const removeGuidanceStepListener = (listener: (step: IShowGuidanceStepMessage) => void) =>
  getClient().removeListener("showGuidanceStep", undefined, listener);

export const addEndGuidanceStepListener = (listener: (message: IEndGuidanceStepMessage) => void) =>
  getClient().addListener("endGuidanceStep", listener);

export const removeEndGuidanceStepListener = (listener: (message: IEndGuidanceStepMessage) => void) =>
  getClient().removeListener("endGuidanceStep", undefined, listener);

/**
 * Reports a step's status: "shown" once it is drawn, then "completed" or "dismissed"; or "cannotShow" with a
 * reason instead of drawing it. "waiting" first, before "shown", says the step is accepted but will be drawn later.
 */
export const reportGuidanceStepStatus = (status: IGuidanceStepStatusMessage) => {
  getClient().post("guidanceStepStatus", status);
};
```

Tests (each names what it catches):
- `setGuidanceTargets` posts `{targets}` with the list unchanged, including `visible: false` (catches posting a bare array or dropping hidden targets).
- A step listener receives a faked `showGuidanceStep` payload whole. With two step listeners added, `removeGuidanceStepListener` of one leaves the other receiving the next fake and the removed one receiving nothing (catches removing by `requestId` instead of callback, which drops every generic listener for the message; a single-listener test passes under that mutation).
- Two step listeners both receive the same step (catches replacing the phone listener per add).
- The end-step listener receives `{stepId}`; the step listener does not (catches wiring both to one message).
- `reportGuidanceStepStatus` posts each of the five statuses with `reason` passed through for `cannotShow`.

---

### Add the AI client helpers

**Summary**: The interactive side of the AI API (R9, R15 to R19, R34, R35): declare actions, push and answer context with an optional run state, start a turn (optionally naming its target) with its fast fallbacks, receive replies (text, no reply, or an error) only for its own turns and report whether each was shown, answer action requests.

**Files affected**:
- `interactive-api-client/ai-replies.ts` (new): the reply router the `Client` owns; `api.ts` re-exports its `AiReplyListener`, the type the reply listener helpers take
- `interactive-api-client/client.ts`: two fields, `public aiReplies = new AiReplyRouter()` and `public aiActionCancels = new Map<string, () => void>()` (the pending actions' cancel functions, by `hostRequestId`), so both reset with the `Client`
- `interactive-api-client/api.ts`: the helpers
- `interactive-api-client/ai-replies.spec.ts` (new), `interactive-api-client/api.spec.ts`: tests, and the `in-frame` mock made settable per test

**Estimated diff size**: ~360 lines (about 140 code, 220 tests)

The router lives on the `Client` so it resets with it (tests and `getClient()` make a new `Client` when the phone resets), rather than in module state:

```ts
// interactive-api-client/ai-replies.ts
import { IAiReplyMessage } from "../interactive-api-shared/types";

export type AiReplyListener = (reply: IAiReplyMessage) => void;

/**
 * Delivers aiReply messages only for turns this client started with replyTo "interactive" and was given a turnId
 * for, once each. Replies for other turns (one the client timed out on, or one from before a reload) are dropped.
 */
export class AiReplyRouter {
  private turnIds = new Set<string>();
  private listeners: AiReplyListener[] = [];

  public expect(turnId: string) {
    this.turnIds.add(turnId);
  }

  public get hasListeners() {
    return this.listeners.length > 0;
  }

  public add(listener: AiReplyListener) {
    this.listeners.push(listener);
  }

  public remove(listener: AiReplyListener) {
    this.listeners = this.listeners.filter(l => l !== listener);
  }

  public deliver = (reply: IAiReplyMessage) => {
    if (!reply || !this.turnIds.has(reply.turnId)) {
      return;
    }
    this.turnIds.delete(reply.turnId);
    this.listeners.forEach(listener => listener(reply));
  }
}
```

Helpers in `api.ts`:

```ts
// AI API

export const setAiActions = (actions: IAiActionDeclaration[]) => {
  const message: IAiActionsMessage = { actions };
  getClient().post("aiActions", message);
};

/**
 * Pushes the interactive's context, replacing what the host last received. An interactive with simulation runs
 * passes its run state on each run change; the host keeps the last one it was given, so later pushes may leave it out.
 */
export const setAiContext = (context: JsonObject, run?: IAiRunState) => {
  const message: IAiContextMessage = run ? { context, run } : { context };
  getClient().post("aiContext", message);
};

export type AiContextHandler = () => JsonObject | Promise<JsonObject>;

/**
 * Answers the host's getAiContext requests with the handler's snapshot. Pass nothing to stop answering. A handler
 * that throws sends no answer, and the host's request times out.
 */
export const setAiContextHandler = (handler?: AiContextHandler) => {
  const client = getClient();
  client.removeListener("getAiContext");
  if (handler) {
    client.addListener("getAiContext", async (request: IGetAiContextMessage) => {
      let context: JsonObject;
      try {
        context = await handler();
      } catch {
        return;
      }
      const response: IAiContextMessage = { context, hostRequestId: request.hostRequestId };
      client.post("aiContext", response);
    });
  }
};

export type StartAiTurnOptions = Omit<IStartAiTurnRequest, "requestId">;
export type AiTurnStartedResult = Omit<IAiTurnStartedResponse, "requestId">;
export const defaultAiTurnTimeout = 10000; // ms; covers the host writing the turn, not the reply

/**
 * Starts a turn in the student's conversation. Always resolves, never rejects: with a turnId when the host
 * accepted the turn, otherwise with an error. "unavailable" comes back at once outside an iframe, outside runtime
 * mode, or when the host does not advertise hostFeatures.aiConversation, and after timeoutMs with no answer.
 */
export const startAiTurn = (options: StartAiTurnOptions, timeoutMs = defaultAiTurnTimeout) => {
  const unavailable: AiTurnStartedResult = { error: "unavailable" };
  if (!inIframe()) {
    return Promise.resolve(unavailable);
  }
  const client = getClient();
  return new Promise<AiTurnStartedResult>(resolve => {
    let settled = false;
    let requestId: number | undefined;
    const settle = (result: AiTurnStartedResult) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(result);
      }
    };
    const timer = setTimeout(() => {
      if (requestId !== undefined) {
        client.removeListener("aiTurnStarted", requestId);
      }
      settle(unavailable);
    }, timeoutMs);
    getInitInteractiveMessage().then(initMessage => {
      if (settled) {
        return;
      }
      if (initMessage?.mode !== "runtime" || !initMessage.hostFeatures?.aiConversation) {
        settle(unavailable);
        return;
      }
      requestId = client.getNextRequestId();
      client.addListener("aiTurnStarted", (response: AiTurnStartedResult) => {
        if (response.turnId && options.replyTo === "interactive") {
          client.aiReplies.expect(response.turnId);
        }
        settle(response);
      }, requestId);
      const request: IStartAiTurnRequest = { ...options, requestId };
      client.post("startAiTurn", request);
    });
  });
};

export const addAiReplyListener = (listener: AiReplyListener) => {
  const client = getClient();
  if (!client.aiReplies.hasListeners) {
    client.addListener("aiReply", client.aiReplies.deliver);
  }
  client.aiReplies.add(listener);
};

export const removeAiReplyListener = (listener: AiReplyListener) => {
  const client = getClient();
  client.aiReplies.remove(listener);
  if (!client.aiReplies.hasListeners) {
    client.removeListener("aiReply", undefined, client.aiReplies.deliver);
  }
};

/** After an aiReply that carried text, tells the host whether the student was shown it. */
export const reportAiReplyStatus = (turnId: string, shown: boolean) => {
  const message: IAiReplyStatusMessage = { turnId, shown };
  getClient().post("aiReplyStatus", message);
};

export type AiActionResult = Omit<IAiActionResultMessage, "hostRequestId">;

/** Tells an action handler the host withdrew the request: close any confirmation and do not apply the change. */
export interface IAiActionCancellation {
  readonly canceled: boolean;
  onCancel: (listener: () => void) => void;
}

export type AiActionHandler = (
  request: Omit<IAiActionRequest, "hostRequestId">, cancellation: IAiActionCancellation
) => AiActionResult | Promise<AiActionResult>;

const createCancellation = () => {
  let canceled = false;
  const listeners: Array<() => void> = [];
  const cancellation: IAiActionCancellation = {
    get canceled() {
      return canceled;
    },
    onCancel: (listener: () => void) => {
      if (canceled) {
        listener();
      } else {
        listeners.push(listener);
      }
    }
  };
  const cancel = () => {
    if (!canceled) {
      canceled = true;
      listeners.forEach(listener => listener());
    }
  };
  return { cancellation, cancel };
};

/**
 * Answers the host's aiAction requests. The handler confirms with the student, applies the change, logs it and
 * returns what changed; a handler that throws answers "failed" with the error's message. A request the host
 * withdraws with cancelAiAction trips the handler's cancellation, and its result is never sent. Pass nothing to stop.
 */
export const setAiActionHandler = (handler?: AiActionHandler) => {
  const client = getClient();
  client.removeListener("aiAction");
  client.removeListener("cancelAiAction");
  if (!handler) {
    return;
  }
  client.addListener("cancelAiAction", ({ hostRequestId }: ICancelAiActionMessage) => {
    const cancel = client.aiActionCancels.get(hostRequestId);
    client.aiActionCancels.delete(hostRequestId);
    cancel?.();
  });
  client.addListener("aiAction", async ({ hostRequestId, ...request }: IAiActionRequest) => {
    const { cancellation, cancel } = createCancellation();
    client.aiActionCancels.set(hostRequestId, cancel);
    let result: AiActionResult;
    try {
      result = await handler(request, cancellation);
    } catch (e) {
      result = { status: "failed", reason: e instanceof Error ? e.message : String(e) };
    }
    client.aiActionCancels.delete(hostRequestId);
    if (cancellation.canceled) {
      return;
    }
    const response: IAiActionResultMessage = { ...result, hostRequestId };
    client.post("aiActionResult", response);
  });
};
```

`api.ts` gains an import of `inIframe` from `./in-frame` (today only `client.ts:9` imports it). `api.spec.ts` mocks that module as a constant `true` (`:19-21`), which cannot express "outside an iframe", so this step changes the mock to a settable function, adapted from `client.spec.ts:9`: `const inIframe = jest.fn(() => true); jest.mock("./in-frame", () => ({ inIframe: () => inIframe() }));`, with `inIframe.mockReturnValueOnce(false)` in the one test that needs it. The existing tests are unaffected (the default stays `true`).

Beyond the code above, in the code as built: `startAiTurn` waits for `initInteractive` with a `managedState` listener it removes on timeout, so a turn timed out before init leaves nothing behind; the `aiReply` phone listener stays registered while anyone listens or a reply is still owed (`syncAiReplyReceiver`), so every owed reply is consumed, and one that arrives after its listener was swapped reaches the new listener; and `setAiActionHandler` keeps the `cancelAiAction` listener while requests are still being handled, so a request stays cancelable after its handler is replaced or removed.

Tests (fake timers where a timeout matters):
- `startAiTurn` outside an iframe resolves `{error: "unavailable"}` with no message posted (catches dropping the iframe check, which would wait on an init message that never comes).
- With a runtime init message whose `hostFeatures` lacks `aiConversation`, one with no `hostFeatures` at all (as `api.spec.ts`'s own fake init messages are), and one in `authoring` mode: resolves `unavailable` at once, posts nothing (the second catches reading `hostFeatures.aiConversation` without `?.`, which throws inside the `then` and leaves the turn waiting out its timeout).
- With the feature: posts `startAiTurn` with a numeric `requestId`, `text`, `targetId`, `replyTo` and `context`; a faked `aiTurnStarted` with that `requestId` and `turnId: "t1"` resolves `{turnId: "t1"}` without `requestId`.
- A faked `aiTurnStarted` with another `requestId` does not resolve it (catches a generic listener).
- No answer: resolves `unavailable` after the timeout and a late `aiTurnStarted` neither throws nor changes the result; the listener count for `aiTurnStarted` is back to zero (catches leaving the one-shot listener behind).
- `aiReply` routing: after a `replyTo: "interactive"` turn accepted as `t1`, a faked `aiReply` for `t1` reaches two listeners once each; a second `aiReply` for `t1`, one for `t2`, and one for a turn accepted with `replyTo: "chat"` reach none (catches delivering without the turn check, or never forgetting a turn). An `aiReply` with `noReply: true` reaches the listeners like one with text.
- `removeAiReplyListener` of the last listener removes the phone listener; adding again re-registers it.
- `setAiContextHandler`: a faked `getAiContext {hostRequestId: "h1"}` posts `aiContext {context, hostRequestId: "h1"}` for both a sync and an async handler; after `setAiContextHandler()` nothing is posted; a handler that throws, and one that rejects, post nothing and the test passes (catches dropping the `try`, whose unhandled rejection jest reports as a failure).
- `setAiActionHandler`: the handler receives the request without `hostRequestId`; its result is posted with the id; a throwing handler posts `{status: "failed", reason: <message>}`; replacing the handler leaves one listener (catches stacking handlers so one request gets two answers).
- Cancel: a `cancelAiAction` for a pending request trips its cancellation (`canceled` true, `onCancel` listeners called once, a listener added afterwards called at once) and the handler's later result is not posted; a `cancelAiAction` for an unknown id does nothing; a request that finished before the cancel posted its result and is unaffected (catches posting after a cancel, which would apply a withdrawn change in the host's eyes).
- `setAiActions` and `setAiContext` post `{actions}` and `{context}` with no `hostRequestId`; `setAiContext(context, run)` posts `{context, run}`, and without `run` the payload has no `run` key.
- `reportAiReplyStatus("t1", false)` posts `aiReplyStatus {turnId: "t1", shown: false}`.
- `ai-replies.spec.ts`: `deliver` ignores a reply with no `expect`, delivers once, and ignores `undefined`.

---

### Add the host's pending-request helper and payload checks

**Summary**: The two pieces both host managers share (R23 to R25): a pending map with per-request timeouts and per-interactive settling, and shape checks for every interactive-to-host payload. One copy each, used by both managers. The `PendingRequests` code below was compiled under this repo's ES5 settings, linted and run against fake timers as throwaway code before this plan was written.

**Files affected**:
- `interactive-api-host/interactive-phone.ts` (new): the phone slice the managers need, exported from `index.ts` since `addInteractive` takes it
- `interactive-api-host/focus-manager.ts`: `IFocusPhone` becomes an alias of `IInteractivePhone`, so the slice is defined once
- `interactive-api-host/pending-requests.ts` (new), `interactive-api-host/payload-checks.ts` (new)
- `interactive-api-host/pending-requests.spec.ts`, `interactive-api-host/payload-checks.spec.ts` (new)

**Estimated diff size**: ~320 lines (about 140 code, 180 tests)

```ts
// interactive-api-host/interactive-phone.ts
/** The slice of an iframe-phone ParentEndpoint the host managers use. */
export interface IInteractivePhone {
  post: (message: string, content?: any) => void;
  addListener: (message: string, callback: (content?: any) => void) => void;
  removeListener: (message: string) => void;
}
```

```ts
// focus-manager.ts: replaces the IFocusPhone interface body
export type IFocusPhone = IInteractivePhone;
```

```ts
// interactive-api-host/pending-requests.ts
interface IPendingEntry<T> {
  interactiveId: string;
  resolve: (outcome: T) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Host-to-interactive requests waiting for an answer. Each settles once: by its answer, by its timeout, or for
 * every request to an interactive at once when that interactive is removed or reloads. Settling an id that is no
 * longer pending does nothing, so a late answer is ignored, and an answer settles only a request made to the
 * interactive that sent it.
 */
export class PendingRequests<T> {
  private entries = new Map<string, IPendingEntry<T>>();
  private prefix = Math.random().toString(36).slice(2, 8);
  private counter = 0;

  public nextId(): string {
    this.counter += 1;
    return `${this.prefix}-${this.counter}`;
  }

  public add(id: string, interactiveId: string, timeoutMs: number, onTimeout: () => T): Promise<T> {
    return new Promise<T>(resolve => {
      const timer = setTimeout(() => this.settle(id, onTimeout()), timeoutMs);
      this.entries.set(id, { interactiveId, resolve, timer });
    });
  }

  public settle(id: string, outcome: T, fromInteractiveId?: string): boolean {
    const entry = this.entries.get(id);
    if (!entry || (fromInteractiveId !== undefined && entry.interactiveId !== fromInteractiveId)) {
      return false;
    }
    clearTimeout(entry.timer);
    this.entries.delete(id);
    entry.resolve(outcome);
    return true;
  }

  /** Keeps id pending with no time limit; true when it was pending. */
  public stopTimer(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) {
      return false;
    }
    clearTimeout(entry.timer);
    return true;
  }

  public settleAll(interactiveId: string, outcome: T): void {
    const ids: string[] = [];
    this.entries.forEach((entry, id) => {
      if (entry.interactiveId === interactiveId) {
        ids.push(id);
      }
    });
    ids.forEach(id => this.settle(id, outcome));
  }
}
```

```ts
// interactive-api-host/payload-checks.ts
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

// idle has no runId; every other state needs a non-empty one, and only ended may give an endReason (R35).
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
```

Beyond the code above: the list checks walk each list by index (`isListOf`), so a hole fails and a payload's own properties cannot replace array methods, and `guidanceTargets` and `aiActions` reject duplicate target ids and action names.

Tests:
- `PendingRequests`: `stopTimer` leaves a request pending past its timeout (fake timers) and a later `settle` resolves it; `stopTimer` on an unknown id returns false. Ids differ; settling by id, by timeout (fake timers) and per interactive each resolve with their outcome; `settleAll` leaves another interactive's request pending; a second `settle` returns false and does not re-resolve; a timeout after `settle` does nothing (catches not clearing the timer); `settle` with another interactive's id as `fromInteractiveId` returns false and leaves the request pending, and with the right one settles it (catches dropping the owner check).
- Payload checks: table-driven, one valid payload per check plus one invalid variant per field (missing, wrong type, out-of-list status, `targets` as an object, `context` as an array, `requestId` as a string, `targetId` missing, empty or a number, `run` with an unknown `state`, `shown` as a string). Each invalid row asserts `false` and the valid row `true`, so a check that always returns `true` or `false` fails. `run` gets its own rows: valid `{state: "idle"}`, `running` and `paused` with a `runId`, and `ended` with a `runId` and each `endReason`; invalid `idle` with a `runId`, `idle` with an `endReason`, `running`, `paused` and `ended` without a `runId` or with `runId: ""`, `running` with an `endReason`, and `ended` with an unknown `endReason` (catches a check that requires `runId` on `idle`, accepts an empty id, or allows `endReason` off `ended`).

---

### Add the guidance host manager

**Summary**: `GuidanceManager` (R10 to R13, R21 to R25, R31): per-interactive targets with change notification, one active step per interactive, step outcomes as promises (`result` for shown or not, `finished` for how the step ended), later statuses as a callback, reset on reload.

**Files affected**:
- `interactive-api-host/guidance-manager.ts` (new), `interactive-api-host/index.ts` (export)
- `interactive-api-host/guidance-manager.spec.ts` (new)

**Estimated diff size**: ~420 lines (about 175 code, 245 tests)

```ts
// interactive-api-host/guidance-manager.ts
import {
  IEndGuidanceStepMessage, IGuidanceStepStatusMessage, IGuidanceTarget, IShowGuidanceStepMessage
} from "../interactive-api-shared/types";
import { IInteractivePhone } from "./interactive-phone";
import { PendingRequests } from "./pending-requests";
import { isGuidanceStepStatusMessage, isGuidanceTargetsMessage } from "./payload-checks";

export type GuidanceStepInput = Omit<IShowGuidanceStepMessage, "stepId">;
type GuidanceHostSideStatus = "timeout" | "gone" | "unsupported" | "ended";
export type GuidanceShowResult =
  { status: "shown" } |
  { status: "cannotShow"; reason?: string } |
  { status: GuidanceHostSideStatus };
export type GuidanceStepEnd =
  { status: "completed" } |
  { status: "dismissed" | "cannotShow"; reason?: string } |
  { status: GuidanceHostSideStatus };
export interface IShownGuidanceStep {
  stepId: string;
  // Settles as shown or cannotShow at the interactive's first status other than waiting (completed or dismissed
  // count as shown), or on a host-side outcome.
  result: Promise<GuidanceShowResult>;
  // Settles once the step is over: completed, dismissed or cannotShow, or a host-side outcome. No timeout applies
  // after shown or waiting, since the student may take as long as they like.
  finished: Promise<GuidanceStepEnd>;
}
export interface IGuidanceManagerOptions {
  stepTimeoutMs?: number;
  onTargetsChange?: (interactiveId: string, targets: IGuidanceTarget[]) => void;
  // Every valid status for the active step, including waiting, and completed and dismissed after shown.
  onStepStatus?: (interactiveId: string, status: IGuidanceStepStatusMessage) => void;
}
export const defaultGuidanceStepTimeout = 5000; // ms

interface IGuidanceInteractive {
  phone: IInteractivePhone;
  supported: boolean;
  targets: IGuidanceTarget[];
  activeStepId?: string;
  activeStepShown?: boolean;
  activeStepWaiting?: boolean;
}

interface IStepFinisher {
  interactiveId: string;
  resolve: (end: GuidanceStepEnd) => void;
}

/**
 * Host side of the guidance messages. Shows and ends single steps; GuidanceTourRunner sequences them into tours.
 * Listens only to guidanceTargets and guidanceStepStatus: the host forwards supportedFeatures.guidance with
 * setSupported() from its own supportedFeatures listener, since iframe-phone keeps one listener per message.
 */
export class GuidanceManager {
  private interactives = new Map<string, IGuidanceInteractive>();
  private pending = new PendingRequests<GuidanceShowResult>();
  private finishers = new Map<string, IStepFinisher>();

  constructor(private options: IGuidanceManagerOptions = {}) {}

  /** Call on every "hello", as for JobManager: a second call for an id resets it, since the interactive reloaded. */
  public addInteractive(interactiveId: string, phone: IInteractivePhone) {
    const previous = this.interactives.get(interactiveId);
    this.settleAll(interactiveId);
    this.interactives.set(interactiveId, { phone, supported: false, targets: [] });
    if (previous && previous.targets.length > 0) {
      this.options.onTargetsChange?.(interactiveId, []);
    }
    phone.addListener("guidanceTargets", (content?: unknown) => this.handleTargets(interactiveId, content));
    phone.addListener("guidanceStepStatus", (content?: unknown) => this.handleStatus(interactiveId, content));
  }

  public removeInteractive(interactiveId: string) {
    const entry = this.interactives.get(interactiveId);
    if (!entry) {
      return;
    }
    this.settleAll(interactiveId);
    entry.phone.removeListener("guidanceTargets");
    entry.phone.removeListener("guidanceStepStatus");
    this.interactives.delete(interactiveId);
    if (entry.targets.length > 0) {
      this.options.onTargetsChange?.(interactiveId, []);
    }
  }

  public setSupported(interactiveId: string, guidance: boolean) {
    const entry = this.interactives.get(interactiveId);
    if (entry) {
      entry.supported = guidance;
    }
  }

  public getTargets(interactiveId: string): IGuidanceTarget[] {
    return this.interactives.get(interactiveId)?.targets ?? [];
  }

  public showStep(interactiveId: string, step: GuidanceStepInput): IShownGuidanceStep {
    const stepId = this.pending.nextId();
    const entry = this.interactives.get(interactiveId);
    const settledAs = (outcome: GuidanceShowResult & GuidanceStepEnd) =>
      ({ stepId, result: Promise.resolve(outcome), finished: Promise.resolve(outcome) });
    if (!entry) {
      return settledAs({ status: "gone" });
    }
    if (!entry.supported) {
      return settledAs({ status: "unsupported" });
    }
    if (!entry.targets.some(t => t.id === step.targetId)) {
      return settledAs({ status: "cannotShow", reason: "unknownTarget" });
    }
    if (entry.activeStepId) {
      this.endStep(interactiveId, entry.activeStepId);
    }
    entry.activeStepId = stepId;
    entry.activeStepShown = false;
    entry.activeStepWaiting = false;
    const finished = new Promise<GuidanceStepEnd>(resolve => this.finishers.set(stepId, { interactiveId, resolve }));
    const timeoutMs = this.options.stepTimeoutMs ?? defaultGuidanceStepTimeout;
    const result = this.pending.add(stepId, interactiveId, timeoutMs, () => {
      this.finish(stepId, { status: "timeout" });
      this.takeDown(interactiveId, stepId);
      return { status: "timeout" };
    });
    const message: IShowGuidanceStepMessage = { ...step, stepId };
    entry.phone.post("showGuidanceStep", message);
    return { stepId, result, finished };
  }

  /** Ends the interactive's active step if it is stepId. A step that is not over yet settles as "ended". */
  public endStep(interactiveId: string, stepId: string) {
    if (this.takeDown(interactiveId, stepId)) {
      this.pending.settle(stepId, { status: "ended" });
      this.finish(stepId, { status: "ended" });
    }
  }

  /** Removes stepId from the interactive if it is the active step, without settling it; true when it was. */
  private takeDown(interactiveId: string, stepId: string): boolean {
    const entry = this.interactives.get(interactiveId);
    if (!entry || entry.activeStepId !== stepId) {
      return false;
    }
    entry.activeStepId = undefined;
    entry.activeStepShown = false;
    entry.activeStepWaiting = false;
    const message: IEndGuidanceStepMessage = { stepId };
    entry.phone.post("endGuidanceStep", message);
    return true;
  }

  private finish(stepId: string, end: GuidanceStepEnd) {
    const finisher = this.finishers.get(stepId);
    if (finisher) {
      this.finishers.delete(stepId);
      finisher.resolve(end);
    }
  }

  private settleAll(interactiveId: string) {
    this.pending.settleAll(interactiveId, { status: "gone" });
    const ids: string[] = [];
    this.finishers.forEach((finisher, id) => {
      if (finisher.interactiveId === interactiveId) {
        ids.push(id);
      }
    });
    ids.forEach(id => this.finish(id, { status: "gone" }));
  }

  private handleTargets(interactiveId: string, content: unknown) {
    const entry = this.interactives.get(interactiveId);
    if (!entry || !isGuidanceTargetsMessage(content)) {
      return;
    }
    entry.targets = content.targets;
    this.options.onTargetsChange?.(interactiveId, content.targets);
  }

  private handleStatus(interactiveId: string, content: unknown) {
    const entry = this.interactives.get(interactiveId);
    if (!entry || !isGuidanceStepStatusMessage(content) || content.stepId !== entry.activeStepId) {
      return;
    }
    // R12's order: waiting at most once and only before shown, shown at most once, and cannotShow only instead of
    // shown. A step taken down after shown reads as dismissed, so result and finished always agree.
    if (content.status === "shown" && entry.activeStepShown) {
      return;
    }
    if (content.status === "waiting") {
      if (!entry.activeStepShown && !entry.activeStepWaiting) {
        entry.activeStepWaiting = true;
        this.pending.stopTimer(content.stepId);
        this.options.onStepStatus?.(interactiveId, content);
      }
      return;
    }
    const status = content.status === "cannotShow" && entry.activeStepShown ? "dismissed" : content.status;
    const { stepId, reason } = content;
    if (status === "cannotShow") {
      this.pending.settle(stepId, { status, reason });
    } else {
      this.pending.settle(stepId, { status: "shown" });
    }
    if (status === "shown") {
      entry.activeStepShown = true;
    } else {
      entry.activeStepId = undefined;
      entry.activeStepShown = false;
      entry.activeStepWaiting = false;
      this.finish(stepId, status === "completed" ? { status } : { status, reason });
    }
    this.options.onStepStatus?.(interactiveId, { ...content, status });
  }
}
```

A `completed` or `dismissed` that arrives without a `shown` first settles the promise as `shown` and then reports the status (R12): a step completed without `shown` was seen, and one dismissed without it was closed before it was drawn, which ends it the same way.

Beyond the code above: `addInteractive` with another phone for an id already registered removes the listeners from the old phone.

Tests, with a mock phone (`post`, `addListener` that records handlers by name, `removeListener`) as in `focus-manager.spec.ts:3-11`, and fake timers:
- `addInteractive` registers exactly `guidanceTargets` and `guidanceStepStatus` (catches a listener on `supportedFeatures` or any existing message).
- Targets: a valid list is stored and reported through `onTargetsChange`; an invalid one is dropped with no callback; a second `addInteractive` empties the stored list and reports `[]`.
- `showStep` settles `gone` for an unknown interactive, `unsupported` before `setSupported(id, true)`, and `cannotShow`/`unknownTarget` for an undeclared target, each without posting.
- Shown path: posts `showGuidanceStep` with the input plus `stepId`; a `shown` status resolves `{status: "shown"}`; a later `completed` calls `onStepStatus` and clears the active step, so the next `showStep` posts no `endGuidanceStep`.
- `cannotShow` with a reason resolves with that reason.
- `dismissed` with reason `replaced` after `shown` reaches `onStepStatus` with the reason intact and clears the active step.
- Replacing: a second `showStep` posts `endGuidanceStep` for the first and settles it `ended` if it was still pending.
- Timeout: no status within `stepTimeoutMs` resolves `timeout` and posts `endGuidanceStep`; a late `shown` for it is ignored (no callback).
- A status for a step that is not active is ignored; a reload (`addInteractive` again) settles a pending step `gone`.
- `removeInteractive` settles `gone`, removes both listeners, makes `getTargets` return `[]` and reports `[]` through `onTargetsChange` when targets had been declared (catches a host registry left holding a removed interactive's targets).
- `finished` (R31): `completed`, `dismissed` with its reason and `cannotShow` each settle it; a timeout before `shown` settles it `timeout` and an `endStep` after `shown` settles it `ended` while `result` stays `shown`; a reload or `removeInteractive` settles it `gone`; after `shown`, advancing fake timers by ten minutes leaves it pending (catches a timeout applied to the whole step).
- Waiting (R12, R23): `waiting` before the timeout reaches `onStepStatus`, and advancing fake timers past `stepTimeoutMs` settles nothing and posts no `endGuidanceStep`; a later `shown` then settles `result` as `shown`, and `completed` settles `finished` (catches a timer left running). `waiting` then `cannotShow` settles both promises `cannotShow`; `waiting` then `endStep` settles both `ended`. A `waiting` after the timeout posts nothing and reaches no callback (the step is no longer active), a `waiting` after `shown` with no earlier `waiting` reaches no callback (catches a guard that checks only for a second `waiting`), and a second `waiting` is dropped.
- Status order (R24): a repeated `shown` reaches `onStepStatus` once; `cannotShow` after `shown` settles `finished` as `dismissed` with its reason and reaches `onStepStatus` as `dismissed`, while `cannotShow` before `shown` stays `cannotShow` in both promises; `dismissed` with reason `replaced` and no `shown` resolves `result` as `shown`, settles `finished` as `dismissed` with the reason and reaches `onStepStatus` once; a step replaced after `shown` leaves the next step unshown.

---

### Add the guidance tour runner

**Summary**: `GuidanceTourRunner` (R32, R33): one tour at a time across the host's UI and its interactives, built on `GuidanceManager.showStep`'s `finished` promise, with the host's own steps, and steps for interactives without guidance, drawn by a host-supplied drawer. The code below, with the revised `GuidanceManager` above, was compiled, linted with `tslint-build.json` and run against the tests listed here as throwaway code before it was written in; deleting the cancel's `endStep` call or the manager's `ended` finish each failed at least one test.

**Files affected**:
- `interactive-api-host/guidance-tour-runner.ts` (new), `interactive-api-host/index.ts` (export)
- `interactive-api-host/guidance-tour-runner.spec.ts` (new)

**Estimated diff size**: ~380 lines (about 150 code, 230 tests)

```ts
// interactive-api-host/guidance-tour-runner.ts
import { IGuidanceTourPosition, IShowGuidanceStepMessage } from "../interactive-api-shared/types";
import { GuidanceManager, GuidanceStepEnd } from "./guidance-manager";

export interface IGuidanceTourStep extends Omit<IShowGuidanceStepMessage, "stepId" | "tour"> {
  // The interactive (its ref_id) whose target the step points at; absent for a step on the host's own UI.
  interactiveId?: string;
}
export interface IGuidanceTour {
  tourId: string;
  steps: IGuidanceTourStep[];
}
/**
 * A step the host draws itself: on its own UI, or pointing at the frame of an interactive without guidance. end()
 * takes the step down; the runner counts the step as ended at once and does not wait for finished after calling it.
 */
export interface IHostGuidanceStep {
  finished: Promise<GuidanceStepEnd>;
  end: () => void;
}
export type HostGuidanceStepDrawer = (step: IGuidanceTourStep, position: IGuidanceTourPosition) => IHostGuidanceStep;
export type GuidanceTourStepCheck =
  (step: IGuidanceTourStep, position: IGuidanceTourPosition) => boolean | Promise<boolean>;
export type GuidanceTourEnd =
  { status: "completed" } |
  { status: "dismissed"; index: number; reason?: string } |
  { status: "canceled"; index: number } |
  { status: "failed"; index: number; step: GuidanceStepEnd | { status: "notPermitted" } };
export interface IGuidanceTourRunnerOptions {
  // Draws host steps, and steps for an interactive that does not support guidance. Without it such a step fails.
  showHostStep?: HostGuidanceStepDrawer;
  // Awaited before each step is shown, for example to reserve it; false, a throw or a rejection fails the tour there.
  beforeStep?: GuidanceTourStepCheck;
}

interface ITourRun {
  canceled: boolean;
  endStep: () => void;
}

/**
 * Runs one tour at a time across the host's UI and its interactives: shows each step through the GuidanceManager
 * or the host's drawer, advances on completed, and ends on dismissed, on cancel(), or when a step cannot be shown.
 */
export class GuidanceTourRunner {
  private run?: ITourRun;

  constructor(private manager: GuidanceManager, private options: IGuidanceTourRunnerOptions = {}) {}

  /** Starts a tour, canceling any tour still running. Always resolves, with how the tour ended. */
  public start(tour: IGuidanceTour): Promise<GuidanceTourEnd> {
    this.cancel();
    const run: ITourRun = { canceled: false, endStep: () => undefined };
    this.run = run;
    return this.runSteps(tour, run).then(end => {
      if (this.run === run) {
        this.run = undefined;
      }
      return end;
    });
  }

  /** Cancels the running tour, taking its current step down. */
  public cancel() {
    const run = this.run;
    if (!run) {
      return;
    }
    this.run = undefined;
    run.canceled = true;
    run.endStep();
  }

  public get running(): boolean {
    return this.run !== undefined;
  }

  private async runSteps(tour: IGuidanceTour, run: ITourRun): Promise<GuidanceTourEnd> {
    const count = tour.steps.length;
    for (let index = 0; index < count; index++) {
      const step = tour.steps[index];
      const position: IGuidanceTourPosition = { tourId: tour.tourId, index, count };
      const permitted = await this.permitted(step, position, run);
      if (run.canceled) {
        return { status: "canceled", index };
      }
      if (!permitted) {
        return { status: "failed", index, step: { status: "notPermitted" } };
      }
      const end = await this.showOne(step, position, run);
      if (run.canceled) {
        return { status: "canceled", index };
      }
      if (end.status === "completed") {
        continue;
      }
      if (end.status === "dismissed") {
        return { status: "dismissed", index, reason: end.reason };
      }
      return { status: "failed", index, step: end };
    }
    return { status: "completed" };
  }

  // Settles false at once when the tour is canceled, so cancel() never waits on the host's check.
  private permitted(step: IGuidanceTourStep, position: IGuidanceTourPosition, run: ITourRun): Promise<boolean> {
    const beforeStep = this.options.beforeStep;
    if (!beforeStep) {
      return Promise.resolve(true);
    }
    return new Promise<boolean>(resolve => {
      run.endStep = () => resolve(false);
      try {
        Promise.resolve(beforeStep(step, position)).then(ok => resolve(ok !== false), () => resolve(false));
      } catch {
        resolve(false);
      }
    });
  }

  private showOne(step: IGuidanceTourStep, position: IGuidanceTourPosition, run: ITourRun) {
    const { interactiveId, ...input } = step;
    if (interactiveId === undefined) {
      return this.showOnHost(step, position, run);
    }
    const shown = this.manager.showStep(interactiveId, { ...input, tour: position });
    run.endStep = () => this.manager.endStep(interactiveId, shown.stepId);
    return shown.finished.then(end =>
      end.status === "unsupported" && this.options.showHostStep ? this.showOnHost(step, position, run) : end);
  }

  private showOnHost(step: IGuidanceTourStep, position: IGuidanceTourPosition, run: ITourRun) {
    if (run.canceled) {
      return Promise.resolve<GuidanceStepEnd>({ status: "ended" });
    }
    if (!this.options.showHostStep) {
      return Promise.resolve<GuidanceStepEnd>({ status: "unsupported" });
    }
    run.endStep = () => undefined;
    let hostStep: IHostGuidanceStep;
    try {
      hostStep = this.options.showHostStep(step, position);
    } catch {
      // A drawer that cannot draw is the same as having none.
      return Promise.resolve<GuidanceStepEnd>({ status: "unsupported" });
    }
    // The drawer may cancel the tour, or start another, before it returns.
    if (run.canceled) {
      hostStep.end();
      return Promise.resolve<GuidanceStepEnd>({ status: "ended" });
    }
    return new Promise<GuidanceStepEnd>(resolve => {
      run.endStep = () => {
        hostStep.end();
        resolve({ status: "ended" });
      };
      hostStep.finished.then(resolve, () => resolve({ status: "unsupported" }));
    });
  }
}
```

A step in the tour carries no `tour` field: the runner fills it from the step's index and the tour's length, so a tour's positions cannot disagree with its steps. The runner never looks at targets itself; the manager settles an undeclared target as `cannotShow` with `unknownTarget`.

Beyond the code above: `start()` registers the new run before taking the old step down, so a drawer's `end()` that starts another tour cannot leave two tours running, and a drawer's `end()` that throws neither stops the tour from settling nor makes `cancel()` throw.

Tests, with the same mock phone as the manager's and a drawer that records each host step and settles it on demand:
- A three-step tour (interactive `a`, a host step, interactive `b`) runs in order: each posted step carries `tour: {tourId, index, count}` and no `interactiveId`, the host step reaches the drawer with its position, and the tour resolves `completed` with `running` false afterwards.
- `dismissed` with reason `replaced` resolves `{status: "dismissed", index: 0, reason: "replaced"}`.
- A step reported `waiting` and then left past `stepTimeoutMs` neither advances nor fails the tour; its later `shown` and `completed` advance to the next step (R33).
- `cancel()` during a shown interactive step posts `endGuidanceStep` for it and resolves `canceled`; during a host step it calls the drawer's `end` once and resolves `canceled` even with a drawer whose `finished` never settles (catches a tour promise that waits on the drawer).
- `cancel()`, or `start()` of another tour, called from inside the drawer before it returns calls that step's `end` once and resolves the first tour `canceled`, and does not call `end` again on the tour's earlier, finished host step (catches a tour left waiting on a host step nobody takes down).
- Starting a second tour resolves the first as `canceled` and runs the second.
- A step for an interactive without guidance goes to the drawer with its `interactiveId` and posts nothing; with no drawer it, and a host step, fail as `unsupported`.
- An undeclared target fails the tour (`cannotShow`, `unknownTarget`) without showing the steps after it.
- Another caller's `showStep` on the same interactive fails the tour as `ended`.
- A reload of the interactive during its step fails the tour as `gone`.
- A drawer that throws, and one whose `finished` rejects, each fail the step as `unsupported`; `start()` resolves and `running` is false.
- `beforeStep`: called once before each step with the step and its position, and nothing is posted or drawn for a step until its `beforeStep` resolves (catches showing first and checking after); resolving `false` at step 1 resolves `{status: "failed", index: 1, step: {status: "notPermitted"}}` with step 0 shown and steps 1 and 2 never shown; a `beforeStep` that throws, and one that rejects, fail the same way; `cancel()` while a `beforeStep` that never settles is pending resolves `canceled` at once and shows nothing; the three-step tour test above, run without `beforeStep`, is unchanged (absent changes nothing).

---

### Add the AI host manager

**Summary**: `AiManager` (R15 to R19, R21 to R26): per-interactive actions and context with change notifications, context and action requests through the pending map, turns handed to a host handler and answered with `aiTurnStarted`, replies routed by `turnId`, reload handling by a manager-wide generation number.

**Files affected**:
- `interactive-api-host/ai-manager.ts` (new), `interactive-api-host/index.ts` (export)
- `interactive-api-host/ai-manager.spec.ts` (new)

**Estimated diff size**: ~500 lines (about 205 code, 295 tests)

```ts
import {
  AiReplyError, AiTurnError, IAiActionDeclaration, IAiActionRequest, IAiActionResultMessage,
  IAiReplyMessage, IAiTurnStartedResponse, ICancelAiActionMessage, IGetAiContextMessage, IStartAiTurnRequest,
  JsonObject
} from "../interactive-api-shared/types";
import { IInteractivePhone } from "./interactive-phone";
import { PendingRequests } from "./pending-requests";
import {
  isAiActionResultMessage, isAiActionsMessage, isAiContextMessage, isStartAiTurnRequest
} from "./payload-checks";

type HostSideStatus = "timeout" | "gone" | "unsupported";
export type AiContextResult = { status: "ok"; context: JsonObject } | { status: HostSideStatus };
export type AiActionOutcome =
  Omit<IAiActionResultMessage, "hostRequestId"> | { status: HostSideStatus | "canceled" };
export interface IRequestedAiAction {
  hostRequestId: string;           // for cancelAction
  result: Promise<AiActionOutcome>;
}
export type AiTurnRequest = Omit<IStartAiTurnRequest, "requestId">;
export type AiTurnDecision = { turnId: string } | { error: AiTurnError; message?: string };
export type AiTurnHandler = (interactiveId: string, request: AiTurnRequest) => AiTurnDecision | Promise<AiTurnDecision>;
export type AiReplyContent = { text: string } | { error: AiReplyError };

export interface IAiManagerOptions {
  contextTimeoutMs?: number;
  actionTimeoutMs?: number;
  onActionsChange?: (interactiveId: string, actions: IAiActionDeclaration[]) => void;
  onContextChange?: (interactiveId: string, context: JsonObject | undefined) => void;
  // Without a handler every turn is answered "unavailable".
  onTurnRequest?: AiTurnHandler;
}
export const defaultAiContextTimeout = 5000;    // ms
export const defaultAiActionTimeout = 120000;   // ms; the interactive may wait for the student to confirm

interface IAiInteractive {
  phone: IInteractivePhone;
  generation: number;
  supported: boolean;
  actions: IAiActionDeclaration[];
  context?: JsonObject;
}

const aiListenedMessages = ["aiActions", "aiContext", "startAiTurn", "aiActionResult"];

/**
 * Host side of the AI messages. Which backend a turn goes to is the host's business (onTurnRequest). Listens only
 * to its own messages; the host forwards supportedFeatures.aiConversation with setSupported().
 */
export class AiManager {
  private interactives = new Map<string, IAiInteractive>();
  private turns = new Map<string, { interactiveId: string; generation: number }>();
  private contextRequests = new PendingRequests<AiContextResult>();
  private actionRequests = new PendingRequests<AiActionOutcome>();
  // Manager-wide, so an id removed and added again never reuses a generation an old turn still holds.
  private nextGeneration = 1;

  constructor(private options: IAiManagerOptions = {}) {}

  /** Call on every "hello": a second call for an id resets it, since the interactive reloaded. */
  public addInteractive(interactiveId: string, phone: IInteractivePhone) {
    const previous = this.interactives.get(interactiveId);
    this.settleAll(interactiveId);
    const generation = this.nextGeneration++;
    this.interactives.set(interactiveId, { phone, generation, supported: false, actions: [] });
    if (previous?.actions.length) {
      this.options.onActionsChange?.(interactiveId, []);
    }
    if (previous?.context) {
      this.options.onContextChange?.(interactiveId, undefined);
    }
    phone.addListener("aiActions", (content?: unknown) => this.handleActions(interactiveId, content));
    phone.addListener("aiContext", (content?: unknown) => this.handleContext(interactiveId, content));
    phone.addListener("startAiTurn", (content?: unknown) => this.handleTurn(interactiveId, generation, content));
    phone.addListener("aiActionResult", (content?: unknown) => {
      if (isAiActionResultMessage(content)) {
        const { hostRequestId, ...result } = content;
        this.actionRequests.settle(hostRequestId, result, interactiveId);
      }
    });
  }

  public removeInteractive(interactiveId: string) {
    const entry = this.interactives.get(interactiveId);
    if (!entry) {
      return;
    }
    this.settleAll(interactiveId);
    aiListenedMessages.forEach(message => entry.phone.removeListener(message));
    this.interactives.delete(interactiveId);
    if (entry.actions.length > 0) {
      this.options.onActionsChange?.(interactiveId, []);
    }
    if (entry.context) {
      this.options.onContextChange?.(interactiveId, undefined);
    }
  }

  public setSupported(interactiveId: string, aiConversation: boolean) {
    const entry = this.interactives.get(interactiveId);
    if (entry) {
      entry.supported = aiConversation;
    }
  }

  public getActions(interactiveId: string): IAiActionDeclaration[] {
    return this.interactives.get(interactiveId)?.actions ?? [];
  }

  public getContext(interactiveId: string): JsonObject | undefined {
    return this.interactives.get(interactiveId)?.context;
  }

  public requestContext(interactiveId: string): Promise<AiContextResult> {
    const entry = this.interactives.get(interactiveId);
    if (!entry || !entry.supported) {
      return Promise.resolve({ status: entry ? "unsupported" : "gone" });
    }
    const hostRequestId = this.contextRequests.nextId();
    const timeoutMs = this.options.contextTimeoutMs ?? defaultAiContextTimeout;
    const result = this.contextRequests.add(hostRequestId, interactiveId, timeoutMs, () => ({ status: "timeout" }));
    const message: IGetAiContextMessage = { hostRequestId };
    entry.phone.post("getAiContext", message);
    return result;
  }

  public requestAction(
    interactiveId: string, request: Omit<IAiActionRequest, "hostRequestId">
  ): IRequestedAiAction {
    const hostRequestId = this.actionRequests.nextId();
    const settledAs = (outcome: AiActionOutcome) => ({ hostRequestId, result: Promise.resolve(outcome) });
    const entry = this.interactives.get(interactiveId);
    if (!entry || !entry.supported) {
      return settledAs({ status: entry ? "unsupported" : "gone" });
    }
    if (!entry.actions.some(a => a.name === request.name)) {
      return settledAs({ status: "refused", reason: "undeclared" });
    }
    const timeoutMs = this.options.actionTimeoutMs ?? defaultAiActionTimeout;
    const result = this.actionRequests.add(hostRequestId, interactiveId, timeoutMs, () => {
      this.postCancel(entry.phone, hostRequestId);
      return { status: "timeout" };
    });
    const message: IAiActionRequest = { ...request, hostRequestId };
    entry.phone.post("aiAction", message);
    return { hostRequestId, result };
  }

  /** Withdraws a pending action: the interactive closes its confirmation and applies nothing. */
  public cancelAction(interactiveId: string, hostRequestId: string) {
    const entry = this.interactives.get(interactiveId);
    if (entry && this.actionRequests.settle(hostRequestId, { status: "canceled" }, interactiveId)) {
      this.postCancel(entry.phone, hostRequestId);
    }
  }

  /**
   * Sends the reply for a turn accepted with replyTo "interactive". False when the turn is unknown (including
   * until aiTurnStarted is posted, a few microtasks after its handler returns) or its interactive was removed or
   * reloaded since.
   */
  public sendReply(turnId: string, reply: AiReplyContent): boolean {
    const turn = this.turns.get(turnId);
    this.turns.delete(turnId);
    const entry = turn && this.interactives.get(turn.interactiveId);
    if (!turn || !entry || entry.generation !== turn.generation) {
      return false;
    }
    const message: IAiReplyMessage = { turnId, ...reply };
    entry.phone.post("aiReply", message);
    return true;
  }

  private postCancel(phone: IInteractivePhone, hostRequestId: string) {
    const message: ICancelAiActionMessage = { hostRequestId };
    phone.post("cancelAiAction", message);
  }

  private settleAll(interactiveId: string) {
    this.contextRequests.settleAll(interactiveId, { status: "gone" });
    this.actionRequests.settleAll(interactiveId, { status: "gone" });
  }

  private handleActions(interactiveId: string, content: unknown) {
    const entry = this.interactives.get(interactiveId);
    if (entry && isAiActionsMessage(content)) {
      entry.actions = content.actions;
      this.options.onActionsChange?.(interactiveId, content.actions);
    }
  }

  private handleContext(interactiveId: string, content: unknown) {
    const entry = this.interactives.get(interactiveId);
    if (!entry || !isAiContextMessage(content)) {
      return;
    }
    entry.context = content.context;
    this.options.onContextChange?.(interactiveId, content.context);
    if (content.hostRequestId) {
      this.contextRequests.settle(content.hostRequestId, { status: "ok", context: content.context }, interactiveId);
    }
  }

  private async handleTurn(interactiveId: string, generation: number, content: unknown) {
    if (!isStartAiTurnRequest(content)) {
      return;
    }
    const { requestId, ...request } = content;
    if (request.context) {
      this.handleContext(interactiveId, { context: request.context });
    }
    let decision: AiTurnDecision;
    try {
      decision = this.options.onTurnRequest
        ? await this.options.onTurnRequest(interactiveId, request)
        : { error: "unavailable" };
    } catch (e) {
      decision = { error: "failed", message: e instanceof Error ? e.message : String(e) };
    }
    const entry = this.interactives.get(interactiveId);
    if (!entry || entry.generation !== generation) {
      return;
    }
    if ("turnId" in decision && request.replyTo === "interactive") {
      this.turns.set(decision.turnId, { interactiveId, generation });
    }
    const response: IAiTurnStartedResponse = { requestId, ...decision };
    entry.phone.post("aiTurnStarted", response);
  }
}
```

Beyond the code above: `addInteractive` with another phone for an id already registered removes the listeners from the old phone, and the turn request and action result handed to the host are built from the protocol's top-level fields only, so unknown top-level fields (an own `__proto__` included) never reach the host; `context` and each change entry pass through as received.

Tests (mock phone and fake timers as for the guidance manager; the turn handler is a `jest.fn` returning a value or a promise):
- `addInteractive` registers exactly the four AI messages (catches a listener on `supportedFeatures` or `customMessage`).
- Actions and context: valid payloads stored and reported; invalid ones dropped; a turn's `context` replaces the stored context; a reload and a `removeInteractive` each clear both and report `[]` and `undefined`.
- Two interactives: an `aiActionResult` or an `aiContext` from `B` carrying the `hostRequestId` of a request made to `A` settles nothing, and `A`'s own answer then settles it (catches one interactive answering, or forging, another's request).
- `requestContext`: `gone` for an unknown id, `unsupported` before `setSupported`, both without posting; posts `getAiContext` with a `hostRequestId`; the matching `aiContext` resolves `ok` with the context and also updates `getContext`; an `aiContext` with an unknown `hostRequestId` settles nothing; no answer resolves `timeout`.
- `requestAction`: returns a `hostRequestId` with each result; `refused`/`undeclared` without posting for an undeclared name; posts `aiAction` with name, parameters, `turnId` and `hostRequestId`; the result resolves without `hostRequestId`; reload settles it `gone` and posts no cancel; on `actionTimeoutMs` it posts `cancelAiAction` with the id and settles `timeout`.
- `cancelAction`: posts `cancelAiAction` and settles `canceled`; a late `aiActionResult` for it settles nothing; canceling a finished or unknown request posts nothing; `cancelAction` naming another interactive posts nothing and leaves the request pending (catches a cancel posted to the wrong frame while the right one goes on to apply the change).
- Turns: no handler answers `{requestId, error: "unavailable"}`; an accepting handler (sync and async) answers `{requestId, turnId}`; a refusing handler's error and message are passed through; a throwing handler answers `failed`; an invalid `startAiTurn` (no `replyTo`) gets no answer.
- Replies: `sendReply` after a `replyTo: "interactive"` turn posts `aiReply` once and returns true; a second call returns false; a `replyTo: "chat"` turn's id returns false; after a reload, or after `removeInteractive` and `addInteractive` of the same id, the old turn's reply returns false and posts nothing (catches per-entry generations restarting at 1).
- A turn whose handler resolves after the interactive reloaded posts no `aiTurnStarted` to the new client.
- Reply before the handler returns: a handler that calls `sendReply` for its own turn id before returning it gets false and no `aiReply` is posted, and `sendReply` from a `setTimeout` the handler schedules posts it once after `aiTurnStarted` (catches a reply posted before its acknowledgment).

---

### Track run state, reply status and silent replies in the AI manager

**Summary**: R18's no-reply outcome, R34 and R35 on the host side. `AiManager` keeps each interactive's latest `run`, passes a turn's required `targetId` to the turn handler unchanged (it is part of `AiTurnRequest`), sends `noReply` replies, and hands the host each `aiReplyStatus` for a reply it sent with text. A separate step so the AI manager step stays near 500 lines; it changes only `ai-manager.ts` and its spec.

**Files affected**:
- `interactive-api-host/ai-manager.ts`, `interactive-api-host/ai-manager.spec.ts`

**Estimated diff size**: ~130 lines (about 45 code, 85 tests)

Changes to the AI manager step's code:

```ts
// imports gain IAiReplyStatusMessage, IAiRunState and isAiReplyStatusMessage
export type AiContextResult = { status: "ok"; context: JsonObject; run?: IAiRunState } | { status: HostSideStatus };
export type AiReplyContent = { text: string } | { noReply: true } | { error: AiReplyError };

// IAiManagerOptions gains:
  // Each run state an interactive reports, and undefined when it reloads or is removed.
  onRunChange?: (interactiveId: string, run: IAiRunState | undefined) => void;
  // Whether the student was shown a reply this manager sent with text.
  onReplyStatus?: (interactiveId: string, status: IAiReplyStatusMessage) => void;

// IAiInteractive gains:
  run?: IAiRunState;

const aiListenedMessages = ["aiActions", "aiContext", "startAiTurn", "aiActionResult", "aiReplyStatus"];

// AiManager gains a map of replies sent with text that await a status:
  private repliesAwaitingStatus = new Map<string, { interactiveId: string; generation: number }>();

// addInteractive and removeInteractive: beside the onContextChange call for the previous entry,
    if (previous?.run) {                       // entry.run in removeInteractive
      this.options.onRunChange?.(interactiveId, undefined);
    }
// and addInteractive registers one more listener:
    phone.addListener("aiReplyStatus", (content?: unknown) => this.handleReplyStatus(interactiveId, content));

  public getRun(interactiveId: string): IAiRunState | undefined {
    return this.interactives.get(interactiveId)?.run;
  }

// sendReply, after posting aiReply:
    if ("text" in reply) {
      this.repliesAwaitingStatus.set(turnId, turn);
    }

// settleAll also deletes the interactive's entries from turns and repliesAwaitingStatus, which its generation
// check would never match again, so a reload or removal leaves nothing behind.

// handleContext: the run is kept until the next one, so a push without it leaves it as it was (R35).
    entry.context = content.context;
    this.options.onContextChange?.(interactiveId, content.context);
    if (content.run) {
      entry.run = content.run;
      this.options.onRunChange?.(interactiveId, content.run);
    }
    if (content.hostRequestId) {
      const result: AiContextResult = { status: "ok", context: content.context, run: entry.run };
      this.contextRequests.settle(content.hostRequestId, result, interactiveId);
    }

  private handleReplyStatus(interactiveId: string, content: unknown) {
    if (!isAiReplyStatusMessage(content)) {
      return;
    }
    const entry = this.interactives.get(interactiveId);
    const reply = this.repliesAwaitingStatus.get(content.turnId);
    // Generations are manager-wide, so a match also means the report came from the interactive that got the reply.
    if (!entry || !reply || reply.generation !== entry.generation) {
      return;
    }
    this.repliesAwaitingStatus.delete(content.turnId);
    this.options.onReplyStatus?.(interactiveId, content);
  }
```

The AI manager step's first test becomes "registers exactly the five AI messages". New tests:
- Run state: an `aiContext` with `run` stores it (`getRun`) and calls `onRunChange` with it; a later push without `run` keeps it and does not call `onRunChange`; an `aiContext` whose `run` has an unknown `state` is dropped whole, leaving context and run unchanged; a reload and a `removeInteractive` each clear it and call `onRunChange` with `undefined` (catches a run that outlives its interactive).
- `requestContext` resolves `ok` with the interactive's current `run`.
- A turn handler receives `targetId` as sent.
- `sendReply(turnId, {noReply: true})` posts `aiReply {turnId, noReply: true}` and returns true.
- Reply status: after `sendReply` with text, an `aiReplyStatus` for that turn calls `onReplyStatus` once with `{turnId, shown}`; a second report for it, a report for a `noReply` turn, one for an unknown turn, one from another interactive, and one after a reload reach nothing (catches passing on statuses for replies the manager never sent, which would make false delivery receipts).

---

### Exercise every message in the testbed

**Summary**: R28. The testbed interactive gets a guidance panel and an AI panel that send every interactive-to-host message and answer every host-to-interactive one.

**Files affected**:
- `example-interactives/src/testbed/guidance-panel.tsx`, `example-interactives/src/testbed/ai-panel.tsx` (new), `example-interactives/src/testbed/runtime.tsx` (renders both), `example-interactives/src/testbed/app.tsx` (`guidance: true`, `aiConversation: true` in `setSupportedFeatures`)
- `example-interactives/src/testbed/log.tsx` (new): the message log both panels share; `example-interactives/src/testbed/bold-text.tsx` (new): renders `**bold**` in step and reply text (R14)

**Estimated diff size**: ~230 lines

Testbed `GuidancePanel` (runtime mode only):
- Shows `hostFeatures.guidance`.
- A small editable list of three sample targets (`sample-button`, `sample-slider`, `sample-hidden`), each with a visible checkbox, sent with `setGuidanceTargets` on mount and on every change. Each sample target is a real control the step outlines, rendered only while its visible box is ticked; Shown is disabled for a step whose target is not visible.
- The active step (from `addGuidanceStepListener`) is drawn as an outline on its target plus a box with title, text, tour position and the advance mode. A step arrives undrawn when a "Hold new steps undrawn" box is checked or its target is hidden, since `waiting` and `cannotShow` are only legal before `shown`. Buttons: Wait (`waiting`, enabled while the step is undrawn), Shown (draws a held step, which sends `shown`; `shown` is also sent automatically when a step is drawn, and the button resends it on a drawn step for repeat testing), Next/Done (`completed`), Close (`dismissed`), Replace (`dismissed` with reason `replaced`, as when an interactive's own coach marks take over), and Cannot show with a reason field. A step for a hidden target offers "bring into view", which ticks its visible box, resends targets and draws the step. `endGuidanceStep` clears the box. For `advance: "targetAction"`, clicking the target reports `completed`.
- A log of every guidance message in and out.

Testbed `AiPanel`:
- Shows `hostFeatures.aiConversation`.
- Actions: a JSON textarea prefilled with two sample declarations (`setSpeed` with a number 0 to 10, `reset` with no parameters), sent with `setAiActions`.
- Context: a JSON textarea and a Push button (`setAiContext`); an "Answer context requests" checkbox read by a `setAiContextHandler` that stays installed, so every request is logged; checked, it returns the textarea's JSON, and unchecked it throws, sending no answer, so the host's timeout shows.
- Run: a state select (idle, running, paused, ended), a run id field (disabled for idle), an end-reason select (none, completed, reset; enabled only for ended), and Push run (`setAiContext` with the context textarea's JSON and the run), so the host's run state can be set by hand.
- Turn: a text field (blank allowed), a target id field (required, prefilled with `help-button`, which is not a declared target; any of the guidance panel's sample target ids also works), a reply-surface select and a Start button (`startAiTurn`), showing the acknowledgment and then the reply from `addAiReplyListener`: its text, "no reply", or its error. A reply with text gets Shown and Not shown buttons (`reportAiReplyStatus`).
- Action requests: `setAiActionHandler` with a handler that shows each request and waits for one of Applied (with a changes JSON field), Declined, Refused (with reason), Failed; the promise resolves on click, which also exercises a long-pending action. A request the host cancels is marked canceled and its buttons disabled, through the handler's `onCancel`.
- A log of every AI message in and out.

No automated tests for the example pages, as for the other examples; the jest suites cover the code they call.

---

### Document the guidance and AI messages for host authors

**Summary**: R29. The host guide is where host authors learn the protocol.

**Files affected**:
- `interactive-api-host/interactive-host-guide.md`

**Estimated diff size**: ~100 lines

- Section 5's two tables: one row per new message with its purpose and pairing (from Message Shapes).
- A short subsection after section 5, "Host-initiated requests", stating the `hostRequestId` rule and why, and that hosts may answer at any time but interactives must not assume an answer arrives.
- Section 6: rows for guidance (`GuidanceManager`, and `GuidanceTourRunner` for tours) and the AI conversation (`AiManager`), each naming the `hostFeatures` and `supportedFeatures` flags, that the host forwards `supportedFeatures` with `setSupported()`, that `addInteractive` goes in the per-`hello` callback, and that `hostFeatures.aiConversation` means "speaks the messages", with availability answered per turn.
- The capability-advertising row lists `aiConversation` and `guidance` beside `questionGating`; the `supportedFeatures` row in section 5 mentions both.
- A paragraph for container interactives (an interactive that embeds others, such as question-interactives' side-by-side, carousel, scaffolded question and full-screen wrapper): a child sees whatever `hostFeatures` the container passes down, so a container that does not relay the guidance and AI messages removes `aiConversation` and `guidance` from its child's `initInteractive`.
- A short "Tours" paragraph: the runner's tour format, what the host's drawer is for (its own steps, and steps for interactives without guidance), how a tour ends, and that a host maps its tour sources (authored tours, a tutor's reply) onto the runner's format.
- The "Host-initiated requests" subsection also says a host withdraws a pending `aiAction` with `cancelAiAction` (and the AI manager does so on timeout), and ends a step with `endGuidanceStep`.

---

### Publish the prereleases

**Summary**: R30's first round, on the day of the story: both packages as `-pre.0` on `beta`, so AP-157 and the Wildfire stories can pin them.

**Files affected**:
- `interactive-api-client/package.json`, `interactive-api-client/package-lock.json`: `1.16.0-pre.0`
- `interactive-api-host/package.json`, `interactive-api-host/package-lock.json`: `0.15.0-pre.0`

**Estimated diff size**: ~8 lines

After the commit, Doug publishes from `lara-typescript/` (npm browser login):

```bash
NODE_OPTIONS=--openssl-legacy-provider npm run publish:interactive-api-client:beta
NODE_OPTIONS=--openssl-legacy-provider npm run publish:interactive-api-host:beta
npm view @concord-consortium/lara-interactive-api dist-tags   # beta: 1.16.0-pre.0, latest unchanged
npm view @concord-consortium/interactive-api-host dist-tags   # beta: 0.15.0-pre.0, latest unchanged
```

No git tags for prereleases. Shape changes from the Dec 14 review are further commits on this branch with `-pre.1`, `-pre.2` and the same commands.

---

### Release the final versions

**Summary**: R30's last round, after the last consumer (AP-157, WM-72 to WM-74) is approved: `1.16.0` and `0.15.0` from the same code, then the consumers move off the prerelease.

**Files affected**:
- The same four package files, to `1.16.0` and `0.15.0`

**Estimated diff size**: ~8 lines

Doug publishes with `publish:interactive-api-client` and `publish:interactive-api-host` (no `:beta`), checks `latest` with `npm view`, and after the LARA pull request merges tags its merge commit `lara-interactive-api@v1.16.0` and `interactive-api-host@v0.15.0`. Then one small pull request each in the Activity Player and Wildfire changes the exact prerelease pin to the final version.

## Open Questions

### RESOLVED: Judgment call: where the client keeps its reply bookkeeping
**Context**: `aiReply` must reach listeners only for the client's own interactive turns, once each.
**Options considered**:
- A) An `AiReplyRouter` on the `Client` instance
- B) Module-level state in `api.ts`
- C) Leave filtering to each interactive

**Decision**: A. The `Client` is recreated when the phone resets, so its state resets with it in tests and on reload; B would leak between tests; C would push R18's rule onto every interactive.

### RESOLVED: Judgment call: one active step per interactive enforced by the manager, with "ended" as a host-side outcome
**Context**: R13 says the host shows at most one step per interactive; a replaced step that has not reported `shown` yet needs an outcome.
**Options considered**:
- A) The manager ends the active step before showing another and settles a still-pending one as `ended`
- B) Leave it to the host and reject a second `showStep`

**Decision**: A. Hosts (the tour runner, AI highlights) replace steps routinely; B makes every caller end steps first. `ended` is a manager result only, never on the wire, and is listed with the other host-side outcomes in R25 and Message Shapes.

### RESOLVED: Judgment call: timeout defaults
**Context**: R23 leaves defaults to the implementation.
**Options considered**:
- A) Step 5 s, context 5 s, action 120 s, client turn acknowledgment 10 s, all overridable
- B) One shared default

**Decision**: A. A step and a context snapshot are answered by code; an action can wait for a student to read and confirm; the turn acknowledgment covers AP writing a Firestore document, not the reply.

## Verification

Stage 7 assembled this plan's code for real in the worktree (the types from requirements' Message Shapes, every code block here, the `IFocusPhone` alias and the two `index.ts` exports), then deleted it:

- `npx tsc --noEmit -p .` was clean (a deliberate type error in `ai-manager.ts` was reported, so the files were checked).
- The existing interactive API suites (`interactive-api-client`, `-host`, `-shared`, `-lara-host`) passed with the code in place: 21 suites, 227 tests (R27); the run that reported 23 and 233 included two throwaway smoke suites.
- `npx webpack --devtool false` and `npx rollup -c` built; the bundled typings carry `AiManager`, `GuidanceManager`, `startAiTurn` and `IAiReplyMessage`.
- Throwaway smoke tests passed for the guidance manager (only its two listeners; `unsupported` before `setSupported`; replacing a step posts `endGuidanceStep` and settles `ended`; `completed` without `shown` settles `shown` and reports once; a finished step needs no end; timeout settles and posts `endGuidanceStep`), the AI manager (turn acknowledgment; a reply for a turn from before `removeInteractive` and `addInteractive` of the same id refused; `undeclared`; action result without `hostRequestId`) and the client (outside an iframe and without the host feature: `unavailable` with nothing posted; accepted turn; replies only for the client's own turn, once; late acknowledgment after the timeout ignored; a throwing action handler answers `failed`).
- `tslint -c tslint-build.json` failed on the first draft; the findings below fixed it.
- After the `cancelAiAction` decision the revised code was assembled again: `tsc` clean, `tslint-build.json` clean on every new file and on `api.ts`, the existing 21 suites and 227 tests passing, and throwaway tests confirming that host cancel and action timeout each post `cancelAiAction` and settle `canceled` or `timeout`, that a late result after a cancel settles nothing, and that a canceled request trips the handler's `onCancel` and posts no result while the next request still answers.
- After the tour runner decision, the revised `GuidanceManager` and the new `GuidanceTourRunner` were assembled again on the guidance types, `PendingRequests` and the payload checks: `tsc` clean, `tslint-build.json` clean on every new file, the existing host suites passing beside 12 new tests (the runner's and the manager's `finished`), and three mutations (no step taken down on cancel, no `ended` check, no `ended` finish in `endStep`) each failing at least one of them.
- In review round 5 the plan's code was assembled again (types, client helpers, `Client` fields, `PendingRequests`, payload checks, both managers, the runner, the `IFocusPhone` alias and the exports): `tsc` clean, `tslint-build.json` clean on every new or changed file, the existing 21 suites and 227 tests passing beside the throwaway suite, and throwaway tests that first reproduced the three defects fixed below and then passed with the fixes in place.

## Self-Review

Roles: commit reviewer, test writer, operator, senior engineer, host author (AP-157). Findings were checked by building the plan (Verification above); all were fixed in place.

### Commit reviewer

#### RESOLVED: The planned code failed the build's lint
`tslint-build.json` (run by `npm run build`, so by every publish) rejected the multi-line imports with `from` on a continuation line ("Line breaks are not allowed in import declaration"), four lines over 120 characters (`requestAction`'s signature, two in `payload-checks.ts`, and Message Shapes' `cannotShow` comment copied into `types.ts`) and a two-line JSDoc on `sendReply`. The snippets now use the `import {` / `} from` form, wrapped lines and a standard JSDoc block, and the types step says to rewrap the copied comments.

### Test writer

#### RESOLVED: `api.spec.ts` could not test the outside-an-iframe path
Its `in-frame` mock returns a constant `true` (`api.spec.ts:19-21`), so the planned "outside an iframe resolves `unavailable` with nothing posted" test could not be written against it. The AI client step now changes the mock to `client.spec.ts`'s settable `jest.fn`, which the smoke test used.

### Senior engineer, review round 5

#### RESOLVED: Canceling a tour during a host step waited on the drawer's `finished`
`cancel()` called the drawer's `end()` and then `runSteps` awaited `hostStep.finished`; `IHostGuidanceStep` never said `end()` must settle it. A throwaway test with a drawer whose `finished` never settles left `start()` pending after `cancel()`, against R33's "always resolves". `showOnHost` now settles the step as `ended` when the runner ends it, the interface comment says the runner does not wait after `end()`, and the runner's cancel test covers such a drawer.

### Security engineer, review round 5

#### RESOLVED: One interactive could answer, or forge, another interactive's `aiAction` and `getAiContext`
`PendingRequests.settle` took any id, and the AI manager's `aiActionResult` and `aiContext` listeners settled by `hostRequestId` alone, while ids are one random prefix plus a counter, so another frame can guess them. A throwaway test with two interactives had `B` settle `A`'s action as `applied` with made-up changes, and `A`'s context request with `B`'s context. `settle` now takes the answering interactive and ignores a mismatch, both AI listeners pass it, and `PendingRequests` and `AiManager` each gained a test. Guidance was already safe: `handleStatus` checks the step against that interactive's `activeStepId`.

### Host author (AP-157), review round 5

#### RESOLVED: `removeInteractive` emptied the registry without telling the host
Both managers reported `[]` (and `undefined` context) on a reload but nothing on `removeInteractive`, which AP calls when an interactive unmounts (activity-player `iframe-runtime.tsx:534-535`), so a host registry fed by the callbacks kept a removed interactive's targets and actions, which the backend validates directives against. A throwaway test confirmed no callback; both managers now report the emptied declarations on removal, R22 says so, and the removal tests check it.

### Commit reviewer, review round 5

#### RESOLVED: The examples step was over the 500-line commit size
"Exercise every message in the testbed and a new example host" was estimated at about 530 lines. It was split into the testbed panels (about 200) and an example host (about 330); the example host was then cut (Doug, 2026-12-03; R28).

### Fresh-eyes code check, review round 6

The guidance manager, `PendingRequests`, the tour runner and the AI manager were assembled from this plan's text (with Message Shapes' types, the `IFocusPhone` alias and the exports): `tsc` and `tslint-build.json` clean, the existing host suites passing. About 30 throwaway attack tests covered cancel and start races, reloads and removals mid-tour, a zero-step tour, two runners on one manager, forged and old-generation answers, timeout against `shown`, `sendReply` after reloads and removals, throwing and hanging turn handlers, and the R22 callbacks. These broke:

#### RESOLVED: `cancel()` or `start()` from inside the drawer left the tour pending
`run.endStep` is set only after the drawer returns, so a drawer that cancels (or starts another tour) before returning hit the previous step's stale `endStep`; the new host step was never ended and `start()` waited on its `finished` forever (attack tests got `undefined` after flushing; a stale `end` was also called on the previous, finished host step). `showOnHost` now clears `run.endStep` before calling the drawer and, if the run was canceled meanwhile, calls the step's `end` and settles it `ended`; a runner test covers it, and dropping either line fails it.

#### RESOLVED: `cancelAction` with another interactive's id canceled the request on the wrong frame
`cancelAction("b", idOfA)` posted `cancelAiAction` to `b` and settled `a`'s request `canceled`, so `a` could still apply the change the host was told was canceled. `cancelAction` now settles with the interactive as owner and posts only when that settled; `PendingRequests.has`, whose only caller this was, is gone. An AI manager test covers it.

#### RESOLVED: A drawer that throws, or whose `finished` rejects
**Context**: R33 says `start()` always resolves. A drawer that throws makes `start()` reject (attack test), and a `finished` that rejects leaves `start()` pending with an unhandled rejection (it crashed the jest run); either way `running` stays true until the next `start()` or `cancel()`. Both are host bugs, but the runner is where a host would look for the guarantee.
**Options considered**:
- A) Catch both in `showOnHost` and settle the step `unsupported`, as when no drawer is supplied, so the tour fails at that index and `start()` resolves.
- B) Narrow R33's guarantee to outcomes from interactives and pass a drawer failure through: reject `start()` (wiring the rejection of `finished` too) and clear `running`.
- C) Add a host-side `error` outcome to `GuidanceStepEnd` for a drawer failure (changes a public type).

**Recommended:** A. Keeps R33 as written with no new type, and a drawer that cannot draw is the same situation as having none.

**Decision**: A. One defensible fix that keeps R33's guarantee and adds no type, so no decision was needed from Doug: `showOnHost` catches a throwing drawer and a rejected `finished` and fails the step `unsupported` (R33). Two tests; removing the rejection handler fails one.

#### RESOLVED: Statuses out of R12's order make `result` and `finished` disagree
**Context**: R12 says `cannotShow` comes instead of `shown`, and `shown` at most once. `handleStatus` accepts any order for the active step: `shown` then `cannotShow` gives `result` `shown` and `finished` `cannotShow`, so the tour fails rather than ending as dismissed; a repeated `shown` reaches `onStepStatus` twice (both by attack test).
**Options considered**:
- A) After `shown`, treat `cannotShow` as `dismissed` with its reason, and drop a repeated `shown`; `result` and `finished` then always read as R12's order.
- B) Keep passing statuses through as sent, and document that `result: shown` with `finished: cannotShow` means the interactive took a shown step down.
- C) Ignore out-of-order statuses entirely (risks a tour waiting forever on a step the interactive took down).

**Recommended:** A. A few lines in `handleStatus`; the host never sees an order R12 rules out.

**Decision**: A. One defensible fix inside `handleStatus` with no wire or type change, so no decision was needed: `activeStepShown` drops a repeated `shown` and reports `cannotShow` after `shown` as `dismissed` (R24). Removing either half fails a test.

#### RESOLVED: `endStep`'s public `settlePending` flag
**Context**: `endStep(interactiveId, stepId, settlePending = true)` is public, but `false` exists only for the manager's own timeout path. A host that passes `false` before `shown` gets `finished` `ended` and, at the timeout, `result` `timeout` (attack test), a pairing no other path produces.
**Options considered**:
- A) Drop the parameter from the public method; the timeout path takes the step down through a private helper.
- B) Keep it and document it as internal.

**Recommended:** A. Removes the bad pairing instead of documenting it; changes a public signature before anything ships.

**Decision**: A. The method has no users before release, so no decision was needed: `endStep(interactiveId, stepId)` always settles `ended`, and the timeout path takes the step down through a private `takeDown` that settles nothing. A timeout test confirms `timeout` in both promises and the `endGuidanceStep` post.

### Review round 7 (senior engineer, test writer, interactive author)

The client helpers were assembled from this plan's text on Message Shapes' types (`tsc` and `tslint-build.json` clean) and checked with throwaway jest tests against the real `Client` and the mock phone. Each fix below changes no message, type or public signature. The one type finding that would, `JsonObject` rejecting interface-typed values, is settled in requirements.md (review round 7); the types step copies Message Shapes, so it needs no change here.

#### RESOLVED: `startAiTurn` threw on a runtime init message with no `hostFeatures`
`initMessage.hostFeatures.aiConversation` threw a `TypeError` inside the `then` when `hostFeatures` was absent (as in `api.spec.ts`'s own fake init messages), so the turn resolved `unavailable` only after its timeout instead of at once (R9), with an unhandled rejection. Now `hostFeatures?.aiConversation`, as `getFirebaseJwt` reads it; the "resolves `unavailable` at once" test gains an init with no `hostFeatures`, and dropping the `?.` fails it.

#### RESOLVED: A throwing context handler left an unhandled rejection
`setAiContextHandler`'s async listener let the handler's error escape, which jest reports as a failed test and a browser as an uncaught rejection, though the comment promised only "no answer". The listener now catches and posts nothing; a test covers a throwing and a rejecting handler.

#### RESOLVED: The step-listener removal test could not fail on the mutation it named
Removing by `requestId` instead of by callback drops every generic listener for the message, so a single-listener test stays green under it (throwaway mutation run). The bullet now adds two listeners, removes one, and checks the other still receives.

## Cross-Reference

Stage 8 compared the two specs. Every requirement maps to a step. Two gaps were resolved without needing a decision:

- **`ended` outcome** (in the plan, not in the requirements): added to R25 and Message Shapes' host-side outcomes. A step the host ends or replaces before it is shown needs an outcome, and `gone` would wrongly say the interactive left.
- **A reply sent before the turn handler returns** (R18's "exactly one `aiReply`"): a throwaway test of the planned `AiManager` with a handler that replies after one microtask, as AP's `DebugTransport.sendUserMessage` does (activity-player `transport.ts:155-166`), got `sendReply` false and no `aiReply`. Review round 5 settled it with Doug: R26 has hosts send a reply after `aiTurnStarted`, and AP-157's fake assistant defers its reply to a later task; the manager holds nothing.

## Cross-Reference After the Extra Review

The four review rounds and Doug's three decisions changed both specs, so stage 8 was rerun over what changed. Every changed requirement maps to a step: R12's widened `dismissed` (the manager passes `reason` through; testbed Replace button; a manager test), R18's reply-wait note and R12's Next control for a control that cannot be used (interactive behavior, documented in the types' comments), R19 and R23's `cancelAiAction` (types, client cancellation, `AiManager.cancelAction` and the timeout cancel, testbed controls, tests), and R25's `ended` and `canceled` outcomes. One gap was closed without needing a decision: R29's guidance for container interactives was in no step, so the host-guide step now has a bullet for it (and one for `cancelAiAction` and `endGuidanceStep` in its host-initiated requests subsection). No step lacks a requirement.

## Cross-Reference After the Tour Runner Decision

Doug moved tour sequencing into the host library (requirements, "Where the tour runner lives"). R31 maps to the guidance manager step (`finished` and its tests), R32 and R33 to the new tour runner step, and R29 to the host guide step (a "Tours" paragraph and the runner's row). The new step depends only on the guidance manager step before it, and no step lacks a requirement.

## Cross-Reference After Review Round 5

Round 5 changed R22 (removal notifications), R23 (a response settles only its own interactive's request), R33 (cancel does not wait on the drawer) and Message Shapes' host-side outcome sentence; each maps to the step changed with it (the guidance and AI manager steps, the pending-request helper step, the tour runner step, and the AI manager's `unsupported` paths already there). No step lacks a requirement, and the three items it left for a decision were then settled with Doug (no estimate change, the runner's skip option and `onStep` dropped, no early-reply holding).

## Cross-Reference After Review Round 6

Round 6 changed R26's wording (a reply waits for `aiTurnStarted`, deferred by a task); it maps to `sendReply`'s comment and the AI manager's reply test. The runner and `cancelAction` fixes needed no requirement change (R33 and R23 already said so). The three round-6 items left for a decision each had one defensible fix and were applied: R24 now holds step statuses to R12's order, R33's guarantee covers a drawer that throws or rejects, and `endStep` lost its internal flag; each maps to the guidance manager or tour runner step and its test bullets. Rebuilt from the spec text: `tsc` and `tslint-build.json` clean, the existing 81 host tests and 6 new ones passing, and three mutations each failing a test.

## Cross-Reference After the Dec 4 Jira

R2 (narrowed), R17's `targetId`, R18's no-reply outcome, R34 and R35 map to the types step (the new union name and payloads), the AI client helpers step (`setAiContext`'s `run`, `reportAiReplyStatus`, and `targetId` and `noReply` passing through), the payload checks (`run`, `targetId`, `aiReplyStatus`), the new AI manager step for run state, reply status and silent replies, and the testbed's run, target and Shown/Not shown controls (R28). A throwaway build of the AI manager with these additions and the new checks (tsc, `tslint-build.json`, 5 jest tests) passed, and four of five mutations failed a test; the fifth removed a check that the manager-wide generation already makes, so the check was dropped from the plan. No step lacks a requirement.

## Cross-Reference After the Tour Step Hook and Required Turn Target

R33's `beforeStep` maps to the tour runner step (the option, `permitted`, and its tests), and R17's required `targetId` to the types (from Message Shapes), the `startAiTurn` shape check and its tests, and the testbed's target field (R28). `StartAiTurnOptions` is `Omit<IStartAiTurnRequest, "requestId">`, so the client helper requires `targetId` with no code change. A throwaway build of the runner with `beforeStep`, the guidance manager and the new check passed tsc, `tslint-build.json` and jest. No step lacks a requirement.
