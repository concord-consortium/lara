import { defaultGuidanceStepTimeout, GuidanceManager, GuidanceStepInput } from "./guidance-manager";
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
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
};

const target = { id: "wind", label: "Wind", visible: true };
const step: GuidanceStepInput = { targetId: "wind", title: "Wind", text: "Set the wind.", advance: "button" };

describe("GuidanceManager", () => {
  let phone: MockPhone;
  let onTargetsChange: jest.Mock;
  let onStepStatus: jest.Mock;
  let manager: GuidanceManager;

  const ready = () => {
    manager.addInteractive("a", phone);
    manager.setSupported("a", true);
    phone.fakeMessage("guidanceTargets", { targets: [target] });
  };
  const status = (stepId: string, s: string, reason?: string) =>
    phone.fakeMessage("guidanceStepStatus",
      reason === undefined ? { stepId, status: s } : { stepId, status: s, reason });
  const track = <T>(promise: Promise<T>) => {
    const fn = jest.fn();
    promise.then(fn);
    return fn;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    phone = new MockPhone();
    onTargetsChange = jest.fn();
    onStepStatus = jest.fn();
    manager = new GuidanceManager({ stepTimeoutMs: 1000, onTargetsChange, onStepStatus });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it("detaches the old phone when an id is added again with another phone", () => {
    const oldPhone = new MockPhone();
    manager.addInteractive("a", oldPhone);
    manager.addInteractive("a", phone);
    expect(oldPhone.listenerNames).toEqual([]);
    expect(phone.listenerNames).toEqual(["guidanceStepStatus", "guidanceTargets"]);
    oldPhone.fakeMessage("guidanceTargets", { targets: [target] });
    expect(manager.getTargets("a")).toEqual([]);
    manager.removeInteractive("a");
    expect(phone.listenerNames).toEqual([]);
  });

  it("registers no listeners when onTargetsChange removes the interactive during a reload", () => {
    manager = new GuidanceManager({
      onTargetsChange: (id, targets) => targets.length === 0 && manager.removeInteractive(id)
    });
    ready();
    manager.addInteractive("a", phone);
    expect(phone.listenerNames).toEqual([]);
  });

  describe("when a post fails", () => {
    it("settles a step whose showGuidanceStep cannot be sent as sendFailed and leaves no active step", async () => {
      ready();
      phone.failing = ["showGuidanceStep"];
      const shown = manager.showStep("a", { targetId: "wind", text: "Set the wind.", advance: "button" });
      await expect(shown.result).resolves.toEqual({ status: "sendFailed" });
      await expect(shown.finished).resolves.toEqual({ status: "sendFailed" });
      phone.failing = [];
      manager.showStep("a", { targetId: "wind", text: "Again.", advance: "button" });
      expect(phone.postsOf("endGuidanceStep")).toEqual([]);
    });

    it("still ends a shown step, and settles a timed-out one, when endGuidanceStep cannot be sent", async () => {
      ready();
      const shown = manager.showStep("a", { targetId: "wind", text: "Set the wind.", advance: "button" });
      status(shown.stepId, "shown");
      phone.failing = ["endGuidanceStep"];
      expect(() => manager.endStep("a", shown.stepId)).not.toThrow();
      await expect(shown.finished).resolves.toEqual({ status: "ended" });

      const late = manager.showStep("a", { targetId: "wind", text: "Late.", advance: "button" });
      jest.advanceTimersByTime(1000);
      await expect(late.result).resolves.toEqual({ status: "timeout" });
      await expect(late.finished).resolves.toEqual({ status: "timeout" });
    });
  });

  it("registers exactly the two guidance listeners", () => {
    manager.addInteractive("a", phone);
    expect(phone.listenerNames).toEqual(["guidanceStepStatus", "guidanceTargets"]);
  });

  describe("targets", () => {
    it("stores and reports a valid list and drops an invalid one", () => {
      manager.addInteractive("a", phone);
      phone.fakeMessage("guidanceTargets", { targets: [target] });
      expect(manager.getTargets("a")).toEqual([target]);
      expect(onTargetsChange).toHaveBeenCalledWith("a", [target]);
      phone.fakeMessage("guidanceTargets", { targets: [{ id: "wind" }] });
      expect(manager.getTargets("a")).toEqual([target]);
      expect(onTargetsChange).toHaveBeenCalledTimes(1);
    });

    it("empties the list and reports [] on a reload", () => {
      ready();
      manager.addInteractive("a", phone);
      expect(manager.getTargets("a")).toEqual([]);
      expect(onTargetsChange).toHaveBeenLastCalledWith("a", []);
    });

    it("does not report [] on a reload when no targets were declared", () => {
      manager.addInteractive("a", phone);
      manager.addInteractive("a", phone);
      expect(onTargetsChange).not.toHaveBeenCalled();
    });
  });

  describe("showStep without posting", () => {
    it("settles gone for an unknown interactive", async () => {
      const shown = manager.showStep("x", step);
      await expect(shown.result).resolves.toEqual({ status: "gone" });
      await expect(shown.finished).resolves.toEqual({ status: "gone" });
    });

    it("settles unsupported before setSupported", async () => {
      manager.addInteractive("a", phone);
      phone.fakeMessage("guidanceTargets", { targets: [target] });
      const shown = manager.showStep("a", step);
      await expect(shown.result).resolves.toEqual({ status: "unsupported" });
      manager.setSupported("a", false);
      await expect(manager.showStep("a", step).result).resolves.toEqual({ status: "unsupported" });
      expect(phone.posts).toEqual([]);
    });

    it("settles cannotShow with unknownTarget for an undeclared target", async () => {
      ready();
      const shown = manager.showStep("a", { ...step, targetId: "rain" });
      await expect(shown.result).resolves.toEqual({ status: "cannotShow", reason: "unknownTarget" });
      await expect(shown.finished).resolves.toEqual({ status: "cannotShow", reason: "unknownTarget" });
      expect(phone.posts).toEqual([]);
    });
  });

  it("posts the step, resolves shown, and clears the step on completed", async () => {
    ready();
    const shown = manager.showStep("a", step);
    expect(phone.posts).toEqual([{ message: "showGuidanceStep", content: { ...step, stepId: shown.stepId } }]);
    status(shown.stepId, "shown");
    await expect(shown.result).resolves.toEqual({ status: "shown" });
    status(shown.stepId, "completed");
    expect(onStepStatus).toHaveBeenLastCalledWith("a", { stepId: shown.stepId, status: "completed" });
    await expect(shown.finished).resolves.toEqual({ status: "completed" });
    manager.showStep("a", step);
    expect(phone.postsOf("endGuidanceStep")).toEqual([]);
  });

  it("drops an unknown or malformed status without settling the step", async () => {
    ready();
    const shown = manager.showStep("a", step);
    const result = track(shown.result);
    const finished = track(shown.finished);
    phone.fakeMessage("guidanceStepStatus", { stepId: shown.stepId, status: "previous" });
    phone.fakeMessage("guidanceStepStatus", { stepId: shown.stepId, status: "shown", reason: 3 });
    await flush();
    expect(onStepStatus).not.toHaveBeenCalled();
    expect(result).not.toHaveBeenCalled();
    expect(finished).not.toHaveBeenCalled();
    status(shown.stepId, "shown");
    await expect(shown.result).resolves.toEqual({ status: "shown" });
  });

  it("resolves cannotShow with its reason", async () => {
    ready();
    const shown = manager.showStep("a", step);
    status(shown.stepId, "cannotShow", "locked");
    await expect(shown.result).resolves.toEqual({ status: "cannotShow", reason: "locked" });
    await expect(shown.finished).resolves.toEqual({ status: "cannotShow", reason: "locked" });
    expect(onStepStatus).toHaveBeenCalledWith("a", { stepId: shown.stepId, status: "cannotShow", reason: "locked" });
  });

  it("passes dismissed with reason replaced on after shown and clears the step", async () => {
    ready();
    const shown = manager.showStep("a", step);
    status(shown.stepId, "shown");
    status(shown.stepId, "dismissed", "replaced");
    expect(onStepStatus)
      .toHaveBeenLastCalledWith("a", { stepId: shown.stepId, status: "dismissed", reason: "replaced" });
    await expect(shown.finished).resolves.toEqual({ status: "dismissed", reason: "replaced" });
    manager.showStep("a", step);
    expect(phone.postsOf("endGuidanceStep")).toEqual([]);
  });

  it("ends a pending step when another replaces it", async () => {
    ready();
    const first = manager.showStep("a", step);
    const second = manager.showStep("a", step);
    expect(phone.postsOf("endGuidanceStep"))
      .toEqual([{ message: "endGuidanceStep", content: { stepId: first.stepId } }]);
    await expect(first.result).resolves.toEqual({ status: "ended" });
    await expect(first.finished).resolves.toEqual({ status: "ended" });
    expect(second.stepId).not.toEqual(first.stepId);
  });

  it("times out an unanswered step, takes it down, and ignores a late shown", async () => {
    ready();
    const shown = manager.showStep("a", step);
    jest.advanceTimersByTime(1000);
    await expect(shown.result).resolves.toEqual({ status: "timeout" });
    await expect(shown.finished).resolves.toEqual({ status: "timeout" });
    expect(phone.postsOf("endGuidanceStep"))
      .toEqual([{ message: "endGuidanceStep", content: { stepId: shown.stepId } }]);
    status(shown.stepId, "shown");
    expect(onStepStatus).not.toHaveBeenCalled();
  });

  it("uses the default timeout when none is given", async () => {
    manager = new GuidanceManager();
    ready();
    const result = track(manager.showStep("a", step).result);
    jest.advanceTimersByTime(defaultGuidanceStepTimeout - 1);
    await flush();
    expect(result).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    await flush();
    expect(result).toHaveBeenCalledWith({ status: "timeout" });
  });

  it("ignores a status for a step that is not active, and settles a pending step gone on reload", async () => {
    ready();
    const shown = manager.showStep("a", step);
    status("other", "shown");
    expect(onStepStatus).not.toHaveBeenCalled();
    manager.addInteractive("a", phone);
    await expect(shown.result).resolves.toEqual({ status: "gone" });
    await expect(shown.finished).resolves.toEqual({ status: "gone" });
  });

  it("removeInteractive settles gone, removes both listeners, and reports [] for its targets", async () => {
    ready();
    const shown = manager.showStep("a", step);
    manager.removeInteractive("a");
    await expect(shown.result).resolves.toEqual({ status: "gone" });
    await expect(shown.finished).resolves.toEqual({ status: "gone" });
    expect(phone.listenerNames).toEqual([]);
    expect(manager.getTargets("a")).toEqual([]);
    expect(onTargetsChange).toHaveBeenLastCalledWith("a", []);
    expect(() => manager.removeInteractive("a")).not.toThrow();
  });

  it("settles a step only for its own interactive on reload", async () => {
    const other = new MockPhone();
    ready();
    manager.addInteractive("b", other);
    manager.setSupported("b", true);
    other.fakeMessage("guidanceTargets", { targets: [target] });
    const a = manager.showStep("a", step);
    const b = track(manager.showStep("b", step).finished);
    manager.addInteractive("a", phone);
    await expect(a.finished).resolves.toEqual({ status: "gone" });
    await flush();
    expect(b).not.toHaveBeenCalled();
  });

  describe("finished", () => {
    it("settles ended on endStep after shown while result stays shown", async () => {
      ready();
      const shown = manager.showStep("a", step);
      status(shown.stepId, "shown");
      manager.endStep("a", shown.stepId);
      await expect(shown.result).resolves.toEqual({ status: "shown" });
      await expect(shown.finished).resolves.toEqual({ status: "ended" });
      expect(phone.postsOf("endGuidanceStep")).toHaveLength(1);
    });

    it("does nothing for endStep on a step that is not active", () => {
      ready();
      const shown = manager.showStep("a", step);
      manager.endStep("a", "other");
      manager.endStep("x", shown.stepId);
      expect(phone.postsOf("endGuidanceStep")).toEqual([]);
    });

    it("stays pending after shown however long the student takes", async () => {
      ready();
      const shown = manager.showStep("a", step);
      status(shown.stepId, "shown");
      const finished = track(shown.finished);
      jest.advanceTimersByTime(10 * 60 * 1000);
      await flush();
      expect(finished).not.toHaveBeenCalled();
      expect(phone.postsOf("endGuidanceStep")).toEqual([]);
    });
  });

  describe("waiting", () => {
    it("stops the timer, and a later shown and completed settle the step", async () => {
      ready();
      const shown = manager.showStep("a", step);
      status(shown.stepId, "waiting");
      expect(onStepStatus).toHaveBeenCalledWith("a", { stepId: shown.stepId, status: "waiting" });
      const result = track(shown.result);
      jest.advanceTimersByTime(5000);
      await flush();
      expect(result).not.toHaveBeenCalled();
      expect(phone.postsOf("endGuidanceStep")).toEqual([]);
      status(shown.stepId, "shown");
      await expect(shown.result).resolves.toEqual({ status: "shown" });
      status(shown.stepId, "completed");
      await expect(shown.finished).resolves.toEqual({ status: "completed" });
    });

    it("then cannotShow settles both promises cannotShow", async () => {
      ready();
      const shown = manager.showStep("a", step);
      status(shown.stepId, "waiting");
      status(shown.stepId, "cannotShow", "hidden");
      await expect(shown.result).resolves.toEqual({ status: "cannotShow", reason: "hidden" });
      await expect(shown.finished).resolves.toEqual({ status: "cannotShow", reason: "hidden" });
    });

    it("then endStep settles both promises ended", async () => {
      ready();
      const shown = manager.showStep("a", step);
      status(shown.stepId, "waiting");
      manager.endStep("a", shown.stepId);
      await expect(shown.result).resolves.toEqual({ status: "ended" });
      await expect(shown.finished).resolves.toEqual({ status: "ended" });
    });

    it("after the timeout posts nothing and reaches no callback", () => {
      ready();
      const shown = manager.showStep("a", step);
      jest.advanceTimersByTime(1000);
      const posts = phone.posts.length;
      status(shown.stepId, "waiting");
      expect(phone.posts).toHaveLength(posts);
      expect(onStepStatus).not.toHaveBeenCalled();
    });

    it("after shown, with no earlier waiting, reaches no callback", () => {
      ready();
      const shown = manager.showStep("a", step);
      status(shown.stepId, "shown");
      onStepStatus.mockClear();
      status(shown.stepId, "waiting");
      expect(onStepStatus).not.toHaveBeenCalled();
    });

    it("drops a second waiting", () => {
      ready();
      const shown = manager.showStep("a", step);
      status(shown.stepId, "waiting");
      status(shown.stepId, "waiting");
      expect(onStepStatus).toHaveBeenCalledTimes(1);
    });
  });

  describe("status order", () => {
    it("reports a repeated shown once", () => {
      ready();
      const shown = manager.showStep("a", step);
      status(shown.stepId, "shown");
      status(shown.stepId, "shown");
      expect(onStepStatus).toHaveBeenCalledTimes(1);
    });

    it("reads cannotShow after shown as dismissed", async () => {
      ready();
      const shown = manager.showStep("a", step);
      status(shown.stepId, "shown");
      status(shown.stepId, "cannotShow", "hidden");
      await expect(shown.result).resolves.toEqual({ status: "shown" });
      await expect(shown.finished).resolves.toEqual({ status: "dismissed", reason: "hidden" });
      expect(onStepStatus)
        .toHaveBeenLastCalledWith("a", { stepId: shown.stepId, status: "dismissed", reason: "hidden" });
    });

    it("settles shown for a dismissed with no shown first", async () => {
      ready();
      const shown = manager.showStep("a", step);
      status(shown.stepId, "dismissed", "replaced");
      await expect(shown.result).resolves.toEqual({ status: "shown" });
      await expect(shown.finished).resolves.toEqual({ status: "dismissed", reason: "replaced" });
      expect(onStepStatus).toHaveBeenCalledTimes(1);
    });

    it("settles shown for a completed with no shown first", async () => {
      ready();
      const shown = manager.showStep("a", step);
      status(shown.stepId, "completed");
      await expect(shown.result).resolves.toEqual({ status: "shown" });
      await expect(shown.finished).resolves.toEqual({ status: "completed" });
    });

    it("leaves the next step unshown when a shown step is replaced", async () => {
      ready();
      const first = manager.showStep("a", step);
      status(first.stepId, "shown");
      const second = manager.showStep("a", step);
      await expect(first.finished).resolves.toEqual({ status: "ended" });
      status(second.stepId, "waiting");
      expect(onStepStatus).toHaveBeenLastCalledWith("a", { stepId: second.stepId, status: "waiting" });
    });
  });
});
