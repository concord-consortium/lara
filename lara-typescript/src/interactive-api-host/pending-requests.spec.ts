import { PendingRequests } from "./pending-requests";

describe("PendingRequests", () => {
  let pending: PendingRequests<string>;
  beforeEach(() => {
    jest.useFakeTimers();
    pending = new PendingRequests<string>();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it("hands out distinct ids", () => {
    const first = pending.nextId();
    const second = pending.nextId();
    expect(first).not.toEqual(second);
    expect(new PendingRequests<string>().nextId()).not.toEqual(first);
  });

  it("settles by id once, ignoring a second settle and the later timeout", async () => {
    const onTimeout = jest.fn(() => "timeout");
    const result = pending.add("a", "i1", 100, onTimeout);
    expect(pending.settle("a", "answered")).toBe(true);
    expect(pending.settle("a", "again")).toBe(false);
    jest.advanceTimersByTime(200);
    expect(onTimeout).not.toHaveBeenCalled();
    await expect(result).resolves.toBe("answered");
  });

  it("settles with the timeout's outcome", async () => {
    const result = pending.add("a", "i1", 100, () => "timeout");
    jest.advanceTimersByTime(100);
    await expect(result).resolves.toBe("timeout");
    expect(pending.settle("a", "late")).toBe(false);
  });

  it("settles only from the interactive the request was made to", async () => {
    const result = jest.fn();
    pending.add("a", "i1", 100, () => "timeout").then(result);
    expect(pending.settle("a", "forged", "i2")).toBe(false);
    await Promise.resolve();
    expect(result).not.toHaveBeenCalled();
    expect(pending.settle("a", "answered", "i1")).toBe(true);
    await Promise.resolve();
    expect(result).toHaveBeenCalledWith("answered");
  });

  it("settles every request to one interactive, leaving the others pending", async () => {
    const a = pending.add("a", "i1", 100, () => "timeout");
    const b = pending.add("b", "i1", 100, () => "timeout");
    const other = jest.fn();
    pending.add("c", "i2", 100, () => "timeout").then(other);
    pending.settleAll("i1", "gone");
    await expect(a).resolves.toBe("gone");
    await expect(b).resolves.toBe("gone");
    expect(other).not.toHaveBeenCalled();
    expect(pending.settle("c", "answered")).toBe(true);
  });

  it("keeps a request pending past its timeout once its timer is stopped", async () => {
    const result = jest.fn();
    pending.add("a", "i1", 100, () => "timeout").then(result);
    expect(pending.stopTimer("a")).toBe(true);
    jest.advanceTimersByTime(1000);
    await Promise.resolve();
    expect(result).not.toHaveBeenCalled();
    expect(pending.settle("a", "answered")).toBe(true);
    await Promise.resolve();
    expect(result).toHaveBeenCalledWith("answered");
  });

  it("reports stopping the timer of an unknown id", () => {
    expect(pending.stopTimer("unknown")).toBe(false);
  });
});
