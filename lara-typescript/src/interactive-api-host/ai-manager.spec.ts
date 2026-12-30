import { AiManager, AiTurnDecision, defaultAiActionTimeout, defaultAiContextTimeout } from "./ai-manager";
import { IInteractivePhone } from "./interactive-phone";

class MockPhone implements IInteractivePhone {
  public posts: Array<{ message: string; content: any }> = [];
  public failing: string[] = [];
  private listeners: Record<string, (content?: any) => void> = {};
  public post(message: string, content?: any) {
    if (this.failing.includes(message)) {
      throw new Error("could not be cloned");
    }
    this.posts.push({ message, content });
  }
  public addListener(message: string, callback: (content?: any) => void) { this.listeners[message] = callback; }
  public removeListener(message: string) { delete this.listeners[message]; }
  public fakeMessage(message: string, content?: any) { this.listeners[message]?.(content); }
  public get listenerNames() { return Object.keys(this.listeners).sort(); }
  public postsOf(message: string) { return this.posts.filter(p => p.message === message); }
}

const flush = async () => {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
  }
};

const track = <T>(promise: Promise<T>) => {
  const fn = jest.fn();
  promise.then(fn);
  return fn;
};

const setWind = { name: "setWind", label: "Set wind", parameters: { type: "object" } };
const turn = (requestId: number, extra: Record<string, any> = {}) =>
  ({ requestId, text: "Why?", targetId: "help", replyTo: "interactive", ...extra });

describe("AiManager", () => {
  let phone: MockPhone;
  let onActionsChange: jest.Mock;
  let onContextChange: jest.Mock;
  let manager: AiManager;

  const ready = (id = "a", p = phone) => {
    manager.addInteractive(id, p);
    manager.setSupported(id, true);
    p.fakeMessage("aiActions", { actions: [setWind] });
  };

  beforeEach(() => {
    jest.useFakeTimers();
    phone = new MockPhone();
    onActionsChange = jest.fn();
    onContextChange = jest.fn();
    manager = new AiManager({ contextTimeoutMs: 1000, actionTimeoutMs: 2000, onActionsChange, onContextChange });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it("detaches the old phone when an id is added again with another phone", () => {
    const oldPhone = new MockPhone();
    manager.addInteractive("a", oldPhone);
    manager.addInteractive("a", phone);
    expect(oldPhone.listenerNames).toEqual([]);
    oldPhone.fakeMessage("aiActions", { actions: [setWind] });
    expect(manager.getActions("a")).toEqual([]);
    manager.removeInteractive("a");
    expect(phone.listenerNames).toEqual([]);
  });

  it("passes the host only the protocol's fields of a turn and an action result", async () => {
    const onTurnRequest = jest.fn((): AiTurnDecision => ({ turnId: "t1" }));
    manager = new AiManager({ onTurnRequest });
    ready();
    const wire = JSON.parse(
      '{"__proto__": {"injected": true}, "requestId": 7, "targetId": "help", "replyTo": "chat", "extra": 1}');
    phone.fakeMessage("startAiTurn", wire);
    await flush();
    const request = (onTurnRequest.mock.calls[0] as any[])[1];
    expect(Object.getPrototypeOf(request)).toBe(Object.prototype);
    expect(request).toEqual({ targetId: "help", replyTo: "chat" });
    expect(Object.keys(request).sort()).toEqual(["replyTo", "targetId"]);

    const action = manager.requestAction("a", { name: "setWind", parameters: {} });
    phone.fakeMessage("aiActionResult", JSON.parse(
      `{"__proto__": {"injected": true}, "hostRequestId": "${action.hostRequestId}", "status": "declined", "x": 1}`));
    const result = await action.result;
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(Object.keys(result)).toEqual(["status"]);
  });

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

  it("registers no listeners when a reset callback removes the interactive during a reload", async () => {
    for (const reset of ["actions", "context", "run"]) {
      const onTurnRequest = jest.fn(() => ({ turnId: "t1" }));
      const remove = (id: string, value: unknown) => {
        if (value === undefined || (Array.isArray(value) && value.length === 0)) {
          manager.removeInteractive(id);
        }
      };
      phone = new MockPhone();
      manager = new AiManager({
        onTurnRequest,
        onActionsChange: reset === "actions" ? remove : undefined,
        onContextChange: reset === "context" ? remove : undefined,
        onRunChange: reset === "run" ? remove : undefined
      });
      ready();
      phone.fakeMessage("aiContext", { context: { wind: 3 }, run: { state: "running", runId: "r1" } });
      manager.addInteractive("a", phone);
      expect(phone.listenerNames).toEqual([]);
      phone.fakeMessage("startAiTurn", turn(1));
      await flush();
      expect(onTurnRequest).not.toHaveBeenCalled();
    }
  });

  it("reports no run after an onContextChange callback removes the interactive", () => {
    const onRunChange = jest.fn();
    manager = new AiManager({
      onRunChange, onContextChange: (id, context) => context && manager.removeInteractive(id)
    });
    ready();
    phone.fakeMessage("aiContext", { context: { wind: 3 }, run: { state: "running", runId: "r1" } });
    expect(manager.getRun("a")).toBeUndefined();
    expect(onRunChange).not.toHaveBeenCalled();
  });

  it("registers exactly the five AI messages", () => {
    manager.addInteractive("a", phone);
    expect(phone.listenerNames).toEqual(["aiActionResult", "aiActions", "aiContext", "aiReplyStatus", "startAiTurn"]);
  });

  it("uses the default timeouts when none are given", async () => {
    manager = new AiManager();
    ready();
    const context = track(manager.requestContext("a"));
    const action = track(manager.requestAction("a", { name: "setWind", parameters: {} }).result);
    jest.advanceTimersByTime(defaultAiContextTimeout - 1);
    await flush();
    expect(context).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    await flush();
    expect(context).toHaveBeenCalledWith({ status: "timeout" });
    jest.advanceTimersByTime(defaultAiActionTimeout - defaultAiContextTimeout - 1);
    await flush();
    expect(action).not.toHaveBeenCalled();
    expect(phone.postsOf("cancelAiAction")).toEqual([]);
    jest.advanceTimersByTime(1);
    await flush();
    expect(action).toHaveBeenCalledWith({ status: "timeout" });
    expect(phone.postsOf("cancelAiAction")).toHaveLength(1);
  });

  it("settles pending requests gone on removeInteractive, posting no cancel", async () => {
    ready();
    const context = manager.requestContext("a");
    const action = manager.requestAction("a", { name: "setWind", parameters: {} });
    manager.removeInteractive("a");
    await expect(context).resolves.toEqual({ status: "gone" });
    await expect(action.result).resolves.toEqual({ status: "gone" });
    expect(phone.postsOf("cancelAiAction")).toEqual([]);
  });

  describe("actions and context", () => {
    it("stores and reports valid payloads and drops invalid ones", () => {
      manager.addInteractive("a", phone);
      phone.fakeMessage("aiActions", { actions: [setWind] });
      expect(manager.getActions("a")).toEqual([setWind]);
      expect(onActionsChange).toHaveBeenCalledWith("a", [setWind]);
      phone.fakeMessage("aiActions", { actions: [{ name: "x" }] });
      expect(manager.getActions("a")).toEqual([setWind]);
      expect(onActionsChange).toHaveBeenCalledTimes(1);

      phone.fakeMessage("aiContext", { context: { wind: 3 } });
      expect(manager.getContext("a")).toEqual({ wind: 3 });
      expect(onContextChange).toHaveBeenCalledWith("a", { wind: 3 });
      phone.fakeMessage("aiContext", { context: [] });
      expect(manager.getContext("a")).toEqual({ wind: 3 });
      expect(onContextChange).toHaveBeenCalledTimes(1);
    });

    it("replaces the stored context with a turn's context", async () => {
      ready();
      phone.fakeMessage("aiContext", { context: { wind: 3 } });
      phone.fakeMessage("startAiTurn", turn(1, { context: { wind: 5 } }));
      await flush();
      expect(manager.getContext("a")).toEqual({ wind: 5 });
      expect(onContextChange).toHaveBeenLastCalledWith("a", { wind: 5 });
    });

    it("clears both and reports [] and undefined on a reload and on removeInteractive", () => {
      ready();
      phone.fakeMessage("aiContext", { context: { wind: 3 } });
      manager.addInteractive("a", phone);
      expect(manager.getActions("a")).toEqual([]);
      expect(manager.getContext("a")).toBeUndefined();
      expect(onActionsChange).toHaveBeenLastCalledWith("a", []);
      expect(onContextChange).toHaveBeenLastCalledWith("a", undefined);

      phone.fakeMessage("aiActions", { actions: [setWind] });
      phone.fakeMessage("aiContext", { context: { wind: 3 } });
      onActionsChange.mockClear();
      onContextChange.mockClear();
      manager.removeInteractive("a");
      expect(manager.getActions("a")).toEqual([]);
      expect(manager.getContext("a")).toBeUndefined();
      expect(onActionsChange).toHaveBeenCalledWith("a", []);
      expect(onContextChange).toHaveBeenCalledWith("a", undefined);
      expect(phone.listenerNames).toEqual([]);
      expect(() => manager.removeInteractive("a")).not.toThrow();
    });

    it("reports nothing on a reload when nothing was declared", () => {
      manager.addInteractive("a", phone);
      manager.addInteractive("a", phone);
      manager.removeInteractive("a");
      expect(onActionsChange).not.toHaveBeenCalled();
      expect(onContextChange).not.toHaveBeenCalled();
    });
  });

  it("settles a request only from the interactive it was made to", async () => {
    const phoneB = new MockPhone();
    ready();
    ready("b", phoneB);
    const context = track(manager.requestContext("a"));
    const action = manager.requestAction("a", { name: "setWind", parameters: {} });
    const actionResult = track(action.result);
    const contextId = phone.postsOf("getAiContext")[0].content.hostRequestId;

    phoneB.fakeMessage("aiContext", { context: { forged: true }, hostRequestId: contextId });
    phoneB.fakeMessage("aiActionResult", { hostRequestId: action.hostRequestId, status: "applied" });
    await flush();
    expect(context).not.toHaveBeenCalled();
    expect(actionResult).not.toHaveBeenCalled();

    phone.fakeMessage("aiContext", { context: { wind: 3 }, hostRequestId: contextId });
    phone.fakeMessage("aiActionResult", { hostRequestId: action.hostRequestId, status: "declined" });
    await flush();
    expect(context).toHaveBeenCalledWith({ status: "ok", context: { wind: 3 } });
    expect(actionResult).toHaveBeenCalledWith({ status: "declined" });
  });

  describe("requestContext", () => {
    it("settles gone for an unknown id and unsupported before setSupported, without posting", async () => {
      await expect(manager.requestContext("x")).resolves.toEqual({ status: "gone" });
      manager.addInteractive("a", phone);
      await expect(manager.requestContext("a")).resolves.toEqual({ status: "unsupported" });
      expect(phone.posts).toEqual([]);
    });

    it("posts getAiContext and resolves ok with the matching answer, updating getContext", async () => {
      ready();
      const result = track(manager.requestContext("a"));
      const posted = phone.postsOf("getAiContext");
      expect(posted).toHaveLength(1);
      const hostRequestId = posted[0].content.hostRequestId;
      expect(typeof hostRequestId).toBe("string");
      phone.fakeMessage("aiContext", { context: { wind: 1 }, hostRequestId: "unknown" });
      await flush();
      expect(result).not.toHaveBeenCalled();
      phone.fakeMessage("aiContext", { context: { wind: 3 }, hostRequestId });
      await flush();
      expect(result).toHaveBeenCalledWith({ status: "ok", context: { wind: 3 } });
      expect(manager.getContext("a")).toEqual({ wind: 3 });
    });

    it("settles gone on a reload without posting again", async () => {
      ready();
      const result = manager.requestContext("a");
      manager.addInteractive("a", phone);
      await expect(result).resolves.toEqual({ status: "gone" });
      expect(phone.postsOf("getAiContext")).toHaveLength(1);
    });

    it("resolves ok with the interactive's current run", async () => {
      ready();
      phone.fakeMessage("aiContext", { context: { wind: 1 }, run: { state: "running", runId: "r1" } });
      const result = manager.requestContext("a");
      const hostRequestId = phone.postsOf("getAiContext")[0].content.hostRequestId;
      phone.fakeMessage("aiContext", { context: { wind: 3 }, hostRequestId });
      await expect(result).resolves.toEqual({
        status: "ok", context: { wind: 3 }, run: { state: "running", runId: "r1" }
      });
    });

    it("resolves timeout with no answer", async () => {
      ready();
      const result = track(manager.requestContext("a"));
      jest.advanceTimersByTime(999);
      await flush();
      expect(result).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      await flush();
      expect(result).toHaveBeenCalledWith({ status: "timeout" });
    });
  });

  describe("requestAction", () => {
    it("refuses an undeclared name without posting", async () => {
      ready();
      const action = manager.requestAction("a", { name: "reset", parameters: {} });
      expect(typeof action.hostRequestId).toBe("string");
      await expect(action.result).resolves.toEqual({ status: "refused", reason: "undeclared" });
      expect(phone.posts).toEqual([]);
    });

    it("settles gone for an unknown id and unsupported before setSupported, without posting", async () => {
      await expect(manager.requestAction("x", { name: "setWind", parameters: {} }).result)
        .resolves.toEqual({ status: "gone" });
      manager.addInteractive("a", phone);
      phone.fakeMessage("aiActions", { actions: [setWind] });
      await expect(manager.requestAction("a", { name: "setWind", parameters: {} }).result)
        .resolves.toEqual({ status: "unsupported" });
      expect(phone.posts).toEqual([]);
    });

    it("posts aiAction and resolves with the result minus its hostRequestId", async () => {
      ready();
      const action = manager.requestAction("a", { name: "setWind", parameters: { speed: 3 }, turnId: "t1" });
      expect(phone.postsOf("aiAction")).toEqual([{
        message: "aiAction",
        content: { name: "setWind", parameters: { speed: 3 }, turnId: "t1", hostRequestId: action.hostRequestId }
      }]);
      const changes = [{ field: "wind", from: 1, to: 3 }];
      phone.fakeMessage("aiActionResult", { hostRequestId: action.hostRequestId, status: "applied", changes });
      await expect(action.result).resolves.toEqual({ status: "applied", changes });
    });

    it("drops a malformed result and settles on a later valid one", async () => {
      ready();
      const action = manager.requestAction("a", { name: "setWind", parameters: {} });
      const result = track(action.result);
      phone.fakeMessage("aiActionResult", { hostRequestId: action.hostRequestId, status: "done" });
      phone.fakeMessage("aiActionResult",
        { hostRequestId: action.hostRequestId, status: "applied", changes: [{ to: 3 }] });
      await flush();
      expect(result).not.toHaveBeenCalled();
      phone.fakeMessage("aiActionResult", { hostRequestId: action.hostRequestId, status: "declined" });
      await flush();
      expect(result).toHaveBeenCalledWith({ status: "declined" });
    });

    it("settles gone on a reload and posts no cancel", async () => {
      ready();
      const action = manager.requestAction("a", { name: "setWind", parameters: {} });
      manager.addInteractive("a", phone);
      await expect(action.result).resolves.toEqual({ status: "gone" });
      expect(phone.postsOf("cancelAiAction")).toEqual([]);
    });

    it("posts cancelAiAction and settles timeout after actionTimeoutMs", async () => {
      ready();
      const action = manager.requestAction("a", { name: "setWind", parameters: {} });
      jest.advanceTimersByTime(2000);
      await expect(action.result).resolves.toEqual({ status: "timeout" });
      expect(phone.postsOf("cancelAiAction")).toEqual([
        { message: "cancelAiAction", content: { hostRequestId: action.hostRequestId } }
      ]);
    });
  });

  describe("late results", () => {
    let onLateActionResult: jest.Mock;
    beforeEach(() => {
      onLateActionResult = jest.fn();
      manager = new AiManager({ actionTimeoutMs: 2000, onLateActionResult });
      ready();
    });
    const changes = [{ field: "wind", from: 1, to: 3 }];

    it("reports an applied result that arrives after cancelAction or the timeout, once", async () => {
      const canceled = manager.requestAction("a", { name: "setWind", parameters: {} });
      manager.cancelAction("a", canceled.hostRequestId);
      const timedOut = manager.requestAction("a", { name: "setWind", parameters: {} });
      jest.advanceTimersByTime(2000);
      await expect(timedOut.result).resolves.toEqual({ status: "timeout" });
      phone.fakeMessage("aiActionResult", { hostRequestId: canceled.hostRequestId, status: "applied", changes });
      phone.fakeMessage("aiActionResult", { hostRequestId: canceled.hostRequestId, status: "applied", changes });
      phone.fakeMessage("aiActionResult",
        { hostRequestId: timedOut.hostRequestId, status: "applied", changeId: "c2", confirmationId: "c2-c1" });
      expect(onLateActionResult.mock.calls).toEqual([
        ["a", canceled.hostRequestId, { status: "applied", changes }],
        ["a", timedOut.hostRequestId, { status: "applied", changeId: "c2", confirmationId: "c2-c1" }]
      ]);
      await expect(canceled.result).resolves.toEqual({ status: "canceled" });
    });

    it("reports a late result whatever its status, once, and ignores one from another interactive or after a reload",
      () => {
      const other = new MockPhone();
      ready("b", other);
      const declined = manager.requestAction("a", { name: "setWind", parameters: {} });
      manager.cancelAction("a", declined.hostRequestId);
      phone.fakeMessage("aiActionResult", { hostRequestId: declined.hostRequestId, status: "declined" });
      phone.fakeMessage("aiActionResult", { hostRequestId: declined.hostRequestId, status: "applied" });
      const elsewhere = manager.requestAction("a", { name: "setWind", parameters: {} });
      manager.cancelAction("a", elsewhere.hostRequestId);
      other.fakeMessage("aiActionResult", { hostRequestId: elsewhere.hostRequestId, status: "applied" });
      const reloaded = manager.requestAction("a", { name: "setWind", parameters: {} });
      manager.cancelAction("a", reloaded.hostRequestId);
      ready();
      phone.fakeMessage("aiActionResult", { hostRequestId: reloaded.hostRequestId, status: "applied" });
      expect(onLateActionResult.mock.calls).toEqual([["a", declined.hostRequestId, { status: "declined" }]]);
    });

    it("does not report a result that settles a pending request", () => {
      const action = manager.requestAction("a", { name: "setWind", parameters: {} });
      phone.fakeMessage("aiActionResult", { hostRequestId: action.hostRequestId, status: "applied", changes });
      expect(onLateActionResult).not.toHaveBeenCalled();
    });
  });

  describe("when a post fails", () => {
    it("settles a context or action request that cannot be sent as sendFailed, and posts no cancel", async () => {
      ready();
      phone.failing = ["getAiContext", "aiAction"];
      await expect(manager.requestContext("a")).resolves.toEqual({ status: "sendFailed" });
      const action = manager.requestAction("a", { name: "setWind", parameters: {} });
      await expect(action.result).resolves.toEqual({ status: "sendFailed" });
      jest.advanceTimersByTime(defaultAiActionTimeout);
      expect(phone.postsOf("cancelAiAction")).toEqual([]);
    });

    it("still settles a canceled or timed-out action when cancelAiAction cannot be sent", async () => {
      ready();
      const canceled = manager.requestAction("a", { name: "setWind", parameters: {} });
      const timedOut = manager.requestAction("a", { name: "setWind", parameters: {} });
      phone.failing = ["cancelAiAction"];
      expect(() => manager.cancelAction("a", canceled.hostRequestId)).not.toThrow();
      await expect(canceled.result).resolves.toEqual({ status: "canceled" });
      jest.advanceTimersByTime(2000);
      await expect(timedOut.result).resolves.toEqual({ status: "timeout" });
    });

    it("refuses a reply for a turn whose aiTurnStarted, or whose reply, could not be sent", async () => {
      const onReplyStatus = jest.fn();
      manager = new AiManager({ onTurnRequest: () => ({ turnId: "t1" }), onReplyStatus });
      ready();
      phone.failing = ["aiTurnStarted"];
      phone.fakeMessage("startAiTurn", turn(1));
      await flush();
      expect(manager.sendReply("t1", { text: "Unheard." })).toBe(false);

      manager = new AiManager({ onTurnRequest: () => ({ turnId: "t2" }), onReplyStatus });
      phone.failing = [];
      ready();
      phone.fakeMessage("startAiTurn", turn(2));
      await flush();
      phone.failing = ["aiReply"];
      expect(manager.sendReply("t2", { text: "Lost." })).toBe(false);
      phone.fakeMessage("aiReplyStatus", { turnId: "t2", shown: true });
      expect(onReplyStatus).not.toHaveBeenCalled();
    });
  });

  describe("cancelAction", () => {
    it("posts cancelAiAction, settles canceled, and ignores a late result", async () => {
      ready();
      const action = manager.requestAction("a", { name: "setWind", parameters: {} });
      manager.cancelAction("a", action.hostRequestId);
      await expect(action.result).resolves.toEqual({ status: "canceled" });
      expect(phone.postsOf("cancelAiAction")).toEqual([
        { message: "cancelAiAction", content: { hostRequestId: action.hostRequestId } }
      ]);
      phone.fakeMessage("aiActionResult", { hostRequestId: action.hostRequestId, status: "applied" });
      await expect(action.result).resolves.toEqual({ status: "canceled" });
    });

    it("posts nothing for a finished or unknown request", async () => {
      ready();
      const action = manager.requestAction("a", { name: "setWind", parameters: {} });
      phone.fakeMessage("aiActionResult", { hostRequestId: action.hostRequestId, status: "declined" });
      manager.cancelAction("a", action.hostRequestId);
      manager.cancelAction("a", "unknown");
      manager.cancelAction("x", action.hostRequestId);
      expect(phone.postsOf("cancelAiAction")).toEqual([]);
    });

    it("naming another interactive posts nothing and leaves the request pending", async () => {
      const phoneB = new MockPhone();
      ready();
      ready("b", phoneB);
      const action = manager.requestAction("a", { name: "setWind", parameters: {} });
      const result = track(action.result);
      manager.cancelAction("b", action.hostRequestId);
      await flush();
      expect(phone.postsOf("cancelAiAction")).toEqual([]);
      expect(phoneB.postsOf("cancelAiAction")).toEqual([]);
      expect(result).not.toHaveBeenCalled();
      phone.fakeMessage("aiActionResult", { hostRequestId: action.hostRequestId, status: "applied" });
      await flush();
      expect(result).toHaveBeenCalledWith({ status: "applied" });
    });
  });

  describe("turns", () => {
    const startTurn = async (extra: Record<string, any> = {}, p = phone) => {
      p.fakeMessage("startAiTurn", turn(7, extra));
      await flush();
      return p.postsOf("aiTurnStarted").map(m => m.content);
    };

    it("answers unavailable with no handler", async () => {
      ready();
      expect(await startTurn()).toEqual([{ requestId: 7, error: "unavailable" }]);
    });

    it("answers with an accepting handler's turnId, sync and async", async () => {
      const onTurnRequest = jest.fn((): AiTurnDecision => ({ turnId: "t1" }));
      manager = new AiManager({ onTurnRequest });
      ready();
      expect(await startTurn()).toEqual([{ requestId: 7, turnId: "t1" }]);
      const { requestId, ...request } = turn(7);
      expect(onTurnRequest).toHaveBeenCalledWith("a", request);

      phone.posts = [];
      manager = new AiManager({ onTurnRequest: async () => ({ turnId: "t2" }) });
      ready();
      expect(await startTurn()).toEqual([{ requestId: 7, turnId: "t2" }]);
    });

    it("passes a refusing handler's error and message through", async () => {
      manager = new AiManager({ onTurnRequest: () => ({ error: "unavailable", message: "Offline" }) });
      ready();
      expect(await startTurn()).toEqual([{ requestId: 7, error: "unavailable", message: "Offline" }]);
    });

    it("answers failed when the handler throws or rejects", async () => {
      manager = new AiManager({ onTurnRequest: () => { throw new Error("broken"); } });
      ready();
      expect(await startTurn()).toEqual([{ requestId: 7, error: "failed", message: "broken" }]);

      phone.posts = [];
      manager = new AiManager({ onTurnRequest: () => Promise.reject("down") });
      ready();
      expect(await startTurn()).toEqual([{ requestId: 7, error: "failed", message: "down" }]);

      phone.posts = [];
      manager = new AiManager({ onTurnRequest: () => Promise.reject(Object.create(null)) });
      ready();
      expect(await startTurn()).toEqual([{ requestId: 7, error: "failed", message: "The turn handler failed." }]);
    });

    it("passes the turn's targetId to the handler as sent", async () => {
      const onTurnRequest = jest.fn(() => ({ turnId: "t1" }));
      manager = new AiManager({ onTurnRequest });
      ready();
      await startTurn({ targetId: "hazbot-help-button" });
      expect((onTurnRequest.mock.calls[0] as any[])[1].targetId).toBe("hazbot-help-button");
    });

    it("does not start a turn whose context made onContextChange remove the interactive", async () => {
      const onTurnRequest = jest.fn(() => ({ turnId: "t1" }));
      manager = new AiManager({
        onTurnRequest, onContextChange: (id, context) => context && manager.removeInteractive(id)
      });
      ready();
      expect(await startTurn({ context: { wind: 3 } })).toEqual([]);
      expect(onTurnRequest).not.toHaveBeenCalled();
    });

    it("gives an invalid startAiTurn no answer", async () => {
      const onTurnRequest = jest.fn(() => ({ turnId: "t1" }));
      manager = new AiManager({ onTurnRequest });
      ready();
      expect(await startTurn({ replyTo: undefined })).toEqual([]);
      expect(onTurnRequest).not.toHaveBeenCalled();
    });

    it("posts no aiTurnStarted to the new client when the handler resolves after a reload", async () => {
      let accept: (decision: AiTurnDecision) => void = () => undefined;
      manager = new AiManager({ onTurnRequest: () => new Promise(resolve => accept = resolve) });
      ready();
      phone.fakeMessage("startAiTurn", turn(7));
      await flush();
      manager.addInteractive("a", phone);
      accept({ turnId: "t1" });
      await flush();
      expect(phone.postsOf("aiTurnStarted")).toEqual([]);
      expect(manager.sendReply("t1", { text: "Hi" })).toBe(false);
    });
  });

  describe("replies", () => {
    const accepting = () => {
      manager = new AiManager({ onTurnRequest: () => ({ turnId: "t1" }) });
      ready();
    };
    const startTurn = async (extra: Record<string, any> = {}) => {
      phone.fakeMessage("startAiTurn", turn(7, extra));
      await flush();
    };

    it("posts aiReply once for an interactive turn", async () => {
      accepting();
      await startTurn();
      expect(manager.sendReply("t1", { text: "Because." })).toBe(true);
      expect(manager.sendReply("t1", { text: "Again." })).toBe(false);
      expect(phone.postsOf("aiReply")).toEqual([{ message: "aiReply", content: { turnId: "t1", text: "Because." } }]);
    });

    it("sends a noReply reply", async () => {
      accepting();
      await startTurn();
      expect(manager.sendReply("t1", { noReply: true })).toBe(true);
      expect(phone.postsOf("aiReply")).toEqual([{ message: "aiReply", content: { turnId: "t1", noReply: true } }]);
    });

    it("sends an error reply", async () => {
      accepting();
      await startTurn();
      expect(manager.sendReply("t1", { error: "failed" })).toBe(true);
      expect(phone.postsOf("aiReply")).toEqual([{ message: "aiReply", content: { turnId: "t1", error: "failed" } }]);
    });

    it("refuses a chat turn's id and an unknown id", async () => {
      accepting();
      await startTurn({ replyTo: "chat" });
      expect(manager.sendReply("t1", { text: "Hi" })).toBe(false);
      expect(manager.sendReply("nope", { text: "Hi" })).toBe(false);
      expect(phone.postsOf("aiReply")).toEqual([]);
    });

    it("refuses an old turn's reply after a reload", async () => {
      accepting();
      await startTurn();
      manager.addInteractive("a", phone);
      expect(manager.sendReply("t1", { text: "Hi" })).toBe(false);
      expect(phone.postsOf("aiReply")).toEqual([]);
    });

    it("forgets a reloaded or removed interactive's turns and unreported replies", async () => {
      const phoneB = new MockPhone();
      let next = 1;
      manager = new AiManager({ onTurnRequest: () => ({ turnId: `t${next++}` }) });
      ready();
      ready("b", phoneB);
      await startTurn();
      await startTurn();
      phoneB.fakeMessage("startAiTurn", turn(7));
      await flush();
      manager.sendReply("t1", { text: "Because." });
      const internals = manager as any;
      expect(internals.turns.size).toBe(2);
      expect(internals.repliesAwaitingStatus.size).toBe(1);
      manager.addInteractive("a", phone);
      expect(Array.from(internals.turns.keys())).toEqual(["t3"]);
      expect(internals.repliesAwaitingStatus.size).toBe(0);
      manager.removeInteractive("b");
      expect(internals.turns.size).toBe(0);
    });

    it("refuses an old turn's reply after removeInteractive and addInteractive of the same id", async () => {
      accepting();
      await startTurn();
      manager.removeInteractive("a");
      manager.addInteractive("a", phone);
      expect(manager.sendReply("t1", { text: "Hi" })).toBe(false);
      expect(phone.postsOf("aiReply")).toEqual([]);
    });

    it("refuses a reply sent before the handler returns, and posts one sent later after aiTurnStarted", async () => {
      const early: boolean[] = [];
      manager = new AiManager({
        onTurnRequest: () => {
          early.push(manager.sendReply("t1", { text: "Too soon." }));
          setTimeout(() => manager.sendReply("t1", { text: "Later." }), 0);
          return { turnId: "t1" };
        }
      });
      ready();
      await startTurn();
      expect(early).toEqual([false]);
      expect(phone.postsOf("aiReply")).toEqual([]);
      jest.advanceTimersByTime(0);
      expect(phone.posts.filter(p => p.message === "aiTurnStarted" || p.message === "aiReply").map(p => p.message))
        .toEqual(["aiTurnStarted", "aiReply"]);
      expect(phone.postsOf("aiReply")[0].content).toEqual({ turnId: "t1", text: "Later." });
    });
  });

  describe("run state", () => {
    let onRunChange: jest.Mock;
    beforeEach(() => {
      onRunChange = jest.fn();
      manager = new AiManager({ onRunChange, onContextChange });
      ready();
    });

    it("stores a pushed run and keeps it through a push without one", () => {
      const run = { state: "running", runId: "r1" };
      phone.fakeMessage("aiContext", { context: { wind: 1 }, run });
      expect(manager.getRun("a")).toEqual(run);
      expect(onRunChange).toHaveBeenCalledWith("a", run);
      phone.fakeMessage("aiContext", { context: { wind: 2 } });
      expect(manager.getRun("a")).toEqual(run);
      expect(manager.getContext("a")).toEqual({ wind: 2 });
      expect(onRunChange).toHaveBeenCalledTimes(1);
    });

    it("drops a push whose run has an unknown state whole", () => {
      const run = { state: "running", runId: "r1" };
      phone.fakeMessage("aiContext", { context: { wind: 1 }, run });
      onContextChange.mockClear();
      phone.fakeMessage("aiContext", { context: { wind: 2 }, run: { state: "stopped", runId: "r1" } });
      expect(manager.getRun("a")).toEqual(run);
      expect(manager.getContext("a")).toEqual({ wind: 1 });
      expect(onRunChange).toHaveBeenCalledTimes(1);
      expect(onContextChange).not.toHaveBeenCalled();
    });

    it("clears the run and reports undefined on a reload and on removeInteractive", () => {
      phone.fakeMessage("aiContext", { context: {}, run: { state: "idle" } });
      manager.addInteractive("a", phone);
      expect(manager.getRun("a")).toBeUndefined();
      expect(onRunChange).toHaveBeenLastCalledWith("a", undefined);

      phone.fakeMessage("aiContext", { context: {}, run: { state: "paused", runId: "r2" } });
      onRunChange.mockClear();
      manager.removeInteractive("a");
      expect(manager.getRun("a")).toBeUndefined();
      expect(onRunChange).toHaveBeenCalledWith("a", undefined);
    });

    it("reports nothing on a reload when no run was pushed", () => {
      manager.addInteractive("a", phone);
      manager.removeInteractive("a");
      expect(onRunChange).not.toHaveBeenCalled();
    });
  });

  describe("reply status", () => {
    let onReplyStatus: jest.Mock;
    let nextTurn: number;
    beforeEach(() => {
      onReplyStatus = jest.fn();
      nextTurn = 1;
      manager = new AiManager({ onReplyStatus, onTurnRequest: () => ({ turnId: `t${nextTurn++}` }) });
      ready();
    });
    const startTurn = async (p = phone) => {
      p.fakeMessage("startAiTurn", turn(7));
      await flush();
    };

    it("passes on the status of a reply sent with text, once", async () => {
      await startTurn();
      manager.sendReply("t1", { text: "Because." });
      phone.fakeMessage("aiReplyStatus", { turnId: "t1", shown: "yes" });
      phone.fakeMessage("aiReplyStatus", { turnId: "t1", shown: true });
      phone.fakeMessage("aiReplyStatus", { turnId: "t1", shown: false });
      expect(onReplyStatus).toHaveBeenCalledTimes(1);
      expect(onReplyStatus).toHaveBeenCalledWith("a", { turnId: "t1", shown: true });
    });

    it("ignores a status for a noReply turn, an error reply, an unsent reply and an unknown turn", async () => {
      await startTurn();
      await startTurn();
      await startTurn();
      manager.sendReply("t1", { noReply: true });
      manager.sendReply("t2", { error: "failed" });
      ["t1", "t2", "t3", "unknown"].forEach(turnId => phone.fakeMessage("aiReplyStatus", { turnId, shown: true }));
      expect(onReplyStatus).not.toHaveBeenCalled();
    });

    it("ignores a status from another interactive", async () => {
      const phoneB = new MockPhone();
      ready("b", phoneB);
      await startTurn();
      manager.sendReply("t1", { text: "Because." });
      phoneB.fakeMessage("aiReplyStatus", { turnId: "t1", shown: true });
      expect(onReplyStatus).not.toHaveBeenCalled();
      phone.fakeMessage("aiReplyStatus", { turnId: "t1", shown: true });
      expect(onReplyStatus).toHaveBeenCalledWith("a", { turnId: "t1", shown: true });
    });

    it("ignores a status after a reload", async () => {
      await startTurn();
      manager.sendReply("t1", { text: "Because." });
      manager.addInteractive("a", phone);
      phone.fakeMessage("aiReplyStatus", { turnId: "t1", shown: true });
      expect(onReplyStatus).not.toHaveBeenCalled();
    });
  });
});
