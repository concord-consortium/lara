# Implementation Plan: Setting-change fields in the interactive API

**Jira**: https://concord-consortium.atlassian.net/browse/LARA-237
**Requirements Spec**: [requirements.md](requirements.md)
**Status**: **In Development**

## Implementation Plan

All paths are under `lara-typescript/src/` unless they say otherwise. Run tests from `lara-typescript/` with `npx jest src/interactive-api-client src/interactive-api-host src/interactive-api-shared`, and lint with `npx tslint -p . 'src/interactive-api-*/**/*.ts'` (120-character lines). The cancel behavior is option A of the cancel question in `requirements.md`, Doug's decision.

### Type the four fields and carry the result's ids through the host

**Summary**: Adds `label`, `kind`, `changeId` and `confirmationId` to the shared types, checks their shapes on the host, and copies the two result ids into the outcome and the late report. It stands alone: AP-163 needs it with or without the cancel step. Covers R1 to R4, R8 to R10, R15 to R17 and R19.

**Files affected**:
- `interactive-api-shared/types.ts`: the `AiActionKind` type, the four optional fields, and the `changes` comment, which now covers results that are not `applied`
- `interactive-api-host/payload-checks.ts`: shape checks for `kind`, `changeId` and `confirmationId`
- `interactive-api-host/ai-manager.ts`: copy `changeId` and `confirmationId` in `handleActionResult`
- `interactive-api-host/payload-checks.spec.ts`, `interactive-api-host/ai-manager.spec.ts`: tests

**Estimated diff size**: ~90 lines

`interactive-api-shared/types.ts`, before `IAiActionDeclaration`:

```ts
export type AiActionKind = "setting" | "command";
```

and the new fields, each last in its interface:

```ts
export interface IAiActionDeclaration {
  // ...name, label, description, parameters as today
  // "setting" changes one of the interactive's settings; "command" does anything else, such as starting a run.
  kind?: AiActionKind;
}

export interface IAiActionRequest {
  // ...hostRequestId, name, parameters, turnId as today
  // The tutor's question for the interactive's confirmation, when the tutor wrote one.
  label?: string;
}

export interface IAiActionResultMessage {
  // ...hostRequestId, status, reason as today
  // For applied: what changed. Otherwise, when the interactive reached its confirmation: the changes it showed (or would have shown).
  changes?: IAiActionChange[];
  // The interactive's id for this attempt.
  changeId?: string;
  // The confirmation the student last saw for this request; absent when no confirmation opened.
  confirmationId?: string;
}
```

Both packages re-export the shared types (`interactive-api-client/types.ts` and `interactive-api-host/types.ts` are `export * from "../interactive-api-shared/types"`), so `AiActionKind` needs no export of its own.

`interactive-api-host/payload-checks.ts`:

```ts
import {
  AiActionKind, AiActionStatus, AiRunStateName, GuidanceStepStatus, IAiActionResultMessage, IAiActionsMessage,
  IAiContextMessage, IAiReplyStatusMessage, IAiRunState, IGuidanceStepStatusMessage, IGuidanceTargetsMessage,
  IStartAiTurnRequest
} from "../interactive-api-shared/types";

const actionKinds: Record<AiActionKind, true> = { setting: true, command: true };

export const isAiActionsMessage = (v: unknown): v is IAiActionsMessage =>
  isObject(v) &&
  isListOf(v.actions, a => isObject(a) && isString(a.name) && isString(a.label) &&
    isOptionalString(a.description) && isObject(a.parameters) &&
    (a.kind === undefined || isKey(actionKinds, a.kind))) &&
  hasUniqueKeys(v.actions, "name");

export const isAiActionResultMessage = (v: unknown): v is IAiActionResultMessage =>
  isObject(v) && isString(v.hostRequestId) && isKey(actionStatuses, v.status) && isOptionalString(v.reason) &&
  isOptionalString(v.changeId) && isOptionalString(v.confirmationId) &&
  (v.changes === undefined || isListOf(v.changes, c => isObject(c) && isString(c.field)));
```

`actionKinds` sits beside `actionStatuses`, under the existing comment about records keyed by a union.

`interactive-api-host/ai-manager.ts`, in `handleActionResult`, after the `changes` copy:

```ts
    if (content.changeId !== undefined) {
      result.changeId = content.changeId;
    }
    if (content.confirmationId !== undefined) {
      result.confirmationId = content.confirmationId;
    }
```

`AiActionReport` is `Omit<IAiActionResultMessage, "hostRequestId">`, so it gains both fields with no edit. `requestAction` already spreads the request into the posted `aiAction`, and `handleActions` already stores declarations whole, so `label` and `kind` need no host code.

Tests, each named for the mutation it catches:

- `payload-checks.spec.ts`, "checks aiActions": accepted rows gain `{ actions: [{ ...action, kind: "setting" }, { ...action, name: "start", kind: "command" }] }`; rejected rows gain `["kind out of list", { actions: [{ ...action, kind: "toggle" }] }]`. Catches a missing `kind` check (the reject row passes) and one that rejects a valid kind.
- `payload-checks.spec.ts`, "checks aiActionResult": accepted rows gain `{ hostRequestId: "h1", status: "declined", changeId: "c", confirmationId: "c-c1" }`; rejected rows gain `["changeId a number", { ...result, changeId: 1 }]` and `["confirmationId a number", { ...result, confirmationId: 1 }]`. The existing rows without the ids stay, so a check that makes either id required fails too.
- `ai-manager.spec.ts`, new, beside "passes the host only the protocol's fields of a turn and an action result" (which stays unchanged and keeps pinning a result without ids to `["status"]`):

```ts
  it("passes the host a result's changeId and confirmationId", async () => {
    manager = new AiManager();
    ready();
    const action = manager.requestAction("a", { name: "setWind", parameters: {} });
    phone.fakeMessage("aiActionResult",
      { hostRequestId: action.hostRequestId, status: "declined", changeId: "c1", confirmationId: "c1-c1", x: 1 });
    await expect(action.result).resolves.toEqual({ status: "declined", changeId: "c1", confirmationId: "c1-c1" });
  });

  it("posts a request's label and keeps a declaration's kind", () => {
    manager = new AiManager({ onActionsChange });
    ready();
    const setting = { ...setWind, kind: "setting" };
    phone.fakeMessage("aiActions", { actions: [setting] });
    expect(manager.getActions("a")).toEqual([setting]);
    manager.requestAction("a", { name: "setWind", parameters: {}, label: "Raise the wind?" });
    expect(phone.postsOf("aiAction")[0].content).toEqual(expect.objectContaining({ label: "Raise the wind?" }));
  });
```

  The first catches the host still dropping either id (the `x` keeps catching a copy of the whole payload); the second catches the host starting to strip `label` or `kind`.
- `ai-manager.spec.ts`, "reports an applied result that arrives after cancelAction or the timeout, once": the timed-out result gains `changeId: "c2", confirmationId: "c2-c1"`, and its expected `onLateActionResult` call gains both. Catches a late report built from its own field list.

Verified by applying this step as throwaway code on the branch's base (2026-12-24): `tsc --noEmit` is clean, the client, host and shared suites pass, and deleting the `confirmationId` copy fails the two tests that name it. The wrapping above keeps both edited lines of `payload-checks.ts` within tslint's 120 characters (unwrapped, both fail).

---

### Keep the ids on the client's fallback result and test the client's pass-through

**Summary**: The client already passes `label` to the handler and posts a result's ids, since it spreads both; this step keeps the ids on the send-failure fallback (Doug's decision in `requirements.md`) and adds the client tests. Covers R5 to R7, R18 and R19.

**Files affected**:
- `interactive-api-client/api.ts`: the fallback in `setAiActionHandler`
- `interactive-api-client/api.spec.ts`: tests

**Estimated diff size**: ~40 lines

In `setAiActionHandler`, the fallback becomes:

```ts
    } catch {
      // An applied change stays applied; only the description of what changed is lost.
      const ids = {
        ...(result.changeId !== undefined ? { changeId: result.changeId } : {}),
        ...(result.confirmationId !== undefined ? { confirmationId: result.confirmationId } : {})
      };
      const fallback: IAiActionResultMessage = result.status === "applied"
        ? { status: "applied", ...ids, hostRequestId }
        : { status: "failed", reason: "The action's result could not be sent.", ...ids, hostRequestId };
```

The rest of the block is unchanged; a fallback that still cannot be posted is dropped as today.

Tests:

- New, beside "answers aiAction with the handler's result, or failed when it throws":

```ts
    it("passes a request's label to the handler and a result's ids to the host", async () => {
      const handler = jest.fn(() => ({ status: "declined" as const, changeId: "c1", confirmationId: "c1-c1" }));
      api.setAiActionHandler(handler);
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h1", name: "setWind", parameters: {}, label: "Raise the wind?" }
      });
      await flush();
      expect((handler.mock.calls[0] as any[])[0])
        .toEqual({ name: "setWind", parameters: {}, label: "Raise the wind?" });
      expect(postedOfType("aiActionResult")).toEqual([{ type: "aiActionResult",
        content: { status: "declined", changeId: "c1", confirmationId: "c1-c1", hostRequestId: "h1" } }]);
    });
```

  This passes on today's code: it guards the pass-through the story relies on, and catches the client starting to strip `label` or either id.
- "answers without the unsendable details when an action result cannot be posted": the applied result gains `changeId: "c1"`, the existing refused `h2` stays without ids, and a third request `h3` (name `refuseShown`) is refused with `reason: "bad", changeId: "c3", confirmationId: "c3-c1"`; the expected fallbacks are `applied` with `c1`, h2's `failed` unchanged, and `failed` with both of h3's ids. h3 catches the fallback dropping the ids (fails on today's code); h2 catches the fallback defaulting one (R19).
Verified with the step after it as throwaway code on the branch's base: `tsc --noEmit` is clean and both suites pass; the label assertion is wrapped as above because on one line it exceeds tslint's 120 characters.

- Compatibility (R19): h2 above for the fallback, and "answers aiAction with the handler's result, or failed when it throws", "posts actions and context with no hostRequestId, and run only when given" and the host's "passes the host only the protocol's fields" use requests, declarations and results without the new fields and stay unchanged; any new field becoming required or defaulted fails them.

---

### Send an action's result after a cancel

**Summary**: The client posts the handler's result after a `cancelAiAction` whatever its status, and `AiManager` passes every late result to `onLateActionResult`, so a host learns whether the confirmation had opened (`confirmationId`) and what it showed (`changes`). Covers R11 and R20.

**Files affected**:
- `interactive-api-client/api.ts`: drop the `applied`-only guard; update the `IAiActionCancellation` and `setAiActionHandler` comments
- `interactive-api-host/ai-manager.ts`: report every late result; update the `onLateActionResult` comment
- `interactive-api-client/api.spec.ts`, `interactive-api-host/ai-manager.spec.ts`: rewrite the three tests that pin the old rule

**Estimated diff size**: ~60 lines

Client, in `setAiActionHandler`, delete:

```ts
    if (cancellation.canceled && result.status !== "applied") {
      return;
    }
```

The `IAiActionCancellation` comment becomes:

```ts
/**
 * Tells an action handler the host withdrew the request: close any confirmation and do not apply the change. The
 * handler's result is still sent: applied if the change was already made, otherwise what happened, with the
 * confirmation's id when it had opened.
 */
```

and the `setAiActionHandler` comment's last sentences become: "A request the host withdraws with cancelAiAction trips the handler's cancellation; its result is still sent, so the host learns whether a change was made or a confirmation had opened. Pass nothing to stop."

Host, in `handleActionResult`, the late branch becomes:

```ts
    if (this.withdrawnActions.get(hostRequestId) === interactiveId) {
      this.withdrawnActions.delete(hostRequestId);
      this.options.onLateActionResult?.(interactiveId, hostRequestId, result);
    }
```

and the option's comment:

```ts
  // The result of an action the host withdrew (cancelAction or its timeout), once: applied with what changed if the
  // change was made first, otherwise what the interactive did, with confirmationId when its confirmation had opened.
  onLateActionResult?: (interactiveId: string, hostRequestId: string, result: AiActionReport) => void;
```

The `cancelAction` docstring ("the interactive closes its confirmation and applies nothing, unless it already applied the change, which then arrives through onLateActionResult") becomes: "Withdraws a pending action: the interactive closes its confirmation and applies nothing, and any result it still sends, applied or not, arrives through onLateActionResult."

The `withdrawnActions` field's comment ("Withdrawn actions whose interactive may still report them applied") becomes "Withdrawn actions whose interactive may still report a result, by hostRequestId."

Tests (the three that fail under this change, verified by patching the two guards on the branch's base):

- Client, "trips a pending action's cancellation and sends no result unless it was applied" becomes "trips a pending action's cancellation and still sends its result": the slow action finishes with `{ status: "declined", confirmationId: "h1-c1" }` after the cancel, and the expected posts are h0's `declined` followed by `{ status: "declined", confirmationId: "h1-c1", hostRequestId: "h1" }`. Catches the guard coming back.
- Client, "still cancels a pending action after its handler is removed": the expected posts become `[{ type: "aiActionResult", content: { status: "declined", hostRequestId: "h1" } }]`. Catches a result dropped because its handler was removed.
- Host, "ignores a late result that was not applied, one from another interactive, and one after a reload" becomes "reports a late result whatever its status, once, and ignores one from another interactive or after a reload": the `declined` late result for the first request is reported as `["a", declined.hostRequestId, { status: "declined" }]`, the `applied` that follows for the same id is not, and the other two cases stay unreported. Catches the `applied`-only check coming back, and a second report for one request.
- Host, the `describe("late applied results")` block that holds these tests becomes `describe("late results")`, since it now covers every status.
- Verified on the branch's base as throwaway code: with this step applied the suites pass, and putting either guard back fails exactly the three rewritten tests.
- "still sends an applied result for an action canceled after it was applied" (client) and "reports an applied result that arrives after cancelAction or the timeout, once" (host) stay as they are: the case the change leaves alone (R20).

---

### Document the fields and the cancel behavior in the host guide

**Summary**: Brings `interactive-host-guide.md` section 7 and the section 5 catalog in line with the code. Covers R12.

**Files affected**:
- `interactive-api-host/interactive-host-guide.md`

**Estimated diff size**: ~25 lines

- Section 5, the `cancelAiAction` row: "AI: withdraw a pending `aiAction`, keyed by its `hostRequestId`; the interactive closes any confirmation and applies nothing, and still sends its `aiActionResult`: `applied` if it had already made the change, otherwise what happened, with `confirmationId` when its confirmation had opened."
- Section 5, the `aiActions` row: "each with a name, a label and a JSON Schema for its parameters" becomes "each with a name, a label, a JSON Schema for its parameters and optionally a `kind`".
- Section 5, the `aiAction` row gains: "It may carry the tutor's `label` for the interactive's confirmation."
- Section 5, the `aiActionResult` row gains: "It may carry the interactive's `changeId`, and `confirmationId` when its confirmation opened. On a status other than `applied`, `changes` lists what the confirmation showed (or would have shown)."
- Section 5, the AI conversation row in the feature table: "`onLateActionResult` to hear about an action applied after you withdrew it" becomes "`onLateActionResult` to hear the result of an action you withdrew".
- Section 7, the `cancelAiAction` row of the AI API table: Pairing becomes "One-way; withdraws a pending `aiAction`, whose result still follows".
- Section 7, the host-side outcomes paragraph: "An action applied after it was withdrawn settles nothing more: the `AiManager` passes its `applied` result to `onLateActionResult`." becomes "The result of an action withdrawn before it answered settles nothing more: the `AiManager` passes it to `onLateActionResult`."
- Section 7, a new rule after **Actions**:

  > - **Setting changes.** A declaration may carry `kind`, `setting` or `command`, so a host can tell an interactive's settings from its other actions. A request may carry `label`, the tutor's question for the confirmation. A result may carry `changeId`, the interactive's id for the attempt, and `confirmationId`, the id of the confirmation the student last saw, which is present only when a confirmation opened: from an interactive that sends `confirmationId`, a result without it was never shown to the student. On a result that is not `applied`, `changes` lists what the confirmation showed (or would have shown), so a host can record the change that was attempted. All four are optional, and an interactive or host that leaves them out behaves as before.

- Section 7, the **Actions** rule: "After `cancelAiAction` the interactive closes any confirmation and applies nothing. If it had already applied the change, it still sends `applied`, since the change cannot be taken back; it sends no other result after a cancel." becomes "After `cancelAiAction` the interactive closes any confirmation, applies nothing, and still sends its result: `applied` if it had already made the change, since that cannot be taken back, otherwise what happened, with its `confirmationId` when the confirmation had opened. A result the student gave just as the host withdrew the request can arrive after the cancel too. An interactive on `lara-interactive-api` 1.16.0 or earlier sends only `applied` after a cancel." The sentence "pass `onLateActionResult` to hear about such changes" becomes "pass `onLateActionResult` to hear these results".
- Section 7, the **Untrusted text** rule: "Target labels, action names and descriptions, parameter schemas and context come from the interactive's page" becomes "Target labels, action names and descriptions, parameter schemas, context and a result's ids come from the interactive's page", and a new sentence: "A request's `label` comes from the tutor; an interactive shows it as text, never as markup."

---

### Exercise the fields in the testbed

**Summary**: The `example-interactives` testbed's AI panel declares `kind`, shows a pending request's `label`, and gives its results ids. Covers R13.

**Files affected**:
- `example-interactives/src/testbed/ai-panel.tsx`

**Estimated diff size**: ~20 lines

- `sampleActions`: `setSpeed` gains `kind: "setting"` and `reset` gains `kind: "command"`.
- In the handler, each request gets `const changeId = \`change-${id}\``; the row's buttons count as its confirmation, so `settleAction` adds `changeId` and `confirmationId: \`${changeId}-c1\`` to each result it resolves, and the cancel listener settles with `{ status: "declined", changeId, confirmationId: \`${changeId}-c1\` }` through `settle` rather than a bare `resolve`, so the panel's log shows the result the client now sends after a cancel. Store `changeId` on `IPendingAction` for `settleAction` to read.
- Each pending row shows the label after the parameters when there is one: `{a.request.label && <span> &ldquo;{a.request.label}&rdquo;</span>}` (React escapes it).

The panel has no host side in this repo, so these are seen by running the testbed in the Activity Player; the jest tests above are what check them.

---

### Set the prerelease versions

**Summary**: Bumps each package to its prerelease version, one commit each, as LARA-235's release commits did (`e71a42bf`, `f19c36b3`). Covers R21; the finals are a later pull request (see the release steps).

**Files affected**:
- `interactive-api-client/package.json`, `interactive-api-client/package-lock.json`: `"version"` (line 3 of each) to `1.17.0-pre.0`
- `interactive-api-host/package.json`, `interactive-api-host/package-lock.json`: `"version"` (line 3 of each) to `0.16.0-pre.0`

**Estimated diff size**: 4 lines

Commits `chore: release lara-interactive-api 1.17.0-pre.0 [LARA-237]` and `chore: release interactive-api-host 0.16.0-pre.0 [LARA-237]`. Check `npm view @concord-consortium/lara-interactive-api versions` and `npm view @concord-consortium/interactive-api-host versions` first, so neither version is taken.

---

### Release steps for Doug (not run by the story terminal)

These are Doug's, in order. The prereleases follow the approval of this story's pull request; the finals follow AP-163's approval.

1. **Prereleases.** From `lara-typescript/` in his own terminal: `NODE_OPTIONS=--openssl-legacy-provider npm run publish:interactive-api-client:beta` and `NODE_OPTIONS=--openssl-legacy-provider npm run publish:interactive-api-host:beta`. npm logs in through the browser; each script runs the full build first. No tags.
2. Check with `npm view @concord-consortium/lara-interactive-api dist-tags` and `npm view @concord-consortium/interactive-api-host dist-tags`: `beta` moves to the prereleases and `latest` stays at 1.16.0 and 0.15.0.
3. **AP-163** pins `@concord-consortium/interactive-api-host` `0.16.0-pre.0` and `@concord-consortium/lara-interactive-api` `1.17.0-pre.0` exactly, and Wildfire pins `@concord-consortium/lara-interactive-api` `1.17.0-pre.0` exactly (R23). Wildfire needs the prerelease too: the result after a cancel is sent by the client bundled into Wildfire, and 1.16.0 sends none unless `applied`, so without it AP-163 cannot see a confirmation that timed out.
4. **Finals**, once AP-163 is approved: a small lara pull request setting `1.17.0` and `0.16.0` (the same four lines, same code), then `publish:interactive-api-client` and `publish:interactive-api-host` under the same flag, and after it merges, the tags `lara-interactive-api@v1.17.0` and `interactive-api-host@v0.16.0` on its merge commit, pushed.
5. **Activity Player:** one small pull request moving both packages from the prerelease pins to the finals, with `npm install` updating the lockfile.
6. **Wildfire:** one small pull request moving `@concord-consortium/lara-interactive-api` from the prerelease pin to 1.17.0, which also drops the `label` cast in `src/ai/connect-ai.ts` and corrects the comments and docs the typed fields and the result after a cancel make false (listed in the resolved question below). No behavior change.

## Open Questions

### RESOLVED: Does Wildfire's version-move pull request also drop its cast and the comments the typed fields make false?
**Context**: Once the client types `label`, `changeId` and `confirmationId`, Wildfire's cast `(request as { label?: unknown }).label` in `src/ai/connect-ai.ts` still compiles but is no longer needed, and several of its comments and docs become false: `connect-ai.ts` ("not in the interactive API's request type; the API passes it through"), `src/ai/actions/types.ts` (its header), `src/ai/actions/setting-actions.ts` line 12, and `docs/setting-actions.md` (the "passes the extra field through" and "The interactive API's result type has neither id" sentences, and, with the result now sent after a cancel, the "the host expects no result" and "the interactive API sends no result after the host cancels" sentences). The story asks only for a pull request "moving to the new versions".
**Options considered**:
- A) The move pull request also drops the cast and corrects those comments and docs (a few lines, no behavior change).
- B) The move pull request changes only the version and lockfile; the comments wait for a later Wildfire story.

**Recommendation**: A, since a version move that leaves comments describing the old API leaves them wrong in the same commit.

**Decision**: A (Doug, 2026-12-24).

### RESOLVED: Judgment call: one step for the types and the host, separate from the client
**Options considered**: types alone as a first step; types with the host; types with the client.
**Decision**: Types with the host, since the host change is the one that makes the types do something and its tests exercise them; the client step only adds the fallback ids and tests that the pass-through holds. Each step compiles and passes alone.

### RESOLVED: Judgment call: the cancel change keeps the name `onLateActionResult`
**Options considered**: rename it (for example `onWithdrawnActionResult`), or add a second callback for non-applied results.
**Decision**: Keep the name and widen what it reports. "Late" still describes it (a result after the request settled), a rename breaks the Activity Player's `interactive-host.ts` for no gain, and a second callback splits one stream of results in two. The Activity Player's only use, the fake transport's debug row, prints whatever status it gets.

### RESOLVED: Judgment call: what the testbed's cancel resolves with
**Options considered**: `declined` (today) or `failed`.
**Decision**: `declined` with both ids, the same as Wildfire's handler returns on a cancel, so the testbed shows what a host will actually receive.

## Self-Review

Roles: Commit reviewer (does each step compile and pass alone), Test writer (can each named test be written against the harness, and does it fail under its mutation), Senior Engineer (prose the change invalidates), Operator (the release steps). Each finding was checked against the code, or by applying the step as throwaway code, before it was written.

### Commit reviewer

No findings. The types-and-host step, then the client step, then the cancel step were each applied as throwaway code on the branch's base: `tsc --noEmit` is clean after each, and the suites pass. The guide, testbed and version steps depend only on the first.

### Test writer

#### RESOLVED: The testbed's cancel would send a result its log never shows
`ai-panel.tsx` resolves a canceled request with a bare `resolve`, bypassing `settle`, which is what logs "out aiActionResult". The client now posts that result, so the log would hide a message that was sent. The testbed step now settles through `settle`.

The mutation checks hold: deleting the host's `confirmationId` copy fails "passes the host a result's changeId and confirmationId" and the late-report test; putting back either cancel guard fails exactly the three rewritten tests.

### Senior Engineer

#### RESOLVED: Prose that states the old contract outside the guide's two rules
`AiManager.cancelAction`'s docstring says the interactive "applies nothing, unless it already applied the change, which then arrives through onLateActionResult", and the guide's section 5 rows for `aiActions` and `aiActionResult` list the fields without the new ones. Added to the cancel step and the guide step. A search of `lara-typescript/src`, the package README and `docs/` finds no other file that describes the cancel contract or the action fields.

#### RESOLVED: `kind`'s meaning sat on the type alias, not the field (R4)
R4 asks for a comment on each new field. The comment moved to `IAiActionDeclaration.kind`; the alias is bare, like `AiActionStatus`.

### Operator

No findings. The publish scripts were run as `npm run build` on the base (each publish script runs it first) and pass with `NODE_OPTIONS=--openssl-legacy-provider`; the release steps keep publishing, tagging and the consumer pull requests with Doug, and tag only finals, as the README requires.

### Round 2: Release Operator

#### RESOLVED: Release step 3 left Wildfire on 1.16.0
See the matching entry in `requirements.md`: the client bundled into Wildfire is what sends the result after a cancel, and 1.16.0 still drops it, so step 3 now pins Wildfire to the prerelease as R23 says, and step 6 moves it from that pin.

### Round 2: Senior Engineer

#### RESOLVED: A test block's title would still state the old contract
`ai-manager.spec.ts` groups the late-result tests under `describe("late applied results")`; after the cancel step it also holds the test that reports a late `declined`. The cancel step now renames it `describe("late results")`.

The code steps were applied again as throwaway code on the base (types, payload checks, host copy and late branch, client guard and fallback) with two extra tests: a Wildfire-shaped handler that resolves `declined` with `changes`, `changeId` and `confirmationId` when canceled is posted whole after `cancelAiAction`, and its unclonable twin falls back to `failed` with both ids; a timed-out request carrying `label` posts the label, and its late `declined` with both ids (plus an undefined field) reaches `onLateActionResult` once, with the ids and without the extra field. Both passed, exactly the three tests named in the cancel step failed, and `tsc --noEmit` and tslint on the non-test sources were clean.

### Round 3: Senior Engineer (prose)

#### RESOLVED: The guide's new rule read a missing `confirmationId` as "never shown" for every interactive
The **Setting changes** rule said "a result without it was never shown to the student" and, in the next sentence, that all four fields are optional. An interactive that confirms with the student but does not send `confirmationId` (any interactive written before this story) sends results without it, so a host following the first sentence would treat its confirmed results as never shown. The sentence is true of Wildfire (`docs/setting-actions.md` says it of Wildfire's own results) but not of the protocol; it now applies only to an interactive that sends `confirmationId`.

#### RESOLVED: The guide's section 5 `aiAction` row did not get `label`
The step added the new fields to the section 5 rows for `aiActions` (`kind`) and `aiActionResult` (the ids), but not to the `aiAction` row (line 215 of the guide: "ask the interactive to apply one of its declared actions, keyed by a `hostRequestId`; answered by `aiActionResult`"), which carries `label`. Added, so the catalog lists all four fields.

### Round 3: Commit reviewer

No findings. The four code steps (types, payload checks, the host's id copy and late branch, the client's guard and fallback) and the new tests were applied verbatim from this spec as throwaway code on the base and then reverted: `npx tsc --noEmit -p .` and `npx tslint -p . 'src/interactive-api-*/**/*.ts'` are clean, and `npx jest src/interactive-api-client src/interactive-api-host` runs 351 tests (the base's 348 plus the three new ones) with exactly the three tests the cancel step names failing. Deleting the host's `confirmationId` copy fails "passes the host a result's changeId and confirmationId" and "reports an applied result that arrives after cancelAction or the timeout, once", as the first step says.

### Round 4: Test writer

#### RESOLVED: The fallback test lost its result without ids, so a defaulted id passed
The client step added ids to both handler results of "answers without the unsendable details", leaving no fallback without ids, which R19 asks to pin. Applied as throwaway code with the fallback mutated to `changeId: result.changeId ?? hostRequestId`: all 136 client tests passed. With h2 kept bare and h3 carrying both ids, the mutation fails that test and the unmutated code passes (tslint clean). The step now says so.

### Round 4: Senior Engineer (prose)

#### RESOLVED: The guide's new rule said a result that is not `applied` has nothing applied
The **Setting changes** rule ended "record the attempted change with nothing applied", but Wildfire's `failed` comes from `plan.apply` throwing after the student pressed Apply (`setting-actions.ts`, the `catch` that returns `failed` with the shown changes), and its `docs/setting-actions.md` says part of them may already be in the model. The clause is gone; the rule now says only that the host can record the change that was attempted.

#### RESOLVED: The new prose said a result always follows a cancel
The guide's rewritten **Actions** rule and the `cancelAction` docstring said the interactive "still sends its result" and that it "then arrives", but a client on 1.16.0 or earlier keeps the `applied`-only guard (`api.ts`, `if (cancellation.canceled && result.status !== "applied")`), and Wildfire pins 1.16.0 until its move to the prerelease. The rule now names that, and the docstring says "any result it still sends".
