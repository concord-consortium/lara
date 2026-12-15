import { IAiReplyMessage } from "../interactive-api-shared/types";

export type AiReplyListener = (reply: IAiReplyMessage) => void;

/** Calls every callback even when one throws, then rethrows the first error. */
export const callEach = <T extends any[]>(callbacks: Array<(...args: T) => void>, ...args: T) => {
  let failure: { error: unknown } | undefined;
  callbacks.forEach(callback => {
    try {
      callback(...args);
    } catch (error) {
      failure = failure || { error };
    }
  });
  if (failure) {
    throw failure.error;
  }
};

/**
 * Delivers aiReply messages only for turns this client started with replyTo "interactive" and was given a turnId
 * for, once each. Replies for other turns (one the client timed out on, or one from before a reload) are dropped.
 */
export class AiReplyRouter {
  /** Whether the client's aiReply phone listener is registered; owned by the api helpers. */
  public receiving = false;
  private turnIds = new Set<string>();
  private listeners: AiReplyListener[] = [];

  public expect(turnId: string) {
    this.turnIds.add(turnId);
  }

  public get hasListeners() {
    return this.listeners.length > 0;
  }

  public get awaitingReplies() {
    return this.turnIds.size > 0;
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
    callEach(this.listeners, reply);
  }
}
