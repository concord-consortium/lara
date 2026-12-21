import { AiReplyRouter } from "./ai-replies";

describe("AiReplyRouter", () => {
  it("delivers only replies for expected turns, once each", () => {
    const router = new AiReplyRouter();
    const listener = jest.fn();
    router.add(listener);

    router.deliver({ turnId: "t1", text: "early" });
    expect(listener).not.toHaveBeenCalled();

    router.expect("t1");
    router.deliver({ turnId: "t1", text: "hello" });
    router.deliver({ turnId: "t1", text: "again" });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ turnId: "t1", text: "hello" });
  });

  it("ignores an undefined reply", () => {
    const router = new AiReplyRouter();
    const listener = jest.fn();
    router.add(listener);
    router.expect("t1");
    expect(() => router.deliver(undefined as any)).not.toThrow();
    expect(listener).not.toHaveBeenCalled();
  });

  it("tracks whether it has listeners", () => {
    const router = new AiReplyRouter();
    const listener = jest.fn();
    expect(router.hasListeners).toBe(false);
    router.add(listener);
    expect(router.hasListeners).toBe(true);
    router.remove(listener);
    expect(router.hasListeners).toBe(false);
  });
});
