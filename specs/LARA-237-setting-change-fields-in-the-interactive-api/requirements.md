# Setting-change fields in the interactive API

**Jira**: https://concord-consortium.atlassian.net/browse/LARA-237
**Repo**: https://github.com/concord-consortium/lara
**Implementation Spec**: [implementation.md](implementation.md)
**Status**: **In Development**

## Overview

Types four optional fields that tutor-suggested setting changes already carry between an interactive and its host (the tutor's question on an action request, whether a declared action is a setting or a command, and the change and confirmation ids on an action's result), and lets a host learn what happened to an action it canceled, so a confirmation that timed out can be reported as failed. Interactives and hosts that do not use the fields behave as today, except that an interactive on the new client also sends its result after a cancel.

## Project Owner Overview

ForeverLearning's next tutor release lets the tutor suggest a change to a simulation's settings, which the student confirms in the simulation's own dialog. Wildfire already sends the extra details this needs, and the Activity Player (AP-163) has to turn them into the record ForeverLearning uses to credit a change to the tutor rather than to the student. Today those details travel untyped, and the host library drops two of them before the Activity Player sees them, so AP-163 is blocked on this story.

The story also closes one gap in what the host can learn: when a confirmation stays open until the host gives up on it, the host hears nothing back today, so the Activity Player cannot tell "the student saw the question and never answered" (which ForeverLearning wants recorded as failed) from "the question never opened" (which gets no record). The story ends with both npm packages published and the Activity Player and Wildfire moved onto them.

## Background

LARA-235 added the AI messages to the interactive API end to end: shared types in `lara-typescript/src/interactive-api-shared/types.ts`, the client's `setAiActions` and `setAiActionHandler` (`lara-typescript/src/interactive-api-client/api.ts`), the host's `AiManager` (`lara-typescript/src/interactive-api-host/ai-manager.ts`) with shape checks in `payload-checks.ts`, the contract in `interactive-host-guide.md` section 7, and the `example-interactives` testbed's AI panel (`src/example-interactives/src/testbed/ai-panel.tsx`). It shipped as `lara-interactive-api` 1.16.0 and `interactive-api-host` 0.15.0 (PR #1274), and the Activity Player's AP-157 consumes those versions.

Terry Boyle's answers of 2026-12-23 (Q5 and Q6, linked from the Jira story) set what the Activity Player reports for a tutor-suggested setting change: the tutor's `label` is the confirmation's question; "rendered" means the confirmation was on screen; a confirmation that opened and closed without an answer is a failed `setting_change` with `to` equal to `from`; and every `setting_change` carries `directive_id`, `authorization_ref` (an id for the confirmation the student saw, up to 128 characters) and `command_id` (the interactive's id for the attempt). AP-163 maps these onto the result's `confirmationId` and `changeId`.

Wildfire's WM-74 branch already sends all four fields (`src/ai/actions/types.ts`, `docs/setting-actions.md`): `label` is read off the request by casting, `kind` is set on every declaration, and every result carries `changeId`, plus `confirmationId` (`<changeId>-c<n>`) once its confirmation opened. When the host cancels, Wildfire closes the dialog and its handler returns `declined` with the shown `changes` and the `confirmationId` if it opened.

What the code does with those fields today, checked against the source:

| Field | Client (`api.ts`) | Host (`ai-manager.ts`) |
|---|---|---|
| request `label` | passed to the handler (`{ hostRequestId, ...request }`) | passed on (`requestAction` spreads the request) |
| declaration `kind` | posted whole (`setAiActions`) | stored and passed to `onActionsChange` whole; not checked |
| result `changeId`, `confirmationId` | posted (`{ ...result, hostRequestId }`) | **dropped**: `handleActionResult` copies only `status`, `reason` and `changes` |
| result after `cancelAiAction` | **not sent** unless `applied` | `onLateActionResult` hears only `applied` |

So typing the fields is not enough on its own: the host has to carry the two result ids through, and the cancel path has to change in one of the two ways the story names.

## Requirements

### Types (`interactive-api-shared/types.ts`)

- R1. `IAiActionRequest` has an optional `label: string`, the tutor's confirmation question for the interactive to show.
- R2. `IAiActionDeclaration` has an optional `kind: "setting" | "command"`, with the union exported as a named type.
- R3. `IAiActionResultMessage` has an optional `changeId: string` (the interactive's id for this attempt) and an optional `confirmationId: string` (present only when the interactive's confirmation opened; the id of the one the student last saw).
- R4. Each new field has a comment in the style of its neighbors saying what it means, and for `confirmationId` that it is absent when no confirmation opened.

### Client (`lara-interactive-api`)

- R5. An action handler's `request` is typed with `label`, so an interactive reads it without a cast; the client passes it unchanged.
- R6. `setAiActions` accepts declarations with `kind` and posts them unchanged.
- R7. A handler's `AiActionResult` may carry `changeId` and `confirmationId`, and the client posts them unchanged on `aiActionResult`, including on the send-failure fallback, which keeps both ids; the fallback otherwise stays as today (it drops `changes` and the handler's `reason`, and reports any status but `applied` as `failed`).

### Host (`interactive-api-host`)

- R8. `AiManager` passes `changeId` and `confirmationId` from an `aiActionResult` into the outcome `requestAction` resolves with, and into `onLateActionResult`, while still dropping every top-level field the protocol does not define.
- R9. `payload-checks` accepts `kind` only as `"setting"` or `"command"` when present, and `changeId` and `confirmationId` only as strings when present; a message that fails a check is dropped as malformed, as today.
- R10. `AiManager` passes a request's `label` to the interactive unchanged.

### The result after a cancel

- R11. A host that cancels an action (its own `cancelAction` or the action timeout) can learn whether the interactive's confirmation had opened, so a confirmation that timed out can be reported as failed and one that never opened gets no record: the client sends the handler's result after a `cancelAiAction` whatever its status, and `AiManager` passes every result that arrives after it withdrew the request to `onLateActionResult`, once (resolved question below).

### Docs and testbed

- R12. `interactive-host-guide.md` section 7 describes the four fields and the cancel behavior chosen below, and its message table and Actions rule agree with it. Its "Untrusted text" rule also covers the request's `label` (tutor text the interactive shows) and the result's ids (page-supplied strings the host may pass on to a backend). The guide and the `changes` comment on `IAiActionResultMessage` say that on a result that is not `applied`, `changes` lists what the interactive's confirmation showed (or would have shown).
- R13. The `example-interactives` testbed's AI panel exercises the new fields: its sample declarations carry `kind`, each pending request shows its `label` when it has one, and its results carry a `changeId` and, when settled from the panel's buttons, a `confirmationId`, including the result it sends after a cancel. The testbed is the interactive side only; no host in this repo sends `aiAction`, and the Activity Player's fake transport (`/action`) sends no `label`, so the label display is checked by R18's test until AP-163 sends one.

### Compatibility

- R14. Interactives and hosts that do not use the fields behave exactly as today: the same messages are posted with the same contents, and the existing client and host tests pass unchanged. The one exception is the result after a cancel (R11), which does not depend on the fields: an interactive on the new client sends it whatever its status, and a host's `onLateActionResult` hears it, so the three existing tests that pin the old rule change on purpose.

### Tests

Each test is named for the mutation it catches.

- R15. Host: a result carrying `changeId` and `confirmationId` resolves `requestAction` with both (catches the host still dropping them), while an undefined top-level field is still dropped (catches copying the whole payload).
- R16. Host: a late `applied` result carries both ids to `onLateActionResult` (catches building the late report from a different field list).
- R17. Payload checks: `kind` other than `"setting"` or `"command"`, and a non-string `changeId` or `confirmationId`, are rejected; each valid form and each absent form is accepted (catches a check that is missing or too strict).
- R18. Client: a request's `label` reaches the handler and a result's ids reach the posted `aiActionResult` (catches the client starting to strip fields).
- R19. Compatibility: a declaration without `kind`, a request without `label` and a result without either id produce the same posts and outcomes as before (catches a new field becoming required or defaulted).
- R20. The cancel option chosen below gets tests for its new behavior and for the case it leaves unchanged (an `applied` result after a cancel is still reported once).

### Release

- R21. Both packages get new minor versions, first as prereleases: `lara-interactive-api` 1.17.0-pre.0 and `interactive-api-host` 0.16.0-pre.0, set in each package's `package.json`. The finals, 1.17.0 and 0.16.0, are published from the same code once AP-163 is approved.
- R22. Doug publishes both from his own terminal (npm browser login) from `lara-typescript/`, under `NODE_OPTIONS=--openssl-legacy-provider`: the prereleases with `publish:interactive-api-client:beta` and `publish:interactive-api-host:beta`, the finals with `publish:interactive-api-client` and `publish:interactive-api-host`. Only the finals are tagged. The story terminal does not publish.
- R23. AP-163 and Wildfire pin the prereleases exactly; after the finals are published, one small pull request each moves the Activity Player and Wildfire from the prerelease pin to the final. These are steps for Doug, listed in the implementation spec, not run by the story terminal.

## Technical Notes

- `handleActionResult` builds the outcome field by field ("so top-level fields the protocol does not define never reach the host"), and the test "passes the host only the protocol's fields of a turn and an action result" pins `Object.keys(result)` to `["status"]`. R8 extends that field list; the test's undefined field (`x`) stays dropped.
- `isAiActionsMessage` checks each declaration's `name`, `label`, `description` and `parameters`; `isAiActionResultMessage` checks `hostRequestId`, `status`, `reason` and `changes`. Both reject the whole message on a bad field, so R9 follows that pattern.
- The client's cancel behavior is in `setAiActionHandler`: `if (cancellation.canceled && result.status !== "applied") return;`. The send-failure fallback posts `{ status: "applied", hostRequestId }` or a `failed` result with no other fields.
- The host's late path: `cancelAction` and the timeout call `withdraw`, which records the id in `withdrawnActions` and posts `cancelAiAction`; a later result is passed to `onLateActionResult` only if `applied`.
- The Activity Player (AP-157, merged) uses `onLateActionResult` only in its fake transport's debug rows (`src/components/chat/transport-fake.ts`), via `interactive-host.ts`. The comment on `addLateActionResultListener` there ("An action applied after the host withdrew it, which the timeout or a cancel had already settled") states the old rule, so it goes stale when the Activity Player moves onto the prerelease in AP-163.
- Verified by running, then deleting, throwaway code (2026-12-24): a host `AiManager` keeps a request's `label` and a declaration's `kind` (and accepts `kind: 42` unchecked), and drops `changeId` and `confirmationId` from both the `requestAction` outcome and the late report. Patching option A's two guards (the client's `applied`-only check and the host's late `applied`-only check) fails exactly three of the 348 client and host tests (`npx jest src/interactive-api-client src/interactive-api-host` on the base), all of which pin the old rule: "trips a pending action's cancellation and sends no result unless it was applied", "still cancels a pending action after its handler is removed" (client) and "ignores a late result that was not applied, one from another interactive, and one after a reload" (host).
- `NODE_OPTIONS=--openssl-legacy-provider npm run build` in `lara-typescript/` (what both publish scripts run first) passes on this branch's base and leaves the tree clean; the only generated docs it writes are the plugin API's, so the type changes regenerate nothing that is checked in.
- Wildfire pins `@concord-consortium/lara-interactive-api` 1.16.0; the Activity Player's master pins `interactive-api-host` 0.15.0 and `lara-interactive-api` 1.16.0.
- The README's release policy (`lara-typescript/README.md`, "Publishing LARA Interactive API package to NPM") covers prereleases on `beta`, exact pins, and tagging only final releases as `lara-interactive-api@v<version>` and `interactive-api-host@v<version>` on the release PR's merge commit.

## Out of Scope

- The Activity Player's mapping of results onto `setting_change` events, receipts and ids (AP-163).
- Any change to Wildfire beyond moving it onto the new client version (its behavior is WM-74's).
- Validating `label` length or content, or `confirmationId` length, in the libraries: the 200-character cut is Wildfire's, and the 128-character limit is ForeverLearning's rule for `authorization_ref`, which the Activity Player applies.
- Making up a `command_id` when no result comes back: the Activity Player's job (AP-163).
- ForeverLearning's contract, schemas and release.
- Moving Jira status, and git tags (the README's policy applies when Doug publishes).

## Open Questions

### RESOLVED: How does a host learn what happened to an action it canceled?
**Context**: Today the client sends nothing after `cancelAiAction` unless the result is `applied`, so the host cannot tell a confirmation that opened and timed out (ForeverLearning: a failed `setting_change`, `to` equal to `from`) from a request that timed out before its confirmation opened (no event). The Jira story names two ways and leaves the choice to Doug.
**Options considered**:
- A) The client sends the handler's result after a cancel, whatever its status, with its `confirmationId` and the shown `changes`. Client: drop the `applied`-only guard in `setAiActionHandler` (a few lines and its tests). Host: pass every late result to `onLateActionResult`, not just `applied`, so a late `declined` with a `confirmationId` is distinguishable from the student's own Not now by arriving after the cancel; update the guide's "only an `applied` result can still follow" rule. Activity Player (AP-163): wait briefly after a timeout for the late result, then report failed if it carries a `confirmationId` and send no event if not; an interactive that never answers still needs a fallback. Three existing tests that pin the old rule are rewritten (see Technical Notes). Wildfire: no change, since its handler already returns `declined` with the `confirmationId` on a cancel. Older hosts ignore the extra late results, and a new host with an old client hears nothing, as today.
- B) No protocol change: document that a host treats every timeout as failed. Client and host: docs only. Activity Player: on a timeout it has no `confirmationId` and no shown changes, so it would send a failed event (with a made-up `authorization_ref` and no `from`/`to`) even when the confirmation never opened, contradicting Q5's "never opens: no event", and could not fill `to` equal to `from`.
- C) The host keeps a canceled request pending for a short grace period so `requestAction` itself resolves with the late result. Larger host change; changes when `canceled`/`timeout` settle, which the Activity Player already relies on.

A Not now that the student presses just as the timeout fires crosses the cancel in flight and also arrives late, reading as a timeout; at the 120-second default that race is rare and errs toward failed, not toward a change.

**Recommendation**: A. It is small in both packages, needs nothing from Wildfire, and is the only option that gives AP-163 what Q5 asks for.

**Decision**: A (Doug, 2026-12-24).

### RESOLVED: Does the client's send-failure fallback keep `changeId` and `confirmationId`?
**Context**: When posting a result throws (content that cannot be cloned), the client posts a minimal fallback: `{ status: "applied" }` or `failed` with a fixed reason. Both ids are strings, so they never make a post fail.
**Options considered**:
- A) Keep both ids on the fallback.
- B) Leave the fallback as it is.

**Recommendation**: A. The fallback exists to lose only what could not be sent, and the ids are what lets AP-163 tie a result to its confirmation and attempt; without them a fallback result would need a made-up `command_id`.

**Decision**: A (Doug, 2026-12-24).

### RESOLVED: Final versions straight away, or prereleases first?
**Context**: The README's policy publishes a protocol change as `-pre.0` on `beta` while it ships to consumers before it is final, then the final versions once the last consumer is approved. The Jira story says both packages are published and the Activity Player and Wildfire moved onto the new versions, without saying which. AP-163 and ForeverLearning's contract (due 2026-12-29) are still ahead.
**Options considered**:
- A) Publish 1.17.0 and 0.16.0 final, and move both consumers onto them.
- B) Publish 1.17.0-pre.0 and 0.16.0-pre.0 on `beta`, pin them exactly in AP-163 and Wildfire, and publish the finals once AP-163 is approved; the "one small pull request each" in the story is then the move from the prerelease pin to the final.

**Recommendation**: B. AP-163, the first consumer of the cancel behavior, is not built yet and ForeverLearning's contract arrives 2026-12-29, so a shape change after publishing is possible, which is the case the README's policy is for. A is fine if Doug judges the fields settled.

**Decision**: B (Doug, 2026-12-24).

### RESOLVED: Does the host check the new fields' shapes?
**Context**: The Jira story asks for the fields to be typed; it says nothing about the host checking them. Every other field of a declaration and a result is shape-checked in `payload-checks.ts`, and a bad one drops the whole message. Today a host stores `kind: 42` unchecked (verified), so without a check AP-163 could receive values outside the type.
**Options considered**:
- A) Check them (R9): `kind` only `"setting"` or `"command"`, the ids only strings, when present; a message that fails is dropped as today.
- B) Type them only and pass whatever arrives.

**Recommendation**: A, so the types the host hands on are true, matching how every other field is treated. An interactive that leaves the fields out is unaffected either way.

**Decision**: A (Doug, 2026-12-24).

### RESOLVED: Judgment call: version numbers
**Options considered**: minor or patch bumps.
**Decision**: Minor (1.17.0, 0.16.0): new optional protocol fields, and option A of the cancel question changes documented behavior; LARA-235's additions were minor bumps too.

### RESOLVED: Low confidence: does any other host rely on "no result after a cancel unless applied"?
**Context**: A host that does not use `AiManager` and treats any `aiActionResult` after a cancel as an error would see new messages under option A of the cancel question.
**Options considered**:
- A) Treat the Activity Player as the only host; note the change in the guide.
- B) Search for other hosts first.

**Decision**: A, after searching. Of the local projects, only the Activity Player and portal-report depend on `interactive-api-host`, and only the Activity Player posts `cancelAiAction` (portal-report uses the package for other features). An old `AiManager` already ignores a late result that is not `applied`, so a host that has not upgraded is unaffected.

## Self-Review

Roles: Senior Engineer (contract and compatibility), Activity Player developer (AP-163, the consumer), QA Engineer, Release Operator. Each finding below was checked against the code before it was written; those that did not survive were dropped.

### Senior Engineer

#### RESOLVED: Option A's late `declined` cannot be told from a Not now that crossed the cancel
Wildfire's handler returns `declined` both when the student presses Not now and when the host cancels (`setting-actions.ts`, `unanswered("declined", undefined, "canceled")`). The client checks `cancellation.canceled` only after the handler settles, so a Not now just before the timeout is posted as an ordinary result that reaches the host after it timed out. Noted under option A with its effect (rare, errs toward failed); no requirement change, since telling them apart would need Wildfire to report a different status.

### Activity Player developer

#### RESOLVED: The guide's untrusted-text rule does not cover the new strings
The rule lists target labels, action names, descriptions, schemas and context. `label` is tutor text an interactive will show, and `changeId`/`confirmationId` are page strings AP-163 forwards to ForeverLearning as `command_id` and `authorization_ref`. Added to R12.

### QA Engineer

#### RESOLVED: R13's label display has no host to drive it
The testbed is an interactive (`ai-panel.tsx`); no host in `lara-typescript` uses `AiManager` (searched), and the Activity Player's fake transport builds `requestAction` with `name` and `parameters` only. R13 now says so and points to R18's test for the label until AP-163 sends one.

### Round 2: Release Operator

#### RESOLVED: The release steps let Wildfire stay on 1.16.0, which cannot send a result after a cancel
R23 (Doug's prerelease decision) has AP-163 and Wildfire pin the prereleases, but the implementation's release step 3 said Wildfire could stay on 1.16.0 until the final. The result after a cancel (R11) is sent by the client library bundled into Wildfire, and Wildfire's installed 1.16.0 still has the guard (`node_modules/@concord-consortium/lara-interactive-api/index.js`: `if (cancellation.canceled && result.status !== "applied")`), so AP-163 could not see a timed-out confirmation until the final. Release steps 3 and 6 now follow R23.

### Round 2: QA Engineer

#### RESOLVED: R7 said the fallback drops only `changes` and `reason`
The fallback also turns any status but `applied` into `failed` (`api.ts`, unchanged by this story). A throwaway client test confirmed a canceled `declined` whose `changes` cannot be cloned posts `failed` with both ids. R7 now says the rest of the fallback stays as today.

### Round 2: Editor

#### RESOLVED: A stale test count and a dangling reference
Technical Notes gave 292 client and host tests; the base has 348 (measured 2026-12-24), so the count was corrected. Out of Scope pointed to an "OPEN below" that does not exist; the pointer was removed.

### Round 3: Senior Engineer (contract)

#### RESOLVED: R14 and the Overview said interactives that do not use the fields behave exactly as today
Under option A the client posts a handler's result after `cancelAiAction` whatever its status, and that does not depend on the new fields: an interactive whose handler returns a bare `{ status: "declined" }` when canceled now posts it, and a host's `onLateActionResult` now hears it. Confirmed by applying the plan as throwaway code: "still cancels a pending action after its handler is removed", whose handler uses none of the fields, fails because a `declined` is now posted. R14's exception covered only the tests; it now names the result after a cancel as the one exception to both clauses, and the Overview says the same. The Jira story offers this option itself, so it is not a change to Doug's decision.

### Round 3: Activity Player developer

#### RESOLVED: An Activity Player comment states the old late-result rule
`interactive-host.ts` on the Activity Player's master describes `addLateActionResultListener` as "An action applied after the host withdrew it", which option A makes false once the Activity Player is on the prerelease. Recorded in Technical Notes as a fact for AP-163, which first pins the prerelease; nothing in this story changes the Activity Player.

#### RESOLVED: Does the contract say what `changes` means on a result that is not `applied`?
**Context**: The Jira story's option A sends the result after a cancel "with the confirmationId and the shown changes", and AP-163 fills `to` equal to `from` from those shown changes (for a timeout and for a `refused` with a `confirmationId`). Wildfire lists them on every `declined`, `refused` and `failed` result once its confirmation was reached (`docs/setting-actions.md`), and `AiManager` already passes `changes` through for every status (`handleActionResult` copies it without checking the status). But the shared type says `changes` is "For applied: what changed.", the guide's section 5 `aiActionResult` row says "`applied` with the changes made", and its **Actions** rule mentions `changes` only for `applied`. The implementation's cancel step also says a host learns "what it showed (`changes`)" while nothing documents that meaning. This widens the documented meaning of an existing field that AP-163 consumes, beyond the four fields the story names.
**Options considered**:
- A) Document it: the `changes` comment in `types.ts` becomes "For applied: what changed. Otherwise, when the interactive reached its confirmation: the changes it showed (or would have shown).", and the guide's `aiActionResult` row and **Setting changes** rule say the same. Docs and a comment only; no code or test change.
- B) Leave `changes` documented as applied-only; AP-163 relies on Wildfire's `docs/setting-actions.md` for the meaning.

**Recommendation**: A. The story's own wording names the shown changes as what the result after a cancel carries, the host already passes them, and a one-line comment keeps the type from contradicting the use AP-163 makes of it.

**Decision**: A (Doug, 2026-12-24). The `changes` comment and the guide document the shown changes on a result that is not `applied`; covered by R12 and the type and guide steps.

### Round 4: Editor

#### RESOLVED: R13 still hedged on which cancel option was chosen
R13 said the testbed sends a result after a cancel "if the chosen option sends one"; option A (Doug, 2026-12-24) does, and the testbed step settles the cancel through `settle`. R13 now states it.
