import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  MarketStreamSseSession,
  type MarketStreamSseResponse,
} from "./MarketStreamSseSession";

function fakeResponse(initialWritableLength = 0) {
  const events = new EventEmitter();
  const response = Object.assign(events, {
    writableLength: initialWritableLength,
    write: vi.fn(() => true),
    end: vi.fn(),
  }) as unknown as MarketStreamSseResponse & {
    emit: (event: "close" | "finish") => boolean;
    write: ReturnType<typeof vi.fn>;
    end: ReturnType<typeof vi.fn>;
  };
  return response;
}

describe("MarketStreamSseSession", () => {
  it.each(["close", "finish"] as const)("releases resources on response %s", (event) => {
    const response = fakeResponse();
    const unsubscribe = vi.fn();
    const releaseClient = vi.fn();
    const onClose = vi.fn();
    const session = new MarketStreamSseSession(response, releaseClient, onClose);

    session.setUnsubscribe(unsubscribe);
    response.emit(event);

    expect(session.isClosed).toBe(true);
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(releaseClient).toHaveBeenCalledOnce();
    expect(session.send("ignored")).toBe(false);
  });

  it("is idempotent when close and finish both fire", () => {
    const response = fakeResponse();
    const unsubscribe = vi.fn();
    const releaseClient = vi.fn();
    const session = new MarketStreamSseSession(response, releaseClient);

    session.setUnsubscribe(unsubscribe);
    response.emit("close");
    response.emit("finish");
    session.close();

    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(releaseClient).toHaveBeenCalledOnce();
  });

  it("immediately unsubscribes if provider subscription resolves after disconnect", () => {
    const response = fakeResponse();
    const releaseClient = vi.fn();
    const unsubscribe = vi.fn();
    const session = new MarketStreamSseSession(response, releaseClient);

    response.emit("close");
    session.setUnsubscribe(unsubscribe);

    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(releaseClient).toHaveBeenCalledOnce();
  });

  it("closes and releases capacity when buffered output exceeds the limit", () => {
    const response = fakeResponse(1025);
    const releaseClient = vi.fn();
    const unsubscribe = vi.fn();
    const onClose = vi.fn();
    const session = new MarketStreamSseSession(response, releaseClient, onClose, 1024);

    session.setUnsubscribe(unsubscribe);
    expect(session.send("event payload")).toBe(false);

    expect(response.end).toHaveBeenCalledOnce();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(releaseClient).toHaveBeenCalledOnce();
    expect(response.write).not.toHaveBeenCalled();
  });

  it("closes when the current write pushes buffered output over the limit", () => {
    const response = fakeResponse();
    response.write.mockImplementation(() => {
      response.writableLength = 1025;
      return false;
    });
    const releaseClient = vi.fn();
    const unsubscribe = vi.fn();
    const session = new MarketStreamSseSession(response, releaseClient, undefined, 1024);
    session.setUnsubscribe(unsubscribe);

    expect(session.send("large event")).toBe(false);
    expect(response.end).toHaveBeenCalledOnce();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(releaseClient).toHaveBeenCalledOnce();
  });

  it("writes while healthy and rejects invalid buffer limits", () => {
    const response = fakeResponse();
    const session = new MarketStreamSseSession(response, vi.fn());

    expect(session.send(": keepalive\\n\\n")).toBe(true);
    expect(response.write).toHaveBeenCalledOnce();
    expect(() => new MarketStreamSseSession(response, vi.fn(), undefined, 0)).toThrow();
  });
});
