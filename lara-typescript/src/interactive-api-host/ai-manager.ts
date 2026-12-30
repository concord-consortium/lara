import {
  AiReplyError, AiTurnError, IAiActionDeclaration, IAiActionRequest, IAiActionResultMessage,
  IAiReplyMessage, IAiReplyStatusMessage, IAiRunState, IAiTurnStartedResponse, ICancelAiActionMessage,
  IGetAiContextMessage, IStartAiTurnRequest, JsonObject
} from "../interactive-api-shared/types";
import { IInteractivePhone } from "./interactive-phone";
import { PendingRequests } from "./pending-requests";
import { postSafely } from "./post-safely";
import {
  isAiActionResultMessage, isAiActionsMessage, isAiContextMessage, isAiReplyStatusMessage, isStartAiTurnRequest
} from "./payload-checks";

type HostSideStatus = "timeout" | "gone" | "unsupported" | "sendFailed";
export type AiContextResult = { status: "ok"; context: JsonObject; run?: IAiRunState } | { status: HostSideStatus };
export type AiActionReport = Omit<IAiActionResultMessage, "hostRequestId">;
export type AiActionOutcome = AiActionReport | { status: HostSideStatus | "canceled" };
export interface IRequestedAiAction {
  hostRequestId: string;           // for cancelAction
  result: Promise<AiActionOutcome>;
}
export type AiTurnRequest = Omit<IStartAiTurnRequest, "requestId">;
export type AiTurnDecision = { turnId: string } | { error: AiTurnError; message?: string };
export type AiTurnHandler = (interactiveId: string, request: AiTurnRequest) => AiTurnDecision | Promise<AiTurnDecision>;
export type AiReplyContent = { text: string } | { noReply: true } | { error: AiReplyError };

export interface IAiManagerOptions {
  contextTimeoutMs?: number;
  actionTimeoutMs?: number;
  onActionsChange?: (interactiveId: string, actions: IAiActionDeclaration[]) => void;
  onContextChange?: (interactiveId: string, context: JsonObject | undefined) => void;
  // Without a handler every turn is answered "unavailable".
  onTurnRequest?: AiTurnHandler;
  // Each run state an interactive reports, and undefined when it reloads or is removed.
  onRunChange?: (interactiveId: string, run: IAiRunState | undefined) => void;
  // Whether the student was shown a reply this manager sent with text.
  onReplyStatus?: (interactiveId: string, status: IAiReplyStatusMessage) => void;
  // The result of an action the host withdrew (cancelAction or its timeout), once: applied with what changed if the
  // change was made first, otherwise what the interactive did, with confirmationId when its confirmation had opened.
  onLateActionResult?: (interactiveId: string, hostRequestId: string, result: AiActionReport) => void;
}
export const defaultAiContextTimeout = 5000;    // ms
export const defaultAiActionTimeout = 120000;   // ms; the interactive may wait for the student to confirm

interface IAiInteractive {
  phone: IInteractivePhone;
  generation: number;
  supported: boolean;
  actions: IAiActionDeclaration[];
  context?: JsonObject;
  run?: IAiRunState;
}

// Any thrown value gives a message, even one String() cannot convert.
const errorMessage = (e: unknown) => {
  try {
    return e instanceof Error ? e.message : String(e);
  } catch {
    return "The turn handler failed.";
  }
};

const aiListenedMessages = ["aiActions", "aiContext", "startAiTurn", "aiActionResult", "aiReplyStatus"];

/**
 * Host side of the AI messages. Which backend a turn goes to is the host's business (onTurnRequest). Listens only
 * to its own messages; the host forwards supportedFeatures.aiConversation with setSupported().
 */
export class AiManager {
  private interactives = new Map<string, IAiInteractive>();
  private turns = new Map<string, { interactiveId: string; generation: number }>();
  private repliesAwaitingStatus = new Map<string, { interactiveId: string; generation: number }>();
  private contextRequests = new PendingRequests<AiContextResult>();
  private actionRequests = new PendingRequests<AiActionOutcome>();
  // Withdrawn actions whose interactive may still report a result, by hostRequestId.
  private withdrawnActions = new Map<string, string>();
  // Manager-wide, so an id removed and added again never reuses a generation an old turn still holds.
  private nextGeneration = 1;

  constructor(private options: IAiManagerOptions = {}) {}

  /** Call on every "hello": a second call for an id resets it, since the interactive reloaded. */
  public addInteractive(interactiveId: string, phone: IInteractivePhone) {
    const previous = this.interactives.get(interactiveId);
    this.settleAll(interactiveId);
    if (previous && previous.phone !== phone) {
      aiListenedMessages.forEach(message => previous.phone.removeListener(message));
    }
    const generation = this.nextGeneration++;
    this.interactives.set(interactiveId, { phone, generation, supported: false, actions: [] });
    phone.addListener("aiActions", (content?: unknown) => this.handleActions(interactiveId, content));
    phone.addListener("aiContext", (content?: unknown) => this.handleContext(interactiveId, content));
    phone.addListener("startAiTurn", (content?: unknown) => this.handleTurn(interactiveId, generation, content));
    phone.addListener("aiActionResult", (content?: unknown) => this.handleActionResult(interactiveId, content));
    phone.addListener("aiReplyStatus", (content?: unknown) => this.handleReplyStatus(interactiveId, content));
    // Last, so a callback that removes the interactive also takes these listeners away.
    if (previous?.actions.length) {
      this.options.onActionsChange?.(interactiveId, []);
    }
    if (previous?.context) {
      this.options.onContextChange?.(interactiveId, undefined);
    }
    if (previous?.run) {
      this.options.onRunChange?.(interactiveId, undefined);
    }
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
    if (entry.run) {
      this.options.onRunChange?.(interactiveId, undefined);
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

  public getRun(interactiveId: string): IAiRunState | undefined {
    return this.interactives.get(interactiveId)?.run;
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
    if (!postSafely(entry.phone, "getAiContext", message)) {
      this.contextRequests.settle(hostRequestId, { status: "sendFailed" });
    }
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
      this.withdraw(entry.phone, interactiveId, hostRequestId);
      return { status: "timeout" };
    });
    const message: IAiActionRequest = { ...request, hostRequestId };
    if (!postSafely(entry.phone, "aiAction", message)) {
      this.actionRequests.settle(hostRequestId, { status: "sendFailed" });
    }
    return { hostRequestId, result };
  }

  /**
   * Withdraws a pending action: the interactive closes its confirmation and applies nothing, and any result it still
   * sends, applied or not, arrives through onLateActionResult.
   */
  public cancelAction(interactiveId: string, hostRequestId: string) {
    const entry = this.interactives.get(interactiveId);
    if (entry && this.actionRequests.settle(hostRequestId, { status: "canceled" }, interactiveId)) {
      this.withdraw(entry.phone, interactiveId, hostRequestId);
    }
  }

  /**
   * Sends the reply for a turn accepted with replyTo "interactive". False when the turn is unknown (including
   * until aiTurnStarted is posted, a few microtasks after its handler returns, and when aiTurnStarted could not be
   * sent), when its interactive was removed or reloaded since, or when the reply could not be sent.
   */
  public sendReply(turnId: string, reply: AiReplyContent): boolean {
    const turn = this.turns.get(turnId);
    this.turns.delete(turnId);
    const entry = turn && this.interactives.get(turn.interactiveId);
    if (!turn || !entry || entry.generation !== turn.generation) {
      return false;
    }
    const message: IAiReplyMessage = { turnId, ...reply };
    if (!postSafely(entry.phone, "aiReply", message)) {
      return false;
    }
    if ("text" in reply) {
      this.repliesAwaitingStatus.set(turnId, turn);
    }
    return true;
  }

  private withdraw(phone: IInteractivePhone, interactiveId: string, hostRequestId: string) {
    this.withdrawnActions.set(hostRequestId, interactiveId);
    const message: ICancelAiActionMessage = { hostRequestId };
    postSafely(phone, "cancelAiAction", message);
  }

  private handleActionResult(interactiveId: string, content: unknown) {
    if (!isAiActionResultMessage(content)) {
      return;
    }
    // Built field by field, so top-level fields the protocol does not define never reach the host.
    const result: AiActionReport = { status: content.status };
    if (content.reason !== undefined) {
      result.reason = content.reason;
    }
    if (content.changes !== undefined) {
      result.changes = content.changes;
    }
    if (content.changeId !== undefined) {
      result.changeId = content.changeId;
    }
    if (content.confirmationId !== undefined) {
      result.confirmationId = content.confirmationId;
    }
    const { hostRequestId } = content;
    if (this.actionRequests.settle(hostRequestId, result, interactiveId)) {
      return;
    }
    if (this.withdrawnActions.get(hostRequestId) === interactiveId) {
      this.withdrawnActions.delete(hostRequestId);
      this.options.onLateActionResult?.(interactiveId, hostRequestId, result);
    }
  }

  private settleAll(interactiveId: string) {
    this.contextRequests.settleAll(interactiveId, { status: "gone" });
    this.actionRequests.settleAll(interactiveId, { status: "gone" });
    this.withdrawnActions.forEach((id, hostRequestId) => {
      if (id === interactiveId) {
        this.withdrawnActions.delete(hostRequestId);
      }
    });
    [this.turns, this.repliesAwaitingStatus].forEach(map => {
      const stale: string[] = [];
      map.forEach((turn, turnId) => {
        if (turn.interactiveId === interactiveId) {
          stale.push(turnId);
        }
      });
      stale.forEach(turnId => map.delete(turnId));
    });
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
    if (this.interactives.get(interactiveId) !== entry) {
      return;
    }
    // The run is kept until the next one, so a push without it leaves it as it was.
    if (content.run) {
      entry.run = content.run;
      this.options.onRunChange?.(interactiveId, content.run);
    }
    if (content.hostRequestId) {
      const result: AiContextResult = { status: "ok", context: content.context, run: entry.run };
      this.contextRequests.settle(content.hostRequestId, result, interactiveId);
    }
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

  private async handleTurn(interactiveId: string, generation: number, content: unknown) {
    if (!isStartAiTurnRequest(content)) {
      return;
    }
    // Built field by field, so top-level fields the protocol does not define never reach the host.
    const { requestId } = content;
    const request: AiTurnRequest = { targetId: content.targetId, replyTo: content.replyTo };
    if (content.text !== undefined) {
      request.text = content.text;
    }
    if (content.context !== undefined) {
      request.context = content.context;
    }
    if (request.context) {
      this.handleContext(interactiveId, { context: request.context });
      if (this.interactives.get(interactiveId)?.generation !== generation) {
        return;
      }
    }
    let decision: AiTurnDecision;
    try {
      decision = this.options.onTurnRequest
        ? await this.options.onTurnRequest(interactiveId, request)
        : { error: "unavailable" };
    } catch (e) {
      decision = { error: "failed", message: errorMessage(e) };
    }
    const entry = this.interactives.get(interactiveId);
    if (!entry || entry.generation !== generation) {
      return;
    }
    const response: IAiTurnStartedResponse = { requestId, ...decision };
    // A turn the interactive never heard about gets no reply.
    const sent = postSafely(entry.phone, "aiTurnStarted", response);
    if (sent && "turnId" in decision && request.replyTo === "interactive") {
      this.turns.set(decision.turnId, { interactiveId, generation });
    }
  }
}
