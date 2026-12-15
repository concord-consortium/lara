import {
  IEndGuidanceStepMessage, IGuidanceStepStatusMessage, IGuidanceTarget, IShowGuidanceStepMessage
} from "../interactive-api-shared/types";
import { IInteractivePhone } from "./interactive-phone";
import { PendingRequests } from "./pending-requests";
import { postSafely } from "./post-safely";
import { isGuidanceStepStatusMessage, isGuidanceTargetsMessage } from "./payload-checks";

export type GuidanceStepInput = Omit<IShowGuidanceStepMessage, "stepId">;
type GuidanceHostSideStatus = "timeout" | "gone" | "unsupported" | "ended" | "sendFailed";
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
const guidanceListenedMessages = ["guidanceTargets", "guidanceStepStatus"];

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
    if (previous && previous.phone !== phone) {
      guidanceListenedMessages.forEach(message => previous.phone.removeListener(message));
    }
    this.interactives.set(interactiveId, { phone, supported: false, targets: [] });
    phone.addListener("guidanceTargets", (content?: unknown) => this.handleTargets(interactiveId, content));
    phone.addListener("guidanceStepStatus", (content?: unknown) => this.handleStatus(interactiveId, content));
    // Last, so a callback that removes the interactive also takes these listeners away.
    if (previous && previous.targets.length > 0) {
      this.options.onTargetsChange?.(interactiveId, []);
    }
  }

  public removeInteractive(interactiveId: string) {
    const entry = this.interactives.get(interactiveId);
    if (!entry) {
      return;
    }
    this.settleAll(interactiveId);
    guidanceListenedMessages.forEach(message => entry.phone.removeListener(message));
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
    if (!postSafely(entry.phone, "showGuidanceStep", message)) {
      entry.activeStepId = undefined;
      this.pending.settle(stepId, { status: "sendFailed" });
      this.finish(stepId, { status: "sendFailed" });
    }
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
    postSafely(entry.phone, "endGuidanceStep", message);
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
    // Status order: waiting at most once and only before shown, shown at most once, and cannotShow only instead of
    // shown. A cannotShow after shown reads as dismissed, so result and finished always agree.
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
