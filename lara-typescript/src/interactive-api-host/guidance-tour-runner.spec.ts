import { GuidanceManager, GuidanceStepEnd } from "./guidance-manager";
import {
  GuidanceTourRunner, GuidanceTourStepCheck, IGuidanceTour, IGuidanceTourStep, IHostGuidanceStep
} from "./guidance-tour-runner";
import { IGuidanceTourPosition } from "../interactive-api-shared/types";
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
  public postsOf(message: string) { return this.posts.filter(p => p.message === message); }
  public get lastStepId(): string {
    const steps = this.postsOf("showGuidanceStep");
    return steps[steps.length - 1].content.stepId;
  }
  public status(status: string, reason?: string) {
    const stepId = this.lastStepId;
    this.fakeMessage("guidanceStepStatus", reason === undefined ? { stepId, status } : { stepId, status, reason });
  }
}

interface IDrawnStep {
  step: IGuidanceTourStep;
  position: IGuidanceTourPosition;
  end: jest.Mock;
  settle: (end: GuidanceStepEnd) => void;
  fail: () => void;
}

const createDrawer = () => {
  const drawn: IDrawnStep[] = [];
  const draw = jest.fn((step: IGuidanceTourStep, position: IGuidanceTourPosition): IHostGuidanceStep => {
    let settle: (end: GuidanceStepEnd) => void = () => undefined;
    let fail: () => void = () => undefined;
    const finished = new Promise<GuidanceStepEnd>((resolve, reject) => {
      settle = resolve;
      fail = () => reject(new Error("drawer failed"));
    });
    const end = jest.fn();
    drawn.push({ step, position, end, settle, fail });
    return { finished, end };
  });
  return { drawn, draw };
};

const flush = async () => {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
};

const target = (id: string) => ({ id, label: id, visible: true });

describe("GuidanceTourRunner", () => {
  let manager: GuidanceManager;
  let phoneA: MockPhone;
  let phoneB: MockPhone;

  const addInteractive = (id: string, phone: MockPhone, targets: string[]) => {
    manager.addInteractive(id, phone);
    manager.setSupported(id, true);
    phone.fakeMessage("guidanceTargets", { targets: targets.map(target) });
  };
  const track = <T>(promise: Promise<T>) => {
    const fn = jest.fn();
    promise.then(fn);
    return fn;
  };

  const stepA: IGuidanceTourStep = { interactiveId: "a", targetId: "wind", text: "Set the wind.", advance: "button" };
  const hostStep: IGuidanceTourStep = { targetId: "chat", text: "Ask here.", advance: "button" };
  const stepB: IGuidanceTourStep = { interactiveId: "b", targetId: "start", text: "Press Start.", advance: "button" };
  const threeSteps: IGuidanceTour = { tourId: "tour1", steps: [stepA, hostStep, stepB] };

  beforeEach(() => {
    jest.useFakeTimers();
    manager = new GuidanceManager({ stepTimeoutMs: 1000 });
    phoneA = new MockPhone();
    phoneB = new MockPhone();
    addInteractive("a", phoneA, ["wind"]);
    addInteractive("b", phoneB, ["start"]);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const runThreeSteps = async (runner: GuidanceTourRunner, drawn: IDrawnStep[]) => {
    const end = track(runner.start(threeSteps));
    await flush();
    expect(runner.running).toBe(true);
    const postedA = phoneA.postsOf("showGuidanceStep");
    expect(postedA).toHaveLength(1);
    const { stepId: stepIdA, ...contentA } = postedA[0].content;
    expect(contentA).toEqual({
      targetId: "wind", text: "Set the wind.", advance: "button", tour: { tourId: "tour1", index: 0, count: 3 }
    });
    expect("interactiveId" in postedA[0].content).toBe(false);
    phoneA.status("shown");
    phoneA.status("completed");
    await flush();

    expect(drawn).toHaveLength(1);
    expect(drawn[0].step).toEqual(hostStep);
    expect(drawn[0].position).toEqual({ tourId: "tour1", index: 1, count: 3 });
    expect(phoneB.postsOf("showGuidanceStep")).toEqual([]);
    drawn[0].settle({ status: "completed" });
    await flush();

    const postedB = phoneB.postsOf("showGuidanceStep");
    expect(postedB).toHaveLength(1);
    expect(postedB[0].content.tour).toEqual({ tourId: "tour1", index: 2, count: 3 });
    phoneB.status("completed");
    await flush();
    expect(end).toHaveBeenCalledWith({ status: "completed" });
    expect(runner.running).toBe(false);
  };

  it("runs a three-step tour across interactives and the host in order", async () => {
    const { drawn, draw } = createDrawer();
    await runThreeSteps(new GuidanceTourRunner(manager, { showHostStep: draw }), drawn);
  });

  it("resolves dismissed with the step's index and reason", async () => {
    const runner = new GuidanceTourRunner(manager);
    const end = runner.start(threeSteps);
    await flush();
    phoneA.status("dismissed", "replaced");
    await expect(end).resolves.toEqual({ status: "dismissed", index: 0, reason: "replaced" });
    expect(runner.running).toBe(false);
  });

  it("neither advances nor fails while a waiting step is held past the step timeout", async () => {
    const { draw } = createDrawer();
    const runner = new GuidanceTourRunner(manager, { showHostStep: draw });
    const end = track(runner.start(threeSteps));
    await flush();
    phoneA.status("waiting");
    jest.advanceTimersByTime(60000);
    await flush();
    expect(end).not.toHaveBeenCalled();
    expect(draw).not.toHaveBeenCalled();
    phoneA.status("shown");
    phoneA.status("completed");
    await flush();
    expect(draw).toHaveBeenCalledTimes(1);
  });

  describe("cancel", () => {
    it("during an interactive step posts endGuidanceStep for it and resolves canceled", async () => {
      const runner = new GuidanceTourRunner(manager);
      const end = runner.start(threeSteps);
      await flush();
      phoneA.status("shown");
      runner.cancel();
      await expect(end).resolves.toEqual({ status: "canceled", index: 0 });
      expect(phoneA.postsOf("endGuidanceStep")).toEqual([
        { message: "endGuidanceStep", content: { stepId: phoneA.lastStepId } }
      ]);
      expect(runner.running).toBe(false);
    });

    it("during a host step calls end once and resolves even if finished never settles", async () => {
      const { drawn, draw } = createDrawer();
      const runner = new GuidanceTourRunner(manager, { showHostStep: draw });
      const end = runner.start({ tourId: "t", steps: [hostStep, stepA] });
      await flush();
      runner.cancel();
      await expect(end).resolves.toEqual({ status: "canceled", index: 0 });
      expect(drawn[0].end).toHaveBeenCalledTimes(1);
      runner.cancel();
      expect(drawn[0].end).toHaveBeenCalledTimes(1);
      expect(phoneA.postsOf("showGuidanceStep")).toEqual([]);
    });

    it("does nothing with no tour running", () => {
      const runner = new GuidanceTourRunner(manager);
      expect(() => runner.cancel()).not.toThrow();
      expect(runner.running).toBe(false);
    });
  });

  describe("cancel or start from inside the drawer", () => {
    const reentrantDrawer = (onSecondDraw: (runner: GuidanceTourRunner) => void) => {
      const ends: jest.Mock[] = [];
      let runner: GuidanceTourRunner;
      const draw = (): IHostGuidanceStep => {
        const end = jest.fn();
        ends.push(end);
        if (ends.length === 2) {
          onSecondDraw(runner);
          return { finished: new Promise<GuidanceStepEnd>(() => undefined), end };
        }
        return { finished: Promise.resolve<GuidanceStepEnd>({ status: "completed" }), end };
      };
      runner = new GuidanceTourRunner(manager, { showHostStep: draw });
      return { runner, ends };
    };
    const twoHostSteps: IGuidanceTour = { tourId: "t", steps: [hostStep, hostStep] };

    it("cancel() ends that step once and resolves canceled, leaving the earlier step alone", async () => {
      const { runner, ends } = reentrantDrawer(r => r.cancel());
      await expect(runner.start(twoHostSteps)).resolves.toEqual({ status: "canceled", index: 1 });
      expect(ends[1]).toHaveBeenCalledTimes(1);
      expect(ends[0]).not.toHaveBeenCalled();
      expect(runner.running).toBe(false);
    });

    it("start() of another tour ends that step once and resolves the first tour canceled", async () => {
      const second: IGuidanceTour = { tourId: "t2", steps: [stepA] };
      let secondEnd: Promise<any> | undefined;
      const { runner, ends } = reentrantDrawer(r => { secondEnd = r.start(second); });
      await expect(runner.start(twoHostSteps)).resolves.toEqual({ status: "canceled", index: 1 });
      expect(ends[1]).toHaveBeenCalledTimes(1);
      expect(ends[0]).not.toHaveBeenCalled();
      await flush();
      expect(runner.running).toBe(true);
      phoneA.status("completed");
      await expect(secondEnd).resolves.toEqual({ status: "completed" });
    });
  });

  describe("a drawer whose end() throws", () => {
    const throwingEnd = () => { throw new Error("cannot clean up"); };

    it("still lets cancel() return and the tour resolve canceled", async () => {
      const runner = new GuidanceTourRunner(manager, {
        showHostStep: () => ({ finished: new Promise<GuidanceStepEnd>(() => undefined), end: throwingEnd })
      });
      const end = runner.start({ tourId: "t", steps: [hostStep] });
      await flush();
      expect(() => runner.cancel()).not.toThrow();
      await expect(end).resolves.toEqual({ status: "canceled", index: 0 });
    });

    it("still resolves canceled when the drawer cancels before returning and finished rejects", async () => {
      let runner: GuidanceTourRunner;
      const draw = (): IHostGuidanceStep => {
        runner.cancel();
        return { finished: Promise.reject(new Error("gone")), end: throwingEnd };
      };
      runner = new GuidanceTourRunner(manager, { showHostStep: draw });
      await expect(runner.start({ tourId: "t", steps: [hostStep] })).resolves.toEqual({ status: "canceled", index: 0 });
    });
  });

  it("runs only one tour when taking the old step down starts another", async () => {
    const shown: string[] = [];
    let runner: GuidanceTourRunner;
    let nested: Promise<any> | undefined;
    const draw = (step: IGuidanceTourStep, position: IGuidanceTourPosition): IHostGuidanceStep => {
      shown.push(position.tourId);
      const end = () => {
        if (position.tourId === "first") {
          nested = runner.start({ tourId: "nested", steps: [hostStep] });
        }
      };
      return { finished: new Promise<GuidanceStepEnd>(() => undefined), end };
    };
    runner = new GuidanceTourRunner(manager, { showHostStep: draw });
    const first = runner.start({ tourId: "first", steps: [hostStep] });
    await flush();
    const second = runner.start({ tourId: "second", steps: [hostStep] });
    await expect(first).resolves.toEqual({ status: "canceled", index: 0 });
    await expect(second).resolves.toEqual({ status: "canceled", index: 0 });
    await flush();
    expect(shown).toEqual(["first", "nested"]);
    expect(runner.running).toBe(true);
    runner.cancel();
    await expect(nested).resolves.toEqual({ status: "canceled", index: 0 });
  });

  it("starting a second tour resolves the first canceled and runs the second", async () => {
    const runner = new GuidanceTourRunner(manager);
    const first = runner.start({ tourId: "t1", steps: [stepA] });
    await flush();
    const second = runner.start({ tourId: "t2", steps: [stepB] });
    await expect(first).resolves.toEqual({ status: "canceled", index: 0 });
    await flush();
    expect(runner.running).toBe(true);
    expect(phoneA.postsOf("endGuidanceStep")).toHaveLength(1);
    phoneB.status("completed");
    await expect(second).resolves.toEqual({ status: "completed" });
    expect(runner.running).toBe(false);
  });

  describe("when a post fails", () => {
    it("fails the tour as sendFailed when a step cannot be sent, and stops running", async () => {
      const runner = new GuidanceTourRunner(manager);
      phoneA.failing = ["showGuidanceStep"];
      await expect(runner.start(threeSteps)).resolves.toEqual(
        { status: "failed", index: 0, step: { status: "sendFailed" } });
      expect(runner.running).toBe(false);
    });

    it("still cancels, and starts another tour, when endGuidanceStep cannot be sent", async () => {
      const runner = new GuidanceTourRunner(manager);
      const first = runner.start({ tourId: "t1", steps: [stepA] });
      await flush();
      phoneA.status("shown");
      phoneA.failing = ["endGuidanceStep"];
      const second = track(runner.start({ tourId: "t2", steps: [stepB] }));
      await expect(first).resolves.toEqual({ status: "canceled", index: 0 });
      expect(() => runner.cancel()).not.toThrow();
      await flush();
      expect(second).toHaveBeenCalledWith({ status: "canceled", index: 0 });
      expect(runner.running).toBe(false);
    });
  });

  describe("interactives without guidance", () => {
    it("sends the step to the drawer with its interactiveId and posts nothing", async () => {
      manager.setSupported("a", false);
      const { drawn, draw } = createDrawer();
      const runner = new GuidanceTourRunner(manager, { showHostStep: draw });
      const end = runner.start({ tourId: "t", steps: [stepA] });
      await flush();
      expect(drawn).toHaveLength(1);
      expect(drawn[0].step).toEqual(stepA);
      expect(drawn[0].position).toEqual({ tourId: "t", index: 0, count: 1 });
      expect(phoneA.postsOf("showGuidanceStep")).toEqual([]);
      drawn[0].settle({ status: "completed" });
      await expect(end).resolves.toEqual({ status: "completed" });
    });

    it("fails such a step, and a host step, as unsupported with no drawer", async () => {
      manager.setSupported("a", false);
      const runner = new GuidanceTourRunner(manager);
      await expect(runner.start({ tourId: "t", steps: [stepA] }))
        .resolves.toEqual({ status: "failed", index: 0, step: { status: "unsupported" } });
      await expect(runner.start({ tourId: "t", steps: [hostStep] }))
        .resolves.toEqual({ status: "failed", index: 0, step: { status: "unsupported" } });
    });
  });

  it("fails on an undeclared target without showing the steps after it", async () => {
    const { draw } = createDrawer();
    const runner = new GuidanceTourRunner(manager, { showHostStep: draw });
    const end = runner.start({ tourId: "t", steps: [{ ...stepA, targetId: "rain" }, hostStep, stepB] });
    await expect(end).resolves.toEqual({
      status: "failed", index: 0, step: { status: "cannotShow", reason: "unknownTarget" }
    });
    expect(draw).not.toHaveBeenCalled();
    expect(phoneB.posts).toEqual([]);
  });

  it("fails as ended when another caller shows a step on the same interactive", async () => {
    const runner = new GuidanceTourRunner(manager);
    const end = runner.start(threeSteps);
    await flush();
    manager.showStep("a", { targetId: "wind", text: "Mine.", advance: "button" });
    await expect(end).resolves.toEqual({ status: "failed", index: 0, step: { status: "ended" } });
  });

  it("fails as gone when the interactive reloads during its step", async () => {
    const runner = new GuidanceTourRunner(manager);
    const end = runner.start(threeSteps);
    await flush();
    manager.addInteractive("a", phoneA);
    await expect(end).resolves.toEqual({ status: "failed", index: 0, step: { status: "gone" } });
  });

  it("fails the step as unsupported when the drawer throws or its finished rejects", async () => {
    const throwing = new GuidanceTourRunner(manager, { showHostStep: () => { throw new Error("no drawer"); } });
    await expect(throwing.start({ tourId: "t", steps: [hostStep] }))
      .resolves.toEqual({ status: "failed", index: 0, step: { status: "unsupported" } });
    expect(throwing.running).toBe(false);

    const { drawn, draw } = createDrawer();
    const rejecting = new GuidanceTourRunner(manager, { showHostStep: draw });
    const end = rejecting.start({ tourId: "t", steps: [hostStep] });
    await flush();
    drawn[0].fail();
    await expect(end).resolves.toEqual({ status: "failed", index: 0, step: { status: "unsupported" } });
    expect(rejecting.running).toBe(false);
  });

  describe("beforeStep", () => {
    it("is called once before each step, and nothing shows until it resolves", async () => {
      const { drawn, draw } = createDrawer();
      const checks: Array<{ step: IGuidanceTourStep; position: IGuidanceTourPosition; allow: () => void }> = [];
      const beforeStep: GuidanceTourStepCheck = (step, position) =>
        new Promise<boolean>(resolve => checks.push({ step, position, allow: () => resolve(true) }));
      const runner = new GuidanceTourRunner(manager, { showHostStep: draw, beforeStep });
      const end = track(runner.start(threeSteps));
      await flush();
      expect(checks).toHaveLength(1);
      expect(checks[0].step).toEqual(stepA);
      expect(checks[0].position).toEqual({ tourId: "tour1", index: 0, count: 3 });
      expect(phoneA.posts).toEqual([]);
      checks[0].allow();
      await flush();
      phoneA.status("completed");
      await flush();
      expect(checks).toHaveLength(2);
      expect(checks[1].position).toEqual({ tourId: "tour1", index: 1, count: 3 });
      expect(draw).not.toHaveBeenCalled();
      checks[1].allow();
      await flush();
      drawn[0].settle({ status: "completed" });
      await flush();
      expect(checks).toHaveLength(3);
      expect(phoneB.posts).toEqual([]);
      checks[2].allow();
      await flush();
      phoneB.status("completed");
      await flush();
      expect(end).toHaveBeenCalledWith({ status: "completed" });
    });

    const failsAtStepOne = async (beforeStep: GuidanceTourStepCheck) => {
      const { draw } = createDrawer();
      const runner = new GuidanceTourRunner(manager, { showHostStep: draw, beforeStep });
      const end = track(runner.start(threeSteps));
      await flush();
      phoneA.status("completed");
      await flush();
      expect(end).toHaveBeenCalledWith({ status: "failed", index: 1, step: { status: "notPermitted" } });
      expect(phoneA.postsOf("showGuidanceStep")).toHaveLength(1);
      expect(draw).not.toHaveBeenCalled();
      expect(phoneB.posts).toEqual([]);
      expect(runner.running).toBe(false);
    };

    it("fails the tour as notPermitted when it resolves false", async () => {
      await failsAtStepOne((step, position) => position.index !== 1);
    });

    it("fails the same way when it throws or rejects", async () => {
      await failsAtStepOne((step, position) => {
        if (position.index === 1) {
          throw new Error("no");
        }
        return true;
      });
      phoneA.posts = [];
      await failsAtStepOne((step, position) => position.index === 1 ? Promise.reject(new Error("no")) : true);
    });

    it("is not called for a tour canceled before its first step", async () => {
      const checked: string[] = [];
      let runner: GuidanceTourRunner;
      const beforeStep: GuidanceTourStepCheck = (step, position) => {
        checked.push(position.tourId);
        return position.tourId === "second" ? new Promise<boolean>(() => undefined) : true;
      };
      const draw = (step: IGuidanceTourStep, position: IGuidanceTourPosition): IHostGuidanceStep => {
        const end = () => {
          if (position.tourId === "first") {
            runner.start({ tourId: "nested", steps: [hostStep] });
          }
        };
        return { finished: new Promise<GuidanceStepEnd>(() => undefined), end };
      };
      runner = new GuidanceTourRunner(manager, { showHostStep: draw, beforeStep });
      runner.start({ tourId: "first", steps: [hostStep] });
      await flush();
      const second = track(runner.start({ tourId: "second", steps: [hostStep] }));
      await flush();
      expect(second).toHaveBeenCalledWith({ status: "canceled", index: 0 });
      expect(checked).toEqual(["first", "nested"]);
      runner.cancel();
    });

    it("resolves canceled at once when canceled while a check never settles", async () => {
      const runner = new GuidanceTourRunner(manager, { beforeStep: () => new Promise<boolean>(() => undefined) });
      const end = runner.start(threeSteps);
      await flush();
      runner.cancel();
      await expect(end).resolves.toEqual({ status: "canceled", index: 0 });
      expect(phoneA.posts).toEqual([]);
    });
  });
});
