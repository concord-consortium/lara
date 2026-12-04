# AI, Guidance and Action Messages in the Interactive API

**Jira**: https://concord-consortium.atlassian.net/browse/LARA-235
**Repo**: https://github.com/concord-consortium/lara
**Implementation Spec**: [implementation.md](implementation.md)
**Status**: **In Development**

## Overview

Two new, separate parts of the interactive API let any interactive running in the Activity Player take part in guided tours and in the AI conversation without building its own integration: **guidance** (declare highlightable targets, draw and report tour steps) and **AI** (declare actions, supply context, start turns, receive replies, carry out actions). Both are new typed messages in `lara-interactive-api` and `interactive-api-host`, with host-side managers and a tour runner any host can reuse, and interactives that use neither behave exactly as today.

## Project Owner Overview

The Activity Player is getting a tutor (ForeverLearning for Wildfire, OpenAI elsewhere) and guided tours. For the tutor to point at a Wildfire control, walk a student through the setup panel, answer a question asked from inside Hazbot, or change a simulation setting on the student's behalf, the Activity Player and the interactive need a shared vocabulary. This story defines that vocabulary once, in the interactive API, so the Activity Player (AP-157), the backend (REPORT-216) and Wildfire (WM-72, WM-73, WM-74) all build against the same messages.

Guidance and AI are kept apart on purpose: tours are useful with no AI at all (authored onboarding, help buttons, later teacher-triggered tours), and an interactive can support one without the other. Neither API mentions ForeverLearning: the backend maps the tutor's reply format (ForeverLearning's `ap.response.v1`) onto these messages, so a change in that format does not reach interactives. The packages ship as prereleases on Dec 15 so the consumer stories can start, with any shape changes from the Dec 14 review going out as further prereleases and final versions after the last consumer is approved.

## Background

Background docs are in the out-of-band global namespace. The design is `streams/ai-server/design.md` section 20 (shared target registry; guidance API where AP runs the tour and each side draws its own steps; AI API where AP owns the provider connection and one conversation per student per offering, spanning the offering's activities and pages). The sprint plan is `streams/foreverlearning-ap/plan.md` ("FY27 Sprint 32"), the nine stories' Jira text is mirrored in `streams/foreverlearning-ap/sprint-32-stories.md`, and the review that verified the transport and the gotchas below against the code is `streams/foreverlearning-ap/sprint-32-review.md` (story 4). This spec re-checked them on `master`.

How the interactive API works today (all under `lara-typescript/src/`):

- **Transport** is iframe-phone. Message names are string unions in `interactive-api-shared/types.ts`: client (interactive to host) `IRuntimeClientMessage` (`:178-207`) and server (host to interactive) `IRuntimeServerMessage` (`:209-226`). Payload interfaces live in the same file, which the host guide calls the authoritative protocol spec and which both packages re-export.
- **Client-initiated request/response** uses a numeric top-level `requestId` (`IBaseRequestResponse`): the client registers a one-shot listener keyed by the id and the host replies with the same id (`api.ts` `getAuthInfo`, `createJob`). The client strips `requestId` before calling listeners (`client.ts` `addListener`).
- **Host-initiated request/response has no precedent.** The client's multiplexer only calls listeners whose `requestId` equals the message's `requestId`, so a host message with a top-level `requestId` reaches no generic listener and is silently dropped. Verified by a throwaway jest test against the real `Client` and the mock iframe-phone: `{requestId: 7}` was dropped, `{hostRequestId: "h1"}` delivered, and the generic listener kept working afterwards.
- **One host listener per message name.** iframe-phone's `ParentEndpoint` keeps one handler per name, last writer wins. AP's `iframe-runtime.tsx` owns `supportedFeatures` and `customMessage` (activity-player `master`, `:218-235`, `:326`). `FocusManager` once added its own `supportedFeatures` listener, which would have clobbered the host's single listener once integrated (fixed in LARA-215 before integration, with `notifyCapability()` called from the host's listener).
- **Host managers** (`interactive-api-host/`): `PubSubManager` and `JobManager` take `addInteractive(interactiveId, phone)` / `removeInteractive(interactiveId)`; `FocusManager` wraps one phone. AP calls `addInteractive` inside its `initInteractive` callback (`iframe-runtime.tsx:188-189`), which iframe-phone runs on every `hello`, including the one an interactive sends after reloading its own page.
- **Capabilities** are negotiated both ways: the host sets `initInteractive.hostFeatures` (`IHostFeatures`, entries `{version}`; `questionGating` is the latest, LARA-226), and the interactive sends `supportedFeatures` (`ISupportedFeatures`, booleans such as `focusProtocol`, `questionGating`).
- **Identity:** AP keys interactives by the embeddable `ref_id` (for example `247-ManagedInteractive`), which the interactive receives as `initInteractive.interactive.id` (`types.ts:70-73`). It changes when an activity is copied.
- **Precedents:** LARA-226 (about 60 lines per message end to end: types, client helper, spec, host guide, testbed) and LARA-215 (a host manager class).

Consumers and what each needs from this story:

| Story | Uses |
|---|---|
| AP-157 (Activity Player) | Host managers for both APIs; the tour runner, with AP drawing its own steps; `hostFeatures` flags; the registry of targets, actions and context per `ref_id`; sending steps, context requests and action requests; receiving turns and routing replies; each interactive's `run` state and its `aiReplyStatus` reports |
| REPORT-216 (backend) | The shapes of targets, action declarations, context and action results, which AP copies into the conversation, and the directive targets `{interactiveId, targetId}` it validates against |
| WM-72 (Hazbot chat mode) | `startAiTurn` with a reply to the interactive and its `targetId`, the turn acknowledgment and its refusal codes, `aiReply` including its no-reply outcome, `aiReplyStatus`, the `run` field on `aiContext`, fallback when the host offers no conversation |
| WM-73 (Wildfire guidance targets) | `guidanceTargets`, `showGuidanceStep`, `endGuidanceStep`, `guidanceStepStatus` including "cannot show" and "waiting" |
| WM-74 (Wildfire setting changes) | `aiActions` declarations with parameter schemas, `aiAction` requests and `aiActionResult` with what changed |

## Requirements

### Message contract

- **R1.** The messages in [Message Shapes](#message-shapes) below are added to the interactive API with exactly the names, directions, fields and pairings given there. Other specs cite that section as the contract.
- **R2.** Guidance and AI are separate APIs: separate message names (`guidance*` and `*GuidanceStep*` for guidance, `ai*` and `*AiTurn*`/`*AiContext*` for AI), separate capability flags, separate host managers and separate client helpers. The AI API never depends on guidance: a turn names the control it came from with a `targetId`, which may but need not be one of the interactive's guidance targets, and the host never needs guidance to handle a turn. An interactive can use either without the other.
- **R3.** No message, field or value names ForeverLearning or its concepts (packets, directive tiers, ops, solutions, sessions). Context, action parameters and action changes are free-form JSON objects owned by the interactive; reply and step text is plain text as defined in R14.
- **R4.** Every new payload is an object (never a bare value), so fields can be added without breaking either side. Unknown fields are ignored by both sides.
- **R5.** Host-to-interactive requests carry their correlation id as `hostRequestId` (a string the host generates, unique per host page) inside the payload, never as a top-level `requestId`. The interactive echoes it in the matching response. Interactive-to-host requests keep the existing numeric `requestId` pattern.

### Capabilities and availability

- **R6.** `IHostFeatures` gains `aiConversation?: IHostFeatureSupport` and `guidance?: IHostFeatureSupport`, each `{version: "1.0.0"}` when the host handles that API's messages. A host that sets neither sends none of the new messages.
- **R7.** `ISupportedFeatures` gains `aiConversation?: boolean` and `guidance?: boolean`. `guidance: true` means the interactive draws steps that point inside it; `aiConversation: true` means it handles `getAiContext` and, if it declared actions, `aiAction`.
- **R8.** `hostFeatures.aiConversation` says the host speaks the AI messages, not that a conversation is available for this student right now. Whether a conversation is available is decided per turn: `startAiTurn` is answered with an `unavailable` error when no conversation is offered (chat off, unsupported activity, anonymous run on a tutor that requires sign-in, backend down).
- **R9.** `startAiTurn`, the only new interactive-to-host request, resolves at once with `{error: "unavailable"}`, without posting, when the interactive is not in an iframe, and otherwise waits for `initInteractive` and resolves the same way, without posting, when the mode is not `runtime` or the host did not advertise `hostFeatures.aiConversation` (the `getFirebaseJwt` precedent checks `hostFeatures`, but through `getInitInteractiveMessage()`, which never resolves outside an iframe, so the iframe check comes first). The client helper also takes an optional timeout and resolves with `{error: "unavailable"}` when no `aiTurnStarted` arrives in time. The one-way declarations (`guidanceTargets`, `aiActions`, `aiContext`) and responses are posted regardless, as other one-way messages are.

### Guidance

- **R10.** An interactive declares its targets with `guidanceTargets`: the full list each time (a replacement, not a delta), each target an id, a label (the control's on-screen name) and whether it is visible now. It sends the list after receiving `initInteractive` (the host attaches its listeners before sending it) and re-sends it whenever a target's visibility changes. `aiActions` and pushed `aiContext` follow the same rule. Ids are unique within the interactive; the host addresses a target as `{interactiveId, targetId}`, with `interactiveId` the `ref_id`.
- **R11.** The host shows a step inside an interactive with `showGuidanceStep`, naming one declared target. The interactive brings the target into view if it can (for example opening a panel at the right step), draws the step, and reports `shown`; or reports `cannotShow` with a reason when it cannot (unknown target, setup locked, a run in progress, read-only). A step is a highlight when it is not part of a tour and a tour step when it carries tour position.
- **R12.** The interactive reports `completed` when the step's advance condition is met (the student pressed the step's Next or Done control, or, for a step that waits on the student, acted on the target as the interactive defines it) and `dismissed` when the step was closed without completing: by the student, or by the interactive for its own reasons (its own coach marks replacing the step, a panel closing), in which case `reason` says why (for example `replaced`). Hosts treat both alike. When the target cannot be acted on right now (a disabled control), the interactive draws a Next control for a `targetAction` step instead of waiting on the target. A step gets at most one of `completed`, `dismissed` and `cannotShow`, after which it is finished; `shown` comes first and at most once. An interactive that accepts a step but cannot draw it yet (for example because its own UI, such as a chat bubble the student is reading, has to close first) reports `waiting`, at most once and before `shown`, and then reports `shown` when it draws the step, or `cannotShow` or `dismissed` if it never does; the host stops the step's timeout on `waiting` (R23, R31). An interactive that closes a step before drawing it (for example because its own coach marks opened first) reports `dismissed` with its reason and no `shown`; the host settles the step's result as `shown` and its `finished` as `dismissed` with that reason, as it does for a `completed` that arrives without `shown`.
- **R13.** The host ends a step it no longer wants (tour canceled, moved on, replaced) with `endGuidanceStep`; the interactive removes it and reports nothing. The host shows at most one step per interactive at a time: the host manager ends the active step before showing another.
- **R14.** `title` and `text` in steps, and `text` in AI replies, are plain text in which `**bold**` is the only markup. Line breaks are `\n`. Interactives that cannot render bold show the text without the asterisks. Backends turn richer formats into this before it reaches the host.

### AI

- **R15.** An interactive declares the actions it accepts with `aiActions`: the full list each time, each action a name, a label, an optional description, and a parameter schema (a JSON Schema object describing the action's parameters object). Declaring an empty list withdraws all actions.
- **R16.** An interactive pushes its context with `aiContext` whenever it judges the change worth telling the tutor; each push replaces the previous context. The host asks for a fresh snapshot with `getAiContext`, and the interactive answers with `aiContext` carrying the request's `hostRequestId`. Context is a JSON object of the interactive's choosing; logged events keep using the existing `log` path. The context message also carries an optional typed `run` field (R35).
- **R17.** An interactive starts a turn with `startAiTurn`, with optional text (a typed question or none, for a help button), a required `targetId` naming the control the turn came from (a non-empty id of the interactive's choosing, such as its Help button's; it need not be a declared guidance target), where the reply should show (`"interactive"` for its own UI or `"chat"` for the host's chat panel) and optional context sent with the turn. The host answers every `startAiTurn` with exactly one `aiTurnStarted`: a `turnId` when the turn was accepted, or an error (`unavailable`, `refused`, `failed`) when it was not; a host that cannot take the turn answers `failed`. The turn joins the student's single conversation, so chat and the interactive never give separate advice.
- **R18.** For a turn accepted with `replyTo: "interactive"`, the host later sends exactly one `aiReply` with the same `turnId`: the reply text, a no-reply outcome (`noReply: true`) when the tutor stayed silent, which it may do on any turn, or an error (`failed`, `timeout`). `aiReply` never precedes its `aiTurnStarted`. The client ignores an `aiReply` whose `turnId` it was never given (for example after its own turn timeout). The host's `timeout` error is best effort: an interactive that shows a pending state keeps its own limit on how long it waits for the reply and falls back when it passes. For `replyTo: "chat"` the reply shows in the host's chat panel and no `aiReply` is sent.
- **R19.** The host asks an interactive to carry out a declared action with `aiAction` (action name and parameters object, plus the `turnId` that produced it when there is one). The interactive answers with one `aiActionResult` carrying the same `hostRequestId`: `applied` with the list of what changed, `declined` when the student declined to confirm, `refused` when the interactive's state does not allow it (with a reason), or `failed`. Confirming with the student, validating parameters and logging assisted changes are the interactive's job. The host withdraws a request it no longer wants an answer to (its timeout passed, or it was superseded) with `cancelAiAction`; the interactive closes any confirmation it showed, does not apply the change, and sends no result.
- **R20.** Highlights and tours in a tutor reply are delivered to interactives through the guidance messages only; the AI API never carries targets, steps or tours to an interactive.
- **R34.** After an `aiReply` that carried text, the interactive reports with `aiReplyStatus` whether the reply was shown to the student, so the host can send the tutor an honest delivery receipt. The AI manager passes each report to the host.
- **R35.** `aiContext` carries an optional typed `run` field, `{state: "idle"}` or `{state: "running" | "paused" | "ended", runId, endReason?: "completed" | "reset"}`, shape-checked like the rest of the context (R24): `idle` carries no `runId`, every other state requires a non-empty one, and `endReason` comes only with `ended`. Interactives with simulation runs report it on each run change. The host keeps each interactive's latest reported `run` (a context push without it leaves it as it was) until the interactive reloads or is removed, and reads run state only from this field, never from its logs.

### Host managers

- **R21.** `interactive-api-host` exports a guidance manager and an AI manager, separate classes following the `JobManager` shape: `addInteractive(interactiveId, phone)` and `removeInteractive(interactiveId)`, several interactives per manager. Each listens only to its own API's interactive-to-host messages; neither listens to `supportedFeatures`, `customMessage` or any existing message. The host forwards the interactive's `supportedFeatures.guidance` and `aiConversation` to the managers from its own listener, as it does for `FocusManager.notifyCapability`.
- **R22.** Each manager keeps, per interactive, the latest declarations it received (targets; actions and pushed context) and exposes them to the host with change notifications, including the emptied declarations when an interactive is removed or reloads. `addInteractive` for an id already present clears that interactive's declarations and settles its pending requests (R25), since a second `hello` means the interactive reloaded.
- **R23.** The host-initiated requests (`showGuidanceStep` until `shown` or `cannotShow`, `getAiContext`, `aiAction`) are tracked in a pending map with a timeout per request kind, settled by the matching response or by the timeout. A step reported `waiting` stays pending with its timeout stopped, as after `shown`, until a later status or the host ends it. A late response to a settled request is ignored, and a response settles only a request made to the interactive that sent it. When an `aiAction` times out, the AI manager also sends `cancelAiAction`, so the interactive does not apply a change the host has stopped waiting for.
- **R24.** The managers check the shape of each interactive-to-host payload (required fields present with the types in [Message Shapes](#message-shapes)) and drop one that does not match, without throwing or notifying the host, so a broken interactive cannot put malformed targets, actions or context into the host's registry. The guidance manager also holds step statuses to R12's order: a repeated `shown` is dropped, a `waiting` after `waiting` or `shown` is dropped, and a `cannotShow` after `shown` is reported as `dismissed` with its reason.
- **R25.** The managers return host-side outcomes as promises or callbacks, never throwing for an interactive that does not answer: a timeout settles as `timeout`, a removed or reloaded interactive as `gone`, and a step the host ends or replaces before the interactive reports `shown` or `cannotShow` as `ended`. The guidance manager settles a step naming an undeclared target as `cannotShow` with reason `unknownTarget` without posting it, and one sent to an interactive without `supportedFeatures.guidance` as `unsupported` without posting. The AI manager settles `getAiContext` and `aiAction` for an interactive without `supportedFeatures.aiConversation` as `unsupported` without posting (iframe-phone silently ignores a message the interactive has no listener for, so posting would only wait out the timeout), and an action not in the interactive's current declaration as `refused` with reason `undeclared` without posting it.
- **R26.** The AI manager hands each `startAiTurn` to a host-supplied handler that returns the acceptance or refusal, and answers with `aiTurnStarted` (`unavailable` when the host supplied no handler); it gives the host a call to send the `aiReply` for a turn, which does nothing when the turn's interactive has since been removed or reloaded. The host sends a turn's reply only after the manager has answered the turn with `aiTurnStarted`, which it does a few microtasks after the handler returns the `turnId`: until then the manager does not know the turn, so `sendReply` returns false and posts nothing (a test transport that answers within the send, as AP's `DebugTransport` does, defers its reply to a later task with `setTimeout`, since a reply one microtask after the handler returns still comes too early). Which backend the turn goes to is the host's business.

### Compatibility, testbed, docs and release

- **R27.** Interactives and hosts that use none of the new messages behave exactly as today: no existing message, payload, helper or default changes, and the existing test suites pass unchanged.
- **R28.** The testbed interactive in `example-interactives` exercises every new message: it gets controls to declare targets, declare actions, push context, start a turn (with and without text, with a declared or undeclared `targetId`, to each reply surface), set and push a run state, report each reply as shown or not shown, and shows each host request it receives with buttons to answer it (step waiting, shown, completed, dismissed, cannot show; action applied, declined, refused, failed; context answered or ignored to show the timeout) and each reply, including a no-reply outcome, logging each message. The host side is covered by the host managers' and tour runner's jest tests, not by an example host page.
- **R29.** The host guide (`interactive-api-host/interactive-host-guide.md`) lists every new message in its catalog tables, the two `hostFeatures` and `supportedFeatures` flags, the `hostRequestId` rule, and the two managers and the tour runner in its subsystems table. It also tells authors of container interactives (an interactive that embeds others, such as question-interactives' side-by-side, carousel, scaffolded question and full-screen wrapper) that a child sees whatever `hostFeatures` they pass down, so a container that does not relay the new messages removes `aiConversation` and `guidance` from its child's `initInteractive`.
- **R30.** Release: `lara-interactive-api` and `interactive-api-host` are bumped to their next minor versions as `-pre.0` and published on the `beta` dist-tag the same day (Doug publishes); shape changes from the Dec 14 review go out as `-pre.N` of both; the final versions are published and tagged after the last consumer is approved, followed by one small pull request each in the Activity Player and Wildfire moving off the prerelease. `hostFeatures.*.version` stays `"1.0.0"` through the prereleases.

### Tour runner

- **R31.** `GuidanceManager.showStep` also returns a `finished` promise that settles once the step is over: `completed`, `dismissed` (with its `reason`) or `cannotShow` from the interactive, or a host-side outcome (`timeout` before `shown` or `waiting`, `gone`, `unsupported`, `ended`). No timeout applies after `shown` or `waiting`, since a student may take as long as they like on a step.
- **R32.** `interactive-api-host` exports a guidance tour runner built on the guidance manager, so the sequencing every host needs is written once. A tour is a `tourId` and an ordered list of steps, each a step's fields (`targetId`, `title`, `text`, `advance`) plus an optional `interactiveId` (the `ref_id`; absent for a step on the host's own UI). The runner takes an optional async `beforeStep(step, position)` that it awaits before showing each step, so a host can reserve and recheck a step first (AP-157). The runner's tour format is the library's own: backends and authored tours map onto it, so ForeverLearning's tour format reaches no interactive. The runner fills each interactive step's `tour` position, shows it through the guidance manager, and hands steps on the host's own UI, and steps for an interactive without `supportedFeatures.guidance`, to a drawer the host supplies.
- **R33.** The runner runs one tour at a time. A step reported `waiting` is still in progress: the runner neither advances nor fails the tour until the step ends. It advances on `completed`; ends the tour on `dismissed` (passing the reason on), on `cancel()`, when another tour starts (the earlier tour ends as canceled), and when another caller of the manager replaces its step; and ends it as failed when a step ends with `cannotShow`, `timeout`, `gone`, or `unsupported` with no drawer. A `beforeStep` that resolves `false`, throws or rejects ends the tour as failed at that step (`notPermitted`) without showing it; a tour canceled while `beforeStep` is pending resolves as canceled at once and shows nothing. Canceling takes the current step down (`endGuidanceStep`, or the drawer's own end) and resolves the tour as canceled without waiting for the drawer to report the step finished. Starting a tour returns a promise that always resolves with how it ended (`completed`, `dismissed`, `canceled` or `failed`, with the step index), never throwing; a drawer that throws, or whose `finished` rejects, fails that step as `unsupported`, as having no drawer does.

## Message Shapes

The contract other specs cite. Types are TypeScript as they will appear in `interactive-api-shared/types.ts`. "I to H" is interactive to host (a client message), "H to I" host to interactive (a server message). All payloads are objects; optional fields may be absent.

### Capability flags

```ts
interface IHostFeatures {          // existing; new fields only
  aiConversation?: IHostFeatureSupport;   // { version: "1.0.0" }
  guidance?: IHostFeatureSupport;         // { version: "1.0.0" }
}
interface ISupportedFeatures {     // existing; new fields only
  aiConversation?: boolean;
  guidance?: boolean;
}
```

### Guidance API

| Message | Direction | Payload | Pairing |
|---|---|---|---|
| `guidanceTargets` | I to H | `IGuidanceTargetsMessage` | One-way; replaces the previous list |
| `showGuidanceStep` | H to I | `IShowGuidanceStepMessage` | Request; answered by `guidanceStepStatus` with the same `stepId` (optionally `waiting`, then `shown` and a final status, or `cannotShow`) |
| `guidanceStepStatus` | I to H | `IGuidanceStepStatusMessage` | Response/event for a `stepId` |
| `endGuidanceStep` | H to I | `IEndGuidanceStepMessage` | One-way; no status follows |

```ts
interface IGuidanceTarget {
  id: string;        // unique within the interactive; stable while the control exists (and across reloads for fixed UI)
  label: string;     // the control's on-screen name
  visible: boolean;  // visible to the student right now
}
interface IGuidanceTargetsMessage {
  targets: IGuidanceTarget[];
}

interface IGuidanceTourPosition {
  tourId: string;
  index: number;     // 0-based position of this step in the tour
  count: number;     // number of steps in the tour
}
interface IShowGuidanceStepMessage {
  stepId: string;                 // host-generated, unique per host page; the correlation id
  targetId: string;               // an id from the interactive's guidanceTargets
  title?: string;                 // R14 text
  text: string;                   // R14 text
  tour?: IGuidanceTourPosition;   // absent for a single highlight
  advance: "button" | "targetAction";
  // "button": complete when the student presses the step's Next/Done control.
  // "targetAction": complete when the student acts on the target (the interactive defines what counts).
}

type GuidanceStepStatus = "waiting" | "shown" | "completed" | "dismissed" | "cannotShow";
// waiting: accepted, drawn later (R12); the host stops the step's timeout. Not final, like shown.
interface IGuidanceStepStatusMessage {
  stepId: string;
  status: GuidanceStepStatus;
  reason?: string;   // for cannotShow: "unknownTarget", "notVisible", "locked", "busy", "readOnly" or interactive-specific text;
                     // for dismissed: set only when the interactive closed the step itself, e.g. "replaced"
}

interface IEndGuidanceStepMessage {
  stepId: string;
}
```

### AI API

| Message | Direction | Payload | Pairing |
|---|---|---|---|
| `aiActions` | I to H | `IAiActionsMessage` | One-way; replaces the previous list |
| `aiContext` | I to H | `IAiContextMessage` | One-way push, or the response to `getAiContext` when `hostRequestId` is set |
| `getAiContext` | H to I | `IGetAiContextMessage` | Request; answered by `aiContext` with the same `hostRequestId` |
| `startAiTurn` | I to H | `IStartAiTurnRequest` | Request (numeric `requestId`); answered by exactly one `aiTurnStarted` |
| `aiTurnStarted` | H to I | `IAiTurnStartedResponse` | Response to `startAiTurn` (same `requestId`) |
| `aiReply` | H to I | `IAiReplyMessage` | Exactly one per turn accepted with `replyTo: "interactive"`, after `aiTurnStarted`, matched by `turnId` |
| `aiReplyStatus` | I to H | `IAiReplyStatusMessage` | One-way; after an `aiReply` that carried text, whether it was shown (R34) |
| `aiAction` | H to I | `IAiActionRequest` | Request; answered by `aiActionResult` with the same `hostRequestId` |
| `aiActionResult` | I to H | `IAiActionResultMessage` | Response to `aiAction` |
| `cancelAiAction` | H to I | `ICancelAiActionMessage` | One-way; withdraws a pending `aiAction` with the same `hostRequestId`; no result follows |

```ts
type JsonObject = Record<string, any>;   // JSON-serializable values only; `any` so interface-typed values are accepted

interface IAiActionDeclaration {
  name: string;          // unique within the interactive, e.g. "setWind"
  label: string;         // short human-readable name
  description?: string;  // what it does and its limits, for the tutor
  parameters: JsonObject; // a JSON Schema ({ type: "object", properties, required }) for the parameters object
}
interface IAiActionsMessage {
  actions: IAiActionDeclaration[];
}

type AiRunStateName = "idle" | "running" | "paused" | "ended";
type IAiRunState =                // a runId exists only while there is a run (R35)
  | { state: "idle" }
  | { state: "running" | "paused"; runId: string }
  | { state: "ended"; runId: string; endReason?: "completed" | "reset" };
interface IAiContextMessage {
  context: JsonObject;      // the interactive's state summary; replaces the previous context
  run?: IAiRunState;        // interactives with simulation runs; the host's only source of run state (R35)
  hostRequestId?: string;   // set only when answering getAiContext
}
interface IGetAiContextMessage {
  hostRequestId: string;
}

type AiReplySurface = "interactive" | "chat";
interface IStartAiTurnRequest {
  requestId: number;        // existing client request pattern (IBaseRequestResponse)
  text?: string;            // absent or empty: a turn with no learner text
  targetId: string;         // the control the turn came from; need not be a declared guidance target (R17)
  replyTo: AiReplySurface;
  context?: JsonObject;     // context for this turn; also replaces the pushed context
}
type AiTurnError = "unavailable" | "refused" | "failed";
// unavailable: no conversation is offered here (chat off, unsupported activity, no host handler, not in an iframe,
//              host lacks hostFeatures.aiConversation, or the client helper timed out); fall back.
// refused:     a conversation exists but this turn is not accepted (for example while the host's chat panel
//              shows a failed turn awaiting recovery); fall back.
// failed:      the host hit an error starting the turn, or cannot take it.
interface IAiTurnStartedResponse {
  requestId: number;        // stripped by the client before helpers see it
  turnId?: string;          // set when accepted
  error?: AiTurnError;      // set when not accepted
  message?: string;         // optional detail for logs, not for students
}

type AiReplyError = "failed" | "timeout";
interface IAiReplyMessage {
  turnId: string;
  text?: string;            // R14 text; set unless noReply or error
  noReply?: true;           // the tutor stayed silent; nothing to show
  error?: AiReplyError;
}
interface IAiReplyStatusMessage {
  turnId: string;
  shown: boolean;           // whether the reply was shown to the student
}

interface IAiActionRequest {
  hostRequestId: string;
  name: string;             // a declared action
  parameters: Record<string, unknown>; // tutor-supplied; the interactive validates and narrows them (R19)
  turnId?: string;          // the turn that produced the request, when there is one
}
interface IAiActionChange {
  field: string;            // interactive-defined, e.g. "windSpeed" or "zones[1].vegetation"
  from?: unknown;
  to?: unknown;
}
type AiActionStatus = "applied" | "declined" | "refused" | "failed";
interface IAiActionResultMessage {
  hostRequestId: string;
  status: AiActionStatus;
  changes?: IAiActionChange[];  // for applied: what changed
  reason?: string;              // for refused or failed: why, for the tutor
}

interface ICancelAiActionMessage {
  hostRequestId: string;    // the aiAction being withdrawn
}
```

Host-side outcomes (returned by the host managers, never sent on the wire): a step, context request or action request that gets no answer settles as `timeout`; one whose interactive was removed or reloaded as `gone`; a step, context request or action request for an interactive without the matching `supportedFeatures` flag (`guidance` or `aiConversation`) as `unsupported`; a step ended or replaced by the host before it was shown as `ended`; an action the host withdrew as `canceled`.

## Technical Notes

- **Files:** message names in the `IRuntimeClientMessage` / `IRuntimeServerMessage` unions and payloads in `lara-typescript/src/interactive-api-shared/types.ts`; client helpers in `interactive-api-client/api.ts` (exported through `index.ts`); host managers as new files in `interactive-api-host/` exported from its `index.ts`; testbed in `example-interactives/src/testbed/`.
- **Why `hostRequestId`:** see Background; the client's `addListener` multiplexer drops a host message with a top-level `requestId`.
- **Why dedicated messages, not `customMessage`:** AP's `iframe-runtime.tsx` owns the single `customMessage` listener, and typed messages were the stated end state (`streams/ai-server/design.md` section 20, "Open").
- **Pending map:** no host manager has one today (`JobManager` answers client requests only). The timeouts are host-configurable; defaults are an implementation choice, with the action timeout long enough for a student to confirm.
- **Registry reset:** AP calls managers' `addInteractive` on every `hello`; R22 makes that the reset point, matching AP-157's "reset on each hello".
- **Interactive-supplied text is data:** target labels, action names and descriptions, parameter schemas and context come from the interactive's page, so the backend that puts them in a prompt (REPORT-216) treats them as untrusted data, as it does student text. This library only checks their shape (R24).
- **Release mechanics:** `publish:interactive-api-client:beta` and `publish:interactive-api-host:beta` (`lara-typescript/package.json:9` and `:12`); builds need `NODE_OPTIONS=--openssl-legacy-provider`; current versions `1.15.0` and `0.14.0`, so `1.16.0-pre.0` and `0.15.0-pre.0`. Git tags only for final releases (`lara-interactive-api@v…`, `interactive-api-host@v…` on the PR merge commit), none for prereleases. Consumers pin prereleases exactly and use `yalc` (`publish:*:yalc`) locally.

## Verification

- **Correlation ids** (throwaway jest test against the real `Client` and the mock iframe-phone, deleted): a host message with a top-level `requestId` is dropped; one with `hostRequestId` in the payload reaches the generic listener.
- **Round trips** (throwaway jest test, deleted): a sketch of the AI manager's pending map and of the client helpers, bridged through the mock phone with JSON cloning, carried `startAiTurn` to `aiTurnStarted` (the client stripped `requestId`) and `aiReply`, `getAiContext` to `aiContext`, and `aiAction` to `aiActionResult` with changes. The host settled `timeout` for an interactive with no listener and left nothing pending; the client helper fell back on its own timeout and ignored the late acknowledgment without error.
- **Unknown messages** are ignored by iframe-phone's endpoint (`iframe-endpoint.js:78-79`), so posting a new message to an interactive that does not listen is harmless but unanswered (R25).
- **`getInitInteractiveMessage()` never resolves outside an iframe** (`api.ts:62-73` waits on the `initInteractive` event), which shaped R9.

## Out of Scope

- AP's side (AP-157): building ForeverLearning's event observation from each interactive's `run`, delivery receipts from `aiReplyStatus`, the registry UI, wiring the tour runner (which tours start, and when), the drawer for AP's own steps, logging step events, the unread indicator, Firestore fields.
- The backend (REPORT-216): turn routing, mapping ForeverLearning or OpenAI replies and directives onto these messages, and flattening interactives' free-form context into ForeverLearning's snapshot (at most 12 scalar values plus up to 4 feedback items, `ap.context_packet.v1`).
- Wildfire (WM-72, WM-73, WM-74): Hazbot chat mode, targets, the panel step, the actions module, confirmation UI, assisted logging, undo.
- Interactives starting a host-run tour themselves (a help button that opens a tour crossing the Activity Player's UI): later work, recorded in `streams/ai-server/design.md` section 20, once authored tours exist to name. A help button starts an AI turn, or runs its own local tour as Wildfire does today.
- Images, links or other rich content in steps (an authored onboarding tour may want them); an optional field can be added later without breaking anyone (R4).
- A Back control on tour steps: tours are forward-only here, as Wildfire's gated coach-mark tours are; a later `previous` status would be dropped by this version's managers (R24) rather than misread.
- Streaming or partial replies, more than one reply per turn, and unsolicited replies into an interactive (event-started replies show in the chat panel).
- Validating action parameters against the declared schema in the host library.
- React hooks for the new helpers.
- Relaying the new messages through container interactives (question-interactives' `helpers/src/components/iframe-runtime.tsx` relays a fixed list of messages and passes the parent's `hostFeatures` to the child). Until a container relays them or strips the two flags (R29), an interactive inside one gets `unavailable` from `startAiTurn` only after its timeout, and its targets never reach the host.
- LARA's own runtime host (`interactive-api-lara-host`): it advertises neither feature, so the new helpers report unavailable there.

## Open Questions

### RESOLVED: Judgment call: dedicated typed messages or the existing `customMessage` channel
**Context**: `streams/ai-server/design.md` section 20 allowed a `customMessage` prototype with typed messages as the end state.
**Options considered**:
- A) Dedicated typed messages now
- B) `customMessage` envelopes, typed later

**Decision**: A. AP's `iframe-runtime.tsx` owns the one `customMessage` listener, so B would route every new message through AP's handler instead of the managers, and consumers would have to move once more. The prerelease cycle already allows shape changes.

### RESOLVED: Judgment call: how an interactive learns that a conversation is available
**Context**: `hostFeatures` is fixed at init, while chat eligibility (activity lookup, sign-in) can settle later (Wildfire review for WM-72).
**Options considered**:
- A) `hostFeatures.aiConversation` means the host speaks the messages; availability is answered per turn by `aiTurnStarted` with `unavailable`
- B) A separate host-to-interactive availability message, re-sent when it changes
- C) Both

**Decision**: A. WM-72 already decides at click time with a fallback, which A serves with no extra message; B adds state the interactive must track and can still be stale at click time. B can be added later as a new optional message without breaking A.

### RESOLVED: Judgment call: how the testbed exercises host-to-interactive messages
**Context**: The acceptance criteria ask the testbed to exercise every new message, but no host sends the new messages until AP-157.
**Options considered**:
- A) Testbed interactive controls plus a new example host page using the two managers
- B) Testbed interactive controls only, with jest covering the host side

**Decision**: B (Doug, 2026-12-03). Jira asks only that the testbed exercise every new message, and the host managers' and tour runner's jest tests cover the host side; an example host page (about 330 lines) serves no sprint goal.

### RESOLVED: Low confidence: plain text with bold as the only markup for step and reply text (R14)
**Context**: Hazbot's coach-marks bubble renders bold only and collapses newlines; AP's chat panel and ForeverLearning may want richer formatting (links, lists). Picking the narrow format means the backend flattens richer replies; a richer format means every interactive needs a Markdown renderer.
**Options considered**:
- A) Plain text with `**bold**` and `\n` only (as drafted)
- B) CommonMark, rendered as far as each interactive can
- C) Plain text plus an optional `format: "markdown"` field

**Decision**: A. Both surfaces that show this text today are plain: Hazbot's coach-marks bubble renders bold only, and the Activity Player's chat panel renders reply text without a Markdown renderer (activity-player `master` uses `markdown-to-jsx` only in `teacher-feedback/rubric.tsx`). A Markdown requirement would push a renderer into every interactive for no surface that uses it. A `format` field can be added later without breaking anyone (R4).

### RESOLVED: Low confidence: exactly one `aiReply` per interactive turn, with no pending or partial messages
**Context**: WM-72 shows a pending line in Hazbot's bubble, then the reply. The interactive can draw the pending line itself between `aiTurnStarted` and `aiReply`; streaming would need a different shape. ForeverLearning may answer a turn with more than one message.
**Options considered**:
- A) One final `aiReply` per turn (as drafted)
- B) Allow several `aiReply` messages per turn with a `final` flag

**Decision**: A. The interactive draws its own pending line between `aiTurnStarted` and `aiReply`, which is all WM-72 needs, and the Activity Player shows one assistant reply per turn today. If the tutor answers with several messages, the backend joins them. Several replies per turn can be added later as an optional field without breaking A.

### RESOLVED: Low confidence: whether `startAiTurn` must reject at once when not in an iframe or without `hostFeatures.aiConversation` (R9)
**Context**: `getFirebaseJwt` rejects when the host lacks the feature; other helpers post blindly. WM-72 needs a fast fallback outside an iframe and when AP offers no conversation; a blind post would leave Hazbot waiting for its own timeout.
**Options considered**:
- A) Resolve at once with `{error: "unavailable"}` (as drafted)
- B) Post anyway and leave the timeout to the interactive

**Decision**: A, applied to R9. It follows `getFirebaseJwt`, which checks `hostFeatures` before posting, and gives WM-72 its fallback outside an iframe and in hosts without the feature with no wait. The helper resolves rather than rejects, so every outcome arrives as one `IAiTurnStartedResponse` shape; it also takes an optional timeout so a host that advertises the feature but never answers still falls back.

### RESOLVED: `startAiTurn.targetId` names a guidance target, which R2 forbids
**Context**: LARA-235's Jira (2026-12-04) gives `startAiTurn` an optional `targetId` that "names one of the interactive's guidance targets when the turn came from one". R2, from the reviewed spec, says neither API's messages, types or helpers refer to the other's, so an interactive can use AI without guidance. The field is a plain string, so the types stay apart, but its meaning ties a turn to the guidance registry, and an interactive that does not declare guidance targets has no id to send. R17 and Message Shapes follow the Jira.
**Options considered**:
- A) Narrow R2 to types and helpers: the AI API may name a guidance target id as data, and an interactive that declares no guidance targets leaves `targetId` out.
- B) Keep R2 as written and describe `targetId` as an id of the interactive's choosing (the control the turn came from), which the host may match against guidance targets.

**Decision**: A, narrowed (Doug, 2026-12-04), then B for the field itself later that day: `targetId` is required and names the control the turn came from, which need not be a declared guidance target. ForeverLearning refuses an interactive-origin turn with no target, and since its Dec 4 evening fix accepts one that is not registered (API probe phase 7). R2 says the AI API never depends on guidance, and the host never needs guidance to handle a turn.

### RESOLVED: A per-step hook on the tour runner
**Context**: AP-157 reserves each tour step with ForeverLearning, rechecking the page visit, the state basis and the target, before showing it (AP-157's Jira, decision 3). The runner had no per-step hook: `onStep` was dropped on Dec 2 because no consumer needed it then.
**Options considered**:
- A) An optional async `beforeStep(step, position)` the runner awaits before each step; `false` fails the tour at that step.
- B) AP runs tutor tours step by step itself with `GuidanceManager.showStep`.
- C) AP reserves every step before starting the tour.

**Decision**: A (Doug, 2026-12-04; R32, R33). Additive; a runner without `beforeStep` behaves as before.

### RESOLVED: Whether `idle` carries a `runId`
**Context**: LARA-235's Jira wrote the run state as `{state, runId, endReason?}`, so `runId` was required on `idle` too, and WM-72 found no honest id to send before the first run or after one ends.
**Options considered**:
- A) A union: `{state: "idle"}`, or a running, paused or ended state with a required non-empty `runId`; `endReason` only on `ended`.
- B) Keep `runId` required on every state and let the interactive invent one for `idle`.

**Decision**: A (Doug, 2026-12-04, raised by WM-72). ForeverLearning needs a run id only on its event observation, which requires a completed run, and an id invented for `idle` would break its rule that the host reports honest state (R35, Message Shapes).

## Self-Review

Roles: senior engineer (protocol), host author (AP-157), interactive author (Wildfire, WM-72 to WM-74), QA engineer, security engineer, education researcher. Each finding below was checked against the code before it was written; all were fixed in place.

### Senior Engineer

#### RESOLVED: Host requests to an interactive that did not declare AI support would wait out their timeout
iframe-phone's endpoint calls a listener only if one exists for the type and otherwise ignores the message (`iframe-endpoint.js:78-79`), so `getAiContext` or `aiAction` posted to an interactive without the AI API would hang until the timeout. R25 now settles both as `unsupported` without posting, matching the guidance manager.

#### RESOLVED: Replies for interactives that reloaded, and late turn acknowledgments, had no defined handling
A reload sends a new `hello` (AP `iframe-runtime.tsx:180`), after which the old client and its turn ids are gone. R26 makes the host's reply call a no-op for a removed or reloaded interactive; R18 has the client ignore a `turnId` it was never given.

### Host author (AP-157)

#### RESOLVED: When an interactive may send its declarations was unstated
AP attaches listeners in its `initInteractive` callback before posting `initInteractive` (`iframe-runtime.tsx:188-189` and `:195-362`, then `:477`), so a declaration sent before the interactive receives `initInteractive` can arrive before any listener. R10 now says declarations follow `initInteractive`.

### Interactive author (WM-72)

#### RESOLVED: The turn error codes had no meanings
Hazbot falls back on some errors and might retry on others; the codes were listed without saying which. Message Shapes now defines each `AiTurnError`, with `refused` for a turn the host will not take right now, such as while its chat panel shows a failed turn awaiting recovery.

### Security Engineer

#### RESOLVED: Malformed or hostile payloads from an interactive went straight into the host's registry
`JobManager` passes request payloads through unchecked (`job-manager.ts`), and an interactive is another origin's page. R24 has the managers drop payloads that do not match the declared shapes, and Technical Notes records that labels, descriptions and context are untrusted data for whoever builds a prompt from them.

### Downstream consumer (AP-157, WM-72, WM-73, WM-74), review round 1

Read against the four stories' Jira text in `streams/foreverlearning-ap/sprint-32-stories.md`.

#### RESOLVED: Who limits the wait for a reply after a turn is accepted (WM-72)
WM-72 falls back "on an error or timeout", but the client helper's timeout covers only the acknowledgment, and nothing guarantees a host ever sends `aiReply`. R18 now says the host's `timeout` error is best effort and an interactive showing a pending state keeps its own limit.

#### RESOLVED: A step that waits on a control the student cannot use (WM-73)
WM-73 requires that "tour steps never wait on a click on a disabled control"; R12 left what counts as acting on the target to the interactive without saying what happens when it cannot be acted on. R12 now has the interactive draw a Next control instead.

#### RESOLVED: No status for a step the interactive takes down itself (WM-73)
WM-73: a tutor highlight "never shows at the same time as Hazbot's own coach marks (the newer one replaces the older)". When Hazbot's own tour replaces a shown host step, Wildfire has to report something, but R12 defines `dismissed` as "the student closed it" and `cannotShow` comes only instead of `shown`. Without a status the host's tour waits forever on that step. This changes the status contract other stories consume, so it is Doug's call.
- A) Widen `dismissed` to "closed without completing, by the student or by the interactive", with `reason` (for example `replaced`) set when the interactive closed it. Hosts treat both alike (end or cancel the tour). **Recommended:** no new value, and `reason` already exists.
- B) A new status `interrupted` with a reason.
- C) Leave it to the interactive to keep the host step and delay its own coach marks.

**Decision**: A (Doug, 2026-12-02). `dismissed` now means closed without completing, by the student or by the interactive, with `reason` set only when the interactive closed it (R12 and the `IGuidanceStepStatusMessage` comment). The host's response is the same either way, and the reason keeps the two apart in the step-status logs.

#### RESOLVED: A timed-out action leaves the student's confirmation up (WM-74)
WM-74 has the student confirm each change. The planned `AiManager` settles an action as `timeout` after 120 s and posts nothing, so Wildfire's confirmation prompt stays up; if the student confirms later, the change is applied while the tutor was told it timed out, and Wildfire's `aiActionResult` is ignored. Guidance has `endGuidanceStep` for the same situation; the AI API has nothing. Adding a message changes the contract, so it is Doug's call.
- A) A new host-to-interactive `cancelAiAction {hostRequestId}`, sent by the manager on timeout (and by a host call, for example when a newer turn supersedes the request); the interactive closes its prompt without applying and sends nothing. **Recommended:** mirrors `endGuidanceStep`, and a host can also withdraw a request for reasons other than time.
- B) A `timeoutMs` field on `aiAction`, so the interactive closes its own prompt when it passes.
- C) Leave it: document that a late result is ignored.

**Decision**: A (Doug, 2026-12-02). New host-to-interactive `cancelAiAction {hostRequestId}` (R19, R23, Message Shapes), sent by the AI manager on an action's timeout and by the host to withdraw a request; the interactive closes its prompt without applying and sends nothing. The client's action handler gets a cancellation it can watch, rather than a separate listener.

### API flexibility, review round 2

Checked against question-interactives (`master`: multiple choice, open response, drawing tool, and the side-by-side, carousel, scaffolded-question and wrapper containers), a dynamic interactive such as a Markov chain editor, an authored onboarding tour with no AI, and a page with several interactives. Names, fields and examples carry nothing Wildfire- or Hazbot-specific; targets, actions and context are declared by the interactive; the two APIs have separate flags and managers, so a host can offer either alone; unknown fields and messages are ignored (R4, iframe-phone); nothing names a tutor (R3).

#### RESOLVED: Target ids were required to be stable across reloads
An interactive whose controls are created by the student (nodes in a Markov chain editor, objects in a drawing) cannot keep their ids across reloads. The `IGuidanceTarget.id` comment now asks for stability while the control exists, and across reloads for fixed UI.

#### RESOLVED: Container interactives pass AP's `hostFeatures` to their children but relay none of the new messages
Question-interactives' container runtime spreads the parent's `initMessage`, including `hostFeatures`, into the child's (`helpers/src/components/iframe-runtime.tsx:186-189`) and relays a fixed list of messages (`:85-173`). A child would see `aiConversation` and wait out its timeout. R29 now tells container authors to relay the messages or strip the two flags, and Out of Scope records relaying as later work.

#### RESOLVED: Authored tours may want rich steps or a Back control
An onboarding tour often has images, and the coach-marks engine has `movePrevious` (`coachmarks/src/engine.tsx:99`). Both are recorded in Out of Scope as additive later changes: an optional field under R4, and a new status that this version's managers drop (R24) instead of misreading.

### Decision fidelity, review round 3

Checked against `streams/foreverlearning-ap/plan.md` ("FY27 Sprint 32"), `streams/ai-server/design.md` section 20, `streams/foreverlearning-ap/sprint-32-review.md` and ForeverLearning's answers in the stories. Consistent: two separate APIs, AP runs tours and each side draws its own steps, `{interactiveId, targetId}` with `ref_id`, registry reset per `hello`, actions declared with schemas, confirmation and assisted logging in the interactive, replies to the interactive's UI or the chat panel, highlights in replies routed through guidance, availability decided at click time (WM-72), prereleases on the build day and finals after the last consumer.

#### RESOLVED: Help buttons inside an interactive starting a tour drifted from the design
`design.md` section 20 lists "interactive help buttons" among the guidance API's callers ("onboarding tours..., help buttons inside an interactive" are its non-AI uses). This spec's Out of Scope excludes interactives starting a tour, and no message lets them. The story's acceptance criteria do not list it, so leaving it out keeps the story to its criteria, but it narrows a settled design.
- A) Keep it out of LARA-235 and record it in `design.md` as later work: an additive interactive-to-host `requestGuidanceTour {tourId}` once AP has authored tours to name. **Recommended:** AP has no authored tours yet for an id to name, and a help tour inside one interactive can already run locally, as Wildfire's does.
- B) Add `requestGuidanceTour {tourId}` now, with the host answering whether it started.

**Decision**: A (Doug, 2026-12-02). Out of LARA-235; `streams/ai-server/design.md` section 20 now records it as later work: an additive interactive-to-host `requestGuidanceTour {tourId}` once the Activity Player has authored tours for an id to name. Neither the Activity Player nor LARA has authored tours today.

### Host library scope (Doug, 2026-12-02)

#### RESOLVED: Where the tour runner lives
The spec had left tour sequencing to AP, reading the design's "AP runs the tour" as "the code lives in AP". The host library exists to hold code that every host would otherwise rewrite, and the sequencing (order, advance on `completed`, end on `dismissed` or a lost step, cancel, the active step taken down) is generic; only drawing the host's own steps is not.
- A) A tour runner in `interactive-api-host`, built on `GuidanceManager`, with a host-supplied drawer for host steps and steps for interactives without guidance. **Recommended.**
- B) Keep it in AP and move it into the library when a second host needs it.

**Decision**: A (Doug, 2026-12-02; on 2026-11-29 he had set the tour API apart from the AI API because tours have uses beyond AI, and LARA-235's Jira now names the runner). R31 to R33. AP still runs the tour in the design's sense: it decides which tours start and when, and draws its own steps. A throwaway build of the runner and the revised manager (tsc, `tslint-build.json`, and 12 jest tests against the mock phone, each of three mutations failing at least one test) confirmed the shape before it was written in.

### Code truth with fresh eyes, review round 4

A subagent given only the two specs and the repos re-checked about 45 file:line and behavior claims (including the dropped top-level `requestId`, by running the real `Client`, and the lint rule, by running tslint). Nine were wrong or imprecise and are corrected in place: the client union ends at `types.ts:207`; `interactive.id` is at `:70-73`; AP's `addInteractive` calls are `iframe-runtime.tsx:188-189` and its listeners `:195-362`; LARA-215 fixed the `FocusManager` listener clash before integration rather than after it hit AP; LARA-226 was about 60 lines per message; the beta publish scripts are `package.json:9` and `:12`. In the implementation spec, the mock phone precedent is `focus-manager.spec.ts`, the existing suites are 21 suites and 227 tests, and `api.ts` has to add the `inIframe` import. None changed a decision.

### Product manager (scope), review round 5

Read against the story's description, acceptance criteria and 3 points, and against the consumer stories' Jira text in `streams/foreverlearning-ap/sprint-32-stories.md`. Weighed and kept as serving the criteria or a recorded decision: the `finished` promise (the runner needs it), payload shape checks (R24, small and protects the registry the backend prompts from), `cancelAiAction` and the runner (Doug's decisions), and the container-interactive paragraph (one paragraph of docs that prevents a silent timeout). The example host page was later cut (Doug, 2026-12-03; R28).

#### RESOLVED: The plan's size against the story's 3 points
The step estimates add up to about 2,500 lines against a 3-point, one-day story.

**Decision**: No change (Doug, 2026-12-02): estimates are not the spec's concern, so the scope and the single `-pre.0` stand.

#### RESOLVED: The tour runner's `onStepNotShown` and `onStep` options go beyond what any consumer asks for
**Context**: R33's choice to skip a step that cannot be shown (`onStepNotShown: "skip"`) and the plan's `onStep` callback are asked for by no story: AP-157 needs tours that cross AP and its interactives, which the drawer covers, and logging step events is AP's (Out of Scope). A host already sees every step through its drawer and the manager's `onStepStatus`. Each is about five lines of code and a test or two, and either can be added later as an optional option without breaking anyone.
**Options considered**:
- A) Drop both: a step that cannot be shown ends the tour as failed, and R33 loses its skip clause.
- B) Keep both as planned.
- C) Drop `onStepNotShown`, keep `onStep`.

**Recommended:** A. Nothing needs them yet, and adding an option later is additive.

**Decision**: A (Doug, 2026-12-02). Both dropped: a step that cannot be shown ends the tour as failed (R33), and the runner has no per-step callback. Either can come back as an optional option without breaking anyone.

### Host author (AP-157), review round 5

#### RESOLVED: Early-reply buffering (R26) serves only an in-memory fake, and its `sendReply` result is wrong while any turn handler runs
**Context**: R26 holds a reply the host sends while a turn's handler is still running. The plan does it with one manager-wide count of running handlers: while any handler runs, `sendReply` for any id it does not know returns true and holds the reply. A throwaway test against the planned `AiManager` confirmed it: with one handler pending, `sendReply("no-such-turn")` returned true; after the handler returned, the same call returned false, and no `aiReply` was posted. A handler that never settles keeps the count above zero, so every later unknown reply is held. Only a transport that answers inside the send needs this: AP's `DebugTransport.sendUserMessage` (activity-player `transport.ts:155`) emits its reply after one microtask, while `FirestoreTransport`'s reply arrives through a snapshot listener after the backend answers, long after the handler returned its turn id.
**Options considered**:
- A) Keep the plan's buffering and document `sendReply`'s result as "sent or held".
- B) The manager makes the turn id (as it makes `stepId` and `hostRequestId`) and passes it to the handler, which returns acceptance or an error; a reply for a turn whose handler is still running is held for that turn alone. Changes `AiTurnHandler` and `AiTurnDecision`, which AP-157 uses; the wire is unchanged.
- C) Drop the buffering: R26 says hosts send a turn's reply after its handler returns, `sendReply` before then returns false and posts nothing, and AP's fake assistant defers its reply by a task.

**Recommended:** C. Only a test fake answers inside the send, deferring there is one line, and C removes the shared state, about 25 lines and two tests. B is the choice if hosts should be protected from this ordering mistake.

**Decision**: C (Doug, 2026-12-02). No buffering: R26 has hosts send a reply after the turn's handler returns, and `sendReply` before then returns false. AP-157's fake assistant defers its reply by a task. This replaces the early-reply holding added at the first cross-reference.

### Senior engineer, review round 5

#### RESOLVED: Message Shapes' host-side outcomes listed `unsupported` for steps only
R25 and the planned `AiManager.requestContext` and `requestAction` also settle context and action requests as `unsupported` when the interactive lacks `supportedFeatures.aiConversation`. The sentence under Message Shapes now names steps, context requests and action requests, each against its own flag. Host-side wording only; no wire shape changed.

#### RESOLVED: Removing an interactive left its declarations in the host's registry without a notification
Found in the implementation review (implementation.md, review round 5); R22 now says the change notifications include the emptied declarations on removal as well as on reload.

#### RESOLVED: One interactive could settle another's pending request
Found in the implementation review (implementation.md, review round 5); R23 now says a response settles only a request made to the interactive that sent it.

#### RESOLVED: Canceling a tour waited on the host's drawer
Found in the implementation review (implementation.md, review round 5); R33 now says canceling resolves the tour without waiting for the drawer.

### Fresh-eyes code check, review round 6

#### RESOLVED: R26 promised `sendReply` works once the handler returns
A synchronous handler that returned `{turnId}` and replied one microtask later got `false` from `sendReply` and no `aiReply` (attack test against the planned `AiManager`): the manager registers the turn only after awaiting the handler's result. R26 now says a reply waits for `aiTurnStarted` and a transport that answers within the send defers to a later task (`setTimeout`), which the same test showed posting once after `aiTurnStarted`. No code change; the implementation's `sendReply` comment and reply test say the same.

### Interactive author and senior engineer, review round 7

#### RESOLVED: `JsonObject` rejects interface-typed values
**Context**: Message Shapes types context, action parameters and schemas as `JsonObject = Record<string, unknown>`. TypeScript gives interfaces no implicit index signature, so `setAiContext(ctx)` with `ctx` typed by an interface fails to compile ("Index signature for type 'string' is missing", checked with tsc 4.4), as does a parameter schema typed by an interface. Wildfire types its settings as interfaces (`ISimulationConfig` in `src/config.ts`), so WM-72 and WM-74 would need `{...ctx}` or a cast at each call. `Record<string, any>` accepts interfaces, is the file's precedent for free-form content (`ICustomMessageOptions`, `IJobInfo.request`), and is assignable to `Record<string, unknown>`, so code written against the current shape still compiles. The wire is unchanged either way; this changes a Message Shapes type, so it is not fixed in place. Affects WM-72 and WM-74 (call sites), and AP-157 only in its typings (compatible either way); WM-73 and REPORT-216 are unaffected.
**Options considered**:
- A) Keep `Record<string, unknown>` and have the host guide and the helpers' comments say an interface-typed value is passed as `{...value}`.
- B) `JsonObject = Record<string, any>` everywhere.
- C) `JsonObject = Record<string, any>` for what the interactive supplies (context and declarations), and `IAiActionRequest.parameters: Record<string, unknown>`, so the tutor-supplied values an interactive must validate (R19) still have to be narrowed before use.

**Recommended:** C. It removes the cast where the interactive supplies its own data and keeps the type check where untrusted data reaches the interactive.

**Decision**: C (Doug). `JsonObject` is `Record<string, any>`, used for context, declarations and the parameter schema; `IAiActionRequest.parameters` is `Record<string, unknown>`. Checked with tsc: an interface-typed context compiles, and reading a request's parameter without narrowing does not. WM-72, WM-74 and AP-157 were told on the stream channel.

### Cross-spec, WM-72 and WM-73

#### RESOLVED: A step the interactive holds before drawing it timed out
WM-73 holds a guidance step that arrives while Hazbot's chat bubble is open (a tutor reply with a highlight) and draws it once the bubble closes. With only `shown` and `cannotShow` to answer, the host's 5 s step timeout ended the held step with `endGuidanceStep` and failed any tour it was in.
**Decision**: Doug approved a new non-final status, `waiting` (R12): it stops the step's timeout (R23, R31), comes at most once and only before `shown`, and the tour runner treats the step as still in progress (R33). An addition, so nothing existing changes. The planned manager, pending-request helper and runner were assembled with it and checked with throwaway jest tests (`tsc` and `tslint-build.json` clean); removing the timer stop or the after-`shown` guard each fails a test.

