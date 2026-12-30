# Building a Host for LARA Interactives

This document describes how to build a **host** — an environment that embeds and
runs LARA/AP "interactives." It is written for engineers integrating interactives
into their own platform, **whether or not they use the
`@concord-consortium/interactive-api-host` library.** The library is an optional
convenience; the actual contract between a host and an interactive is a small
`postMessage` protocol, and you can implement it directly.

If instead you are *building an interactive* (the thing that runs inside the
iframe), see the client library `@concord-consortium/lara-interactive-api`.

---

## 1. The mental model

An **interactive** is a web page (its own URL) that a host loads inside an
`<iframe>`. The host and the interactive never share a JavaScript context — they
communicate only by `postMessage`. On top of raw `postMessage`, both sides use
[**iframe-phone**](https://github.com/concord-consortium/iframe-phone), a tiny
library that provides:

- a **handshake** so each side knows the other is ready, and
- a simple **named-message** API: `phone.post(type, payload)` and
  `phone.addListener(type, handler)`.

```
┌─────────────────────── Host (your platform) ───────────────────────┐
│                                                                     │
│   iframe-phone ParentEndpoint                                       │
│        │  post("initInteractive", …)      ── student config ──▶     │
│        │  addListener("interactiveState") ◀── student work ───      │
│        │  addListener("height")           ◀── iframe sizing ──      │
│        ▼                                                            │
│   ┌────────────────── <iframe src="…interactive…"> ─────────────┐   │
│   │   iframe-phone IFrameEndpoint (the interactive)             │   │
│   └────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────┘
```

The full set of message names and their payload types is defined in one file,
which is the **authoritative protocol specification**:
[`interactive-api-shared/types.ts`](../interactive-api-shared/types.ts) (published
inside both npm packages). Everything below references types from that file.

---

## 2. The minimal host

A host that can load an interactive, hand it a student's saved work, and receive
updated work needs only **three** messages:

| Direction | Message | Purpose |
|-----------|---------|---------|
| host → interactive | `initInteractive` | Configure the interactive (mode, authored state, saved student state, host features…). Sent after each handshake (once per page load of the interactive). |
| interactive → host | `interactiveState` | The student's current work. The interactive posts this whenever its state changes. Persist it. |
| interactive → host | `height` | Desired iframe height in px. Resize the iframe to avoid inner scrollbars. |

```ts
import iframePhone from "iframe-phone";
import {
  IRuntimeInitInteractive
} from "@concord-consortium/interactive-api-host"; // or lara-interactive-api — same types

const iframe = document.querySelector<HTMLIFrameElement>("#interactive")!;
iframe.src = "https://example.com/some-interactive/";

// The callback fires AFTER the handshake completes — this is when to send initInteractive.
const phone = new iframePhone.ParentEndpoint(iframe, () => {
  const init: IRuntimeInitInteractive = {
    version: 1,
    mode: "runtime",
    error: null,
    hostFeatures: {},                 // advertise optional capabilities here (see §6)
    authoredState: savedAuthoredState, // how the interactive was configured by an author
    interactiveState: savedStudentState, // previously saved student work, or null
    globalInteractiveState: null,
    interactiveStateUrl: "",
    collaboratorUrls: null,
    classInfoUrl: "",
    interactive: { id: "interactive-1", name: "" },
    authInfo: { provider: "", loggedIn: false, email: "" }, // no auth wired up in this minimal host
    linkedInteractives: [],
    themeInfo: { colors: { colorA: "", colorB: "" } },
    accessibility: { fontSize: "normal", fontSizeInPx: 16, fontType: "normal", fontFamilyForType: "" },
    mediaLibrary: { enabled: false, items: [] },
    objectStorageConfig: {},
  };
  phone.post("initInteractive", init);
});

phone.addListener("interactiveState", (state: unknown) => {
  persistStudentWork(state);          // save to your backend
});

phone.addListener("height", (height: number | string) => {
  // Some interactives send height as a string; coerce before using it.
  const px = typeof height === "string" ? parseInt(height, 10) : height;
  iframe.style.height = `${px}px`;
});
```

That is a complete, working host. Everything else in this document is optional and
adds features on top of this core.

> **Reference implementation:** Activity Player's
> [`iframe-runtime.tsx`](https://github.com/concord-consortium/activity-player/blob/master/src/components/activity-page/managed-interactive/iframe-runtime.tsx)
> is a production host built exactly this way — a hand-written `ParentEndpoint`
> plus a set of `addListener`/`post` calls. It's the best end-to-end example.

---

## 3. `initInteractive` modes

`initInteractive` is a discriminated union on `mode` — the same interactive URL is
reused for several purposes, and the host picks the mode:

| Mode | Type | When the host uses it |
|------|------|-----------------------|
| `runtime` | `IRuntimeInitInteractive` | A student is doing the activity. The common case. |
| `authoring` | `IAuthoringInitInteractive` | An author is configuring the interactive; the interactive edits its **authored state**. |
| `report` | `IReportInitInteractive` | Read-only display of a student's answer in a report. |
| `reportItem` | `IReportItemInitInteractive` | The interactive renders a compact/full answer summary for a report grid. |

For a first integration you typically implement `runtime` (and later `report` if
you show student work back to teachers). See the four interfaces at the top of
[`types.ts`](../interactive-api-shared/types.ts) for the exact per-mode fields.

---

## 4. Saving and loading student work

- **Loading:** put the previously saved state into `initInteractive.interactiveState`
  (or `null` for a fresh start).
- **Autosave:** the interactive posts `interactiveState` whenever its state changes;
  persist each one.
- **Final save on unload:** before you tear down the iframe (page navigation, etc.),
  ask for the latest state and wait for it:

  ```ts
  // host → interactive: "give me your final state"
  phone.post("getInteractiveState", { unloading: true }); // IGetInteractiveState
  // interactive → host: one more "interactiveState" message follows — persist it before unmounting.
  ```

  The interactive also uses `supportedFeatures.interactiveState` to tell you whether
  it saves state at all (see §6).

---

## 5. The full message catalog

These are all the message names in the runtime protocol. Implement only the ones
whose features you want; interactives degrade gracefully when a host ignores a
message. Names come from `IRuntimeClientMessage` / `IRuntimeServerMessage` in
[`types.ts`](../interactive-api-shared/types.ts).

### Interactive → host (you add a listener)

| Message | Feature |
|---------|---------|
| `interactiveState` | Student work (save it). |
| `height` | Requested iframe height. |
| `supportedFeatures` | Interactive advertises what it supports (aspect ratio, whether it saves state, custom-message handling, focus protocol, question gating, `guidance`, `aiConversation`). |
| `hint` | Text hint to surface in host chrome. |
| `navigation` | Request to enable/disable forward navigation, show a message. |
| `unlockQuestions` | The questions this interactive gates can be unlocked. May arrive at startup and more than once; treat it as idempotent and do not persist it. `restored: true` means the unlock came from saved state, so show no "now unlocked" feedback. Lock questions only behind interactives whose `supportedFeatures` declared `questionGating`, and advertise support with `hostFeatures.questionGating`. |
| `setDirtyState` | Interactive has unsaved changes (block navigation, show "saving…"). |
| `getAuthInfo` | Request current user's auth info → respond with `authInfo`. |
| `getFirebaseJWT` | Request a Firebase JWT for a named app → respond with `firebaseJWT`. |
| `getAttachmentUrl` | Request a signed URL to read/write a large attachment → respond with `attachmentUrl`. |
| `showModal` / `closeModal` | Request the host to open/close a dialog, lightbox, or alert. |
| `createChannel` / `publish` / `subscribe` / `unsubscribe` | Pub/Sub between interactives (see §6). |
| `createJob` / `cancelJob` | Long-running async work (see §6). |
| `focusExit` | Accessibility focus protocol — focus is leaving the iframe. |
| `getInteractiveSnapshot` | Request a snapshot image URL of another interactive. |
| `getLibraryInteractiveList` | Request the list of available library interactives. |
| `addLinkedInteractiveStateListener` / `removeLinkedInteractiveStateListener` | Observe another interactive's state (linked interactives). |
| `authoredState` | (authoring mode) updated authored state to save. |
| `authoringCustomReportFields` / `runtimeCustomReportValues` | Custom report field definitions/values. |
| `decoratedContentEvent` | Glossary/text-decoration event (pairs with host→interactive `decorateContent`). |
| `log` | A logging event to forward to your analytics. |
| `guidanceTargets` | Guidance: the full list of controls a step may point at, each with an id, a label and whether it is visible now. Replaces the previous list. |
| `guidanceStepStatus` | Guidance: a step's status, keyed by the `stepId` you sent: `waiting` (accepted, drawn later), `shown`, `completed`, `dismissed` (with a reason when the interactive closed it itself, e.g. `replaced`), or `cannotShow` with a reason. |
| `aiActions` | AI: the actions the tutor may ask for, each with a name, a label, a JSON Schema for its parameters and optionally a `kind`. Replaces the previous list. |
| `aiContext` | AI: the interactive's context, optionally with its run state; pushed when it changes, or the answer to `getAiContext` (then it carries your `hostRequestId`). |
| `startAiTurn` | AI: the student asked something from inside the interactive. Carries a numeric `requestId`, optional text (absent or empty when there is no learner text, as for a help button), the `targetId` of the control it came from, `replyTo` (`interactive` or `chat`) and optional `context`, which also replaces the pushed context; answer with `aiTurnStarted`. |
| `aiReplyStatus` | AI: after an `aiReply` with text, whether the student was shown it. |
| `aiActionResult` | AI: the answer to `aiAction`, keyed by your `hostRequestId`: `applied` with the changes made, `declined`, `refused` or `failed`. It may carry the interactive's `changeId`, and `confirmationId` when its confirmation opened. On a status other than `applied`, `changes` lists what the confirmation showed (or would have shown). |

### Host → interactive (you `post`)

| Message | Feature |
|---------|---------|
| `initInteractive` | Initial configuration (§2–3). |
| `getInteractiveState` | Ask for latest state, e.g. on unload (§4). |
| `authInfo` | Response to `getAuthInfo`. |
| `firebaseJWT` | Response to `getFirebaseJWT`. |
| `attachmentUrl` | Response to `getAttachmentUrl`. |
| `closedModal` | Acknowledgement that a modal the interactive opened has been closed. |
| `pubSubMessage` / `pubSubChannelInfo` | Pub/Sub delivery. |
| `jobCreated` / `jobInfo` | Job lifecycle updates. |
| `focusEnter` | Accessibility focus protocol — focus is entering the iframe. |
| `linkedInteractiveState` | Delivery of an observed interactive's state. |
| `interactiveSnapshot` | Response to `getInteractiveSnapshot`. |
| `libraryInteractiveList` | Response to `getLibraryInteractiveList`. |
| `decorateContent` | Glossary/text-decoration instructions (pairs with interactive→host `decoratedContentEvent`). |
| `contextMembership` | Class/group membership info for the current context. |
| `customMessage` | Bi-directional app-specific messages (both sides can send). |
| `showGuidanceStep` | Guidance: draw a step pointing at one of the interactive's targets, keyed by a `stepId` you generate; answered by `guidanceStepStatus`. |
| `endGuidanceStep` | Guidance: take a step down (it was replaced, timed out, or its tour was canceled); the interactive reports no status. |
| `getAiContext` | AI: ask for a context snapshot, keyed by a `hostRequestId`; answered by `aiContext`. |
| `aiTurnStarted` | AI: the answer to `startAiTurn`, carrying its `requestId` and either a `turnId` or an error (`unavailable`, `refused`, `failed`). |
| `aiReply` | AI: the reply to a turn started with `replyTo: "interactive"`, keyed by `turnId`: text, `noReply` (the tutor stayed silent), or an error (`failed`, `timeout`). |
| `aiAction` | AI: ask the interactive to apply one of its declared actions, keyed by a `hostRequestId`; answered by `aiActionResult`. It may carry the tutor's `label` for the interactive's confirmation. |
| `cancelAiAction` | AI: withdraw a pending `aiAction`, keyed by its `hostRequestId`; the interactive closes any confirmation and applies nothing, and still sends its `aiActionResult`: `applied` if it had already made the change, otherwise what happened, with `confirmationId` when its confirmation had opened. |

Each message's payload has a named interface in `types.ts` (e.g. `IHintRequest`,
`IShowModal`, `IAttachmentUrlRequest`, `IJobInfo`). Requests the interactive starts are
correlated by a numeric `requestId` (`IBaseRequestResponse`); for those you start, see
below.

### Host-initiated requests

The client library routes every incoming message that carries a top-level `requestId`
to the listener waiting on that id, so a request that starts on the host side cannot
use `requestId`: the interactive would drop it. Requests you start (`getAiContext`,
`aiAction`) carry their correlation id in the payload as `hostRequestId`, and a
guidance step uses its `stepId`. The interactive echoes it in its answer.

Send them only to interactives whose `supportedFeatures` declared the API, and only
when you advertise it in `hostFeatures`. An interactive may answer late or not at all,
so give up if the first answer does not arrive in time (for a step, its first status).
Once a step is `shown` or `waiting`, no timeout applies, since the student may take as
long as they like. Your own answers (`aiTurnStarted`, `aiReply`) may arrive at any
time, and interactives must not assume that an answer to anything they send arrives.
Answer every `startAiTurn` with exactly one `aiTurnStarted`, and each turn accepted
with `replyTo: "interactive"` with exactly one `aiReply`, never before its
`aiTurnStarted`. Withdraw a pending `aiAction` with `cancelAiAction` (the `AiManager`
does this itself when an action times out), and end a guidance step with
`endGuidanceStep`. With the library, call `AiManager.cancelAction()` and
`GuidanceManager.endStep()` rather than posting these yourself, so the managers settle
the request.

---

## 6. Optional feature subsystems (and where the library helps)

The core in §2 needs no library. These richer features involve real bookkeeping
(request/response correlation, backend calls, listener maps), and that is exactly
what `@concord-consortium/interactive-api-host` provides — you can adopt it
piecemeal. Activity Player uses these managers while still driving the core loop
by hand.

| Feature | Do it yourself | Or use from the library |
|---------|----------------|-------------------------|
| **Capability advertising** | Set fields on `initInteractive.hostFeatures` (`IHostFeatures`) so the interactive knows what you support (e.g. `modal`, `getFirebaseJwt`, `questionGating`, `aiConversation`, `guidance`). | None |
| **Attachments** (large blobs via signed URLs, e.g. S3) | Handle `getAttachmentUrl`, generate a signed URL, reply `attachmentUrl`. | `initializeAttachmentsManager`, `handleGetAttachmentUrl`, `IAttachmentsManagerInitOptions`, `IReadableAttachmentInfo`. Pages that stay open longer than the token-service JWT lives (an hour for portal-issued tokens) should pass `getTokenServiceFirestoreJWT` so the manager can get a current token. |
| **Pub/Sub** (interactives talking to each other) | Track channels/subscriptions and relay `publish`→`pubSubMessage`. | `PubSubManager`. |
| **Jobs** (long-running async tasks) | Handle `createJob`/`cancelJob`, push `jobInfo` updates. | `JobManager` + implement the `IJobExecutor` interface (see AP's `firebase-job-executor.ts`). |
| **Accessibility focus** (keyboard focus crossing the iframe boundary) | Exchange `focusEnter`/`focusExit`. | `FocusManager`, `FocusTransport`. |
| **Guidance** (targets, highlights and tours inside interactives) | Track each interactive's `guidanceTargets`, post `showGuidanceStep`, follow its `guidanceStepStatus`, and post `endGuidanceStep` when you replace or time out a step. | `GuidanceManager` for single steps (`showStep` returns the step's `stepId`, a `result` promise for whether it was shown and a `finished` promise for how it ended; `endStep` takes it down), and `GuidanceTourRunner` for tours across your UI and several interactives. Advertise `hostFeatures.guidance`, and show steps only in interactives whose `supportedFeatures` set `guidance`: forward that flag with `setSupported()` from your own `supportedFeatures` listener, since iframe-phone keeps one listener per message. Call `addInteractive` on each `hello` (see below). Pass `onTargetsChange` and `onStepStatus` to follow targets and step statuses (`onTargetsChange` is called with `[]` when an interactive that had declared targets reloads or is removed). |
| **AI conversation** (context, turns, replies and actions) | Track `aiActions` and `aiContext`, answer `startAiTurn` with `aiTurnStarted`, send `aiReply` for each turn with `replyTo: "interactive"` and read its `aiReplyStatus`, pair `aiAction` with `aiActionResult` by `hostRequestId`, and send `cancelAiAction` to withdraw one. | `AiManager`: pass `onTurnRequest` to decide where a turn goes and return its `turnId` or an error (without `onTurnRequest`, every turn is answered `unavailable`), then call `sendReply` for turns with `replyTo: "interactive"`. Ask with `requestContext` and `requestAction`, and withdraw an action with `cancelAction`. Pass `onActionsChange`, `onContextChange`, `onRunChange` and `onReplyStatus` to follow declarations, run state and reply reports, and `onLateActionResult` to hear the result of an action you withdrew (the first three are called with `[]` or `undefined` when an interactive that had reported them reloads or is removed). `sendReply` returns false until the manager has posted `aiTurnStarted`, a few microtasks after your handler returns, so send a reply only after your handler has returned: one already in hand goes from a task scheduled as the handler returns (for example `setTimeout`), never one that can run while an async handler is still awaiting. Advertise `hostFeatures.aiConversation`, forward `supportedFeatures.aiConversation` with `setSupported()`, and call `addInteractive` on each `hello` (see below). `hostFeatures.aiConversation` means you speak these messages; whether a tutor is available is answered per turn (`aiTurnStarted` with `error: "unavailable"`). |
| **Modals / lightboxes / alerts** | Handle `showModal`/`closeModal` and render host chrome. | None (host UI concern) |

Advertise support via `supportedFeatures` (from the interactive) and `hostFeatures`
(from you) so both sides negotiate features rather than assuming them.

**Registering interactives with the managers.** Call `GuidanceManager.addInteractive` and
`AiManager.addInteractive` in your `ParentEndpoint` connect callback (§2), which runs
again whenever the interactive reloads its page (each iframe-phone `hello`). A second
call for the same id means the interactive reloaded: the manager resets it and settles
anything pending for it, and stops listening to the old phone if the call passes a new one.

**Container interactives.** An interactive that embeds others (question-interactives'
side-by-side, carousel, scaffolded question and full-screen wrapper) is the host its
children see: a child gets whatever `hostFeatures` the container passes down. A
container that does not relay the guidance and AI messages must remove
`aiConversation` and `guidance` from its child's `initInteractive`, or the child will
send messages nobody answers.

**Note the casing:** the message is `getFirebaseJWT`, but the `IHostFeatures` field
advertising support for it is `getFirebaseJwt` (as are the payload types
`IGetFirebaseJwtRequest`/`Response`). This is a historical quirk of the API, not a
typo — the identifiers genuinely differ.

---

## 7. Guidance and AI messages

Two separate APIs, added together: **guidance** (an interactive declares the controls a
step may point at, and draws and reports steps the host shows in it) and **AI** (an
interactive declares actions, supplies context, starts turns, receives replies and
carries out actions). An interactive can use either without the other; the AI API never
depends on guidance, and tours work with no AI at all. Neither API names any tutor or
backend: a backend maps its own reply format onto these messages before they reach the
host. Interactives and hosts that use neither behave exactly as before.

### Message Shapes

"I to H" is interactive to host, "H to I" host to interactive. Each payload is the named
interface in [`types.ts`](../interactive-api-shared/types.ts), which gives every field
and its meaning. All payloads are objects, so fields can be added later, and both sides
ignore fields they do not know.

Capability flags: `IHostFeatures` has `aiConversation` and `guidance`, each
`{version: "1.0.0"}` when the host handles that API's messages; `ISupportedFeatures` has
`aiConversation` and `guidance` booleans. `guidance: true` means the interactive draws
steps that point inside it; `aiConversation: true` means it answers `getAiContext` and,
if it declared actions, `aiAction`.

**Guidance API**

| Message | Direction | Payload | Pairing |
|---|---|---|---|
| `guidanceTargets` | I to H | `IGuidanceTargetsMessage` | One-way; replaces the previous list |
| `showGuidanceStep` | H to I | `IShowGuidanceStepMessage` | Request; answered by `guidanceStepStatus` with the same `stepId` (optionally `waiting`, then `shown` and a final status, or `cannotShow`) |
| `guidanceStepStatus` | I to H | `IGuidanceStepStatusMessage` | Response and later events for a `stepId` |
| `endGuidanceStep` | H to I | `IEndGuidanceStepMessage` | One-way; no status follows |

**AI API**

| Message | Direction | Payload | Pairing |
|---|---|---|---|
| `aiActions` | I to H | `IAiActionsMessage` | One-way; replaces the previous list (an empty list withdraws all actions) |
| `aiContext` | I to H | `IAiContextMessage` | One-way push, or the answer to `getAiContext` when `hostRequestId` is set; each replaces the previous context |
| `getAiContext` | H to I | `IGetAiContextMessage` | Request; answered by `aiContext` with the same `hostRequestId` |
| `startAiTurn` | I to H | `IStartAiTurnRequest` | Request (numeric `requestId`); answered by exactly one `aiTurnStarted` |
| `aiTurnStarted` | H to I | `IAiTurnStartedResponse` | Answer to `startAiTurn` (same `requestId`) |
| `aiReply` | H to I | `IAiReplyMessage` | Exactly one per turn accepted with `replyTo: "interactive"`, after `aiTurnStarted`, matched by `turnId` |
| `aiReplyStatus` | I to H | `IAiReplyStatusMessage` | One-way; after an `aiReply` that carried text, whether the student was shown it |
| `aiAction` | H to I | `IAiActionRequest` | Request; answered by `aiActionResult` with the same `hostRequestId` |
| `aiActionResult` | I to H | `IAiActionResultMessage` | Answer to `aiAction` |
| `cancelAiAction` | H to I | `ICancelAiActionMessage` | One-way; withdraws a pending `aiAction`, whose result still follows |

Host-side outcomes, returned by the library's managers and never sent on the wire: a
step, context request or action request that gets no answer settles as `timeout`; one
whose interactive reloaded or was removed as `gone`; one for an interactive without the
matching `supportedFeatures` flag as `unsupported`, without being posted; a step the
host ended or replaced before it was shown as `ended`; an action the host withdrew as
`canceled`; one the manager could not send at all (the phone's `post` threw, for
example for content that cannot be cloned) as `sendFailed`, without waiting for a
timeout. The result of an action withdrawn before it answered settles nothing more:
the `AiManager` passes it to `onLateActionResult`. A step naming a target the interactive has not declared settles as
`cannotShow` with reason `unknownTarget`, and an action it has not declared as `refused`
with reason `undeclared`, neither of them posted.

**Rules both sides follow.**

- **Declarations.** An interactive sends `guidanceTargets`, `aiActions` and any pushed
  `aiContext` after it receives `initInteractive`, since the host attaches its
  listeners before sending it, and sends each again whenever it changes (a target's
  visibility, its actions). Each is the full list or context, never a delta. Target
  ids and action names are unique within the interactive; the host addresses a target
  as `{interactiveId, targetId}`, with `interactiveId` the id from
  `initInteractive.interactive.id`.
- **Text.** Step `title` and `text`, and reply `text`, are plain text in which
  `**bold**` is the only markup; line breaks are `\n`. An interactive that cannot
  render bold shows the text without the asterisks.
- **Step statuses.** A step gets at most one of `completed`, `dismissed` and
  `cannotShow`, after which it is finished. `shown` comes first and at most once.
  `waiting` (accepted, but the interactive's own UI has to close before it can draw
  the step) comes at most once and before `shown`, and is followed by `shown`,
  `cannotShow` or `dismissed`. `dismissed` carries a `reason` only when the
  interactive closed the step itself (for example `replaced`). Both finish the
  step, but in a tour only `completed` advances to the next step; `dismissed` ends
  the tour. A `targetAction` step whose target cannot be
  acted on right now gets a Next control instead. The host shows at most one step per
  interactive at a time. The guidance manager drops a repeated `shown` and a `waiting`
  after `waiting` or `shown`, reports a `cannotShow` after `shown` as `dismissed`, and
  treats a `completed` or `dismissed` that arrives without `shown` as shown.
- **Availability.** `hostFeatures.aiConversation` says the host speaks the AI
  messages, not that a tutor is available now: that is answered per turn, with
  `aiTurnStarted` carrying `error: "unavailable"`. The client's `startAiTurn` resolves
  `unavailable` without posting when it is not in an iframe, when the mode is not
  `runtime`, or when the host does not advertise `aiConversation`, and after its own
  timeout. Declarations and answers are posted regardless.
- **Turns and replies.** `startAiTurn` requires a `targetId` naming the control the
  turn came from; it need not be a declared guidance target. A reply may be text, a
  silent `noReply` (the tutor may stay silent on any turn) or an error. The client
  ignores an `aiReply` for a turn it was never given a `turnId` for, such as one it
  timed out on. Answer `startAiTurn` within the client's `startAiTurn` timeout (10
  seconds unless the interactive sets another): an answer after it reaches an
  interactive that has already fallen back, which then ignores the turn's reply and
  reports no `aiReplyStatus` for it. The host's reply `timeout` is best effort: an
  interactive that shows a pending state keeps its own limit and falls back when it
  passes. With
  `replyTo: "chat"` the reply shows in the host's chat panel and no `aiReply` is sent.
- **Highlights from the tutor** reach interactives through the guidance messages only;
  the AI API never carries targets, steps or tours.
- **Actions.** Confirming with the student, validating the parameters against the
  declared schema, and logging assisted changes are the interactive's job; the library
  does not validate parameters. After `cancelAiAction` the interactive closes any
  confirmation, applies nothing, and still sends its result: `applied` if it had
  already made the change, since that cannot be taken back, otherwise what happened,
  with its `confirmationId` when the confirmation had opened. A result the student
  gave just as the host withdrew the request can arrive after the cancel too. An
  interactive on `lara-interactive-api` 1.16.0 or earlier sends only `applied` after a
  cancel. An `applied` result names what changed in `changes` when it can, but may
  leave it out (for example when the details cannot be sent). So `canceled` and
  `timeout` do not by themselves mean nothing changed: pass `onLateActionResult` to
  hear these results. It hears only results that arrive before the interactive reloads
  or is removed, so it is not a record of every change.
- **Setting changes.** A declaration may carry `kind`, `setting` or `command`, so a
  host can tell an interactive's settings from its other actions. A request may carry
  `label`, the tutor's question for the confirmation. A result may carry `changeId`,
  the interactive's id for the attempt, and `confirmationId`, the id of the
  confirmation the student last saw, which is present only when a confirmation opened:
  from an interactive that sends `confirmationId`, a result without it was never shown
  to the student, unless it is a `failed` result for a handler that threw, which the
  client sends without ids. On a result that is not `applied`, `changes` lists what
  the confirmation showed (or would have shown), so a host can record the change that
  was attempted. All four are optional, and an interactive or host that leaves them
  out behaves as before.
- **Run state.** An interactive with simulation runs reports `run` on `aiContext`
  whenever its run changes: `{state: "idle"}`, or `running`, `paused` or `ended` with
  a non-empty `runId` (`ended` may add `endReason`). The host keeps the latest
  reported `run` until the interactive reloads or is removed (a push without `run`
  leaves it as it was) and reads run state only from it, never from the interactive's
  logs, which cannot tell a new run from a resume.
- **Untrusted text.** Target labels, action names and descriptions, parameter schemas,
  context and a result's ids come from the interactive's page. The managers check only
  their shape and drop a malformed message without notifying you; a backend that puts
  them in a prompt treats them as untrusted data, as it does student text. A request's
  `label` comes from the tutor; an interactive shows it as text, never as markup.
- **Managers' data is read-only.** The targets, actions, context and run state the
  managers return or pass to callbacks are the ones they store and check requests
  against, and the tour runner reads each step when it shows it. Treat them as
  read-only, and do not change a tour's steps while it runs.

### Tour runner

`GuidanceTourRunner.start()` takes a tour as a `tourId` and a list of steps, each a
step's fields (`targetId`, `title`, `text`, `advance`) plus an optional
`interactiveId`: a step with one points at that interactive's target, and one without
points at your own UI. The runner fills each step's tour position, shows one step at a
time through the `GuidanceManager`, advances when a step completes, and resolves how
the tour ended: `completed`, `dismissed` (with its reason), `canceled` (by `cancel()`
or a new tour), or `failed` with the step's outcome: `cannotShow`, `timeout`, `gone`,
`unsupported`, `sendFailed`, `ended` when another caller replaced or ended the step, or
`notPermitted` when `beforeStep` returns or resolves `false`, throws, or rejects. Every
outcome except `completed` carries the step's `index`, and `start()` always resolves,
never rejects.

- **One tour at a time.** Starting a tour cancels the one running.
- **Waiting steps.** A step reported `waiting` is still in progress: the runner neither
  advances nor fails the tour until it ends. No timeout applies once a step is `shown`
  or `waiting`, since a student may take as long as they like.
- **`beforeStep(step, position)`**, optional and awaited before each step, lets you
  check or reserve the step first. A tour canceled while it is pending resolves as
  canceled at once and shows nothing.
- **`showHostStep`** draws your own steps, and steps in interactives without guidance:
  it draws the step and returns `{finished, end}` (`IHostGuidanceStep`). Without one,
  such a step fails the tour as `unsupported`, as it does when the drawer throws or
  its `finished` rejects.
- **Canceling** takes the current step down (`endGuidanceStep`, or the drawer's `end`)
  and resolves the tour as canceled without waiting for the step to report it
  finished.

The format is the library's own: whatever your tour sources are (authored tours, a
tutor's reply), map them onto it.

### Not included

- Tours started by an interactive itself (a help button that opens a tour across the
  host's UI). A help button starts an AI turn, or runs its own local tour.
- Images, links or other rich content in steps, and a Back control: tours are
  forward-only, and a later `previous` status would be dropped by these managers
  rather than misread.
- Streaming or partial replies, more than one reply per turn, and replies the
  interactive did not ask for (replies to turns started elsewhere show in the host's
  chat panel).
- React hooks for the client helpers.
- Relaying the messages through container interactives (see above), and LARA's own
  runtime host, which advertises neither feature, so the client helpers report
  `unavailable` there.

---

## 8. Reference material

- **Protocol spec (authoritative):**
  [`interactive-api-shared/types.ts`](../interactive-api-shared/types.ts) — every
  message name and payload type. Also shipped inside both npm packages' typings.
- **Host helper library:** `@concord-consortium/interactive-api-host` on npm —
  optional managers for attachments, pub/sub, jobs, focus, guidance (with a tour
  runner) and AI conversation.
- **Client library (for interactive authors):**
  `@concord-consortium/lara-interactive-api` on npm.
- **Production host example:** Activity Player,
  [`iframe-runtime.tsx`](https://github.com/concord-consortium/activity-player/blob/master/src/components/activity-page/managed-interactive/iframe-runtime.tsx).
- **Example interactives to test against:**
  [question-interactives](https://github.com/concord-consortium/question-interactives),
  deployed at `https://models-resources.concord.org/question-interactives`.
- **Transport:** [iframe-phone](https://github.com/concord-consortium/iframe-phone).
