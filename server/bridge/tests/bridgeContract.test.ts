import { describe, expect, it } from "vitest";
import { BRIDGE_MAX_MESSAGE_BYTES, bridgeEnvelopeSchema, parseBridgeEnvelope } from "@shared/bridgeContract";

const deviceId = "9f1f2f1e-4b2a-4c17-8b29-9a9d2e3f4c5b";
const messageId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const idempotencyKey = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const now = 1_800_000_000_000;

function envelope(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    messageId,
    idempotencyKey,
    sourceDeviceId: deviceId,
    createdAt: now,
    expiresAt: now + 60_000,
    kind: "device.hello",
    payload: {
      appVersion: "1.0.0",
      platform: "android",
      capabilities: ["paper", "sync"],
    },
    ...overrides,
  };
}

describe("device bridge contract", () => {
  it("accepts a valid versioned device hello", () => {
    expect(parseBridgeEnvelope(envelope(), now).kind).toBe("device.hello");
  });

  it("rejects unknown message kinds and unknown payload fields", () => {
    expect(bridgeEnvelopeSchema.safeParse(envelope({ kind: "shell.execute" })).success).toBe(false);
    expect(bridgeEnvelopeSchema.safeParse(envelope({
      payload: { appVersion: "1.0.0", platform: "android", capabilities: [], command: "rm -rf /" },
    })).success).toBe(false);
  });

  it("rejects unsupported versions, oversized payloads and invalid TTL", () => {
    expect(bridgeEnvelopeSchema.safeParse(envelope({ schemaVersion: 2 })).success).toBe(false);
    expect(bridgeEnvelopeSchema.safeParse(envelope({ expiresAt: now + 25 * 60 * 60 * 1000 })).success).toBe(false);
    expect(bridgeEnvelopeSchema.safeParse(envelope({
      kind: "voice.state",
      payload: {
        sessionId: messageId,
        state: "speaking",
        transcript: "x".repeat(BRIDGE_MAX_MESSAGE_BYTES),
      },
    })).success).toBe(false);
  });

  it("rejects expired and future-dated messages", () => {
    expect(() => parseBridgeEnvelope(envelope({
      createdAt: now - 60_001,
      expiresAt: now - 1,
    }), now)).toThrow(/expired/i);
    expect(() => parseBridgeEnvelope(envelope({
      createdAt: now + 120_000,
      expiresAt: now + 180_000,
    }), now)).toThrow(/future/i);
  });

  it("rejects credential-bearing sync content", () => {
    expect(bridgeEnvelopeSchema.safeParse(envelope({
      kind: "sync.event",
      payload: {
        category: "research_summary",
        recordId: messageId,
        revision: 1,
        contentDigest: "a".repeat(64),
        content: { nested: { exchangeApiKey: "must-not-cross-device" } },
      },
    })).success).toBe(false);
  });

  it("requires a task id for remote cancellation", () => {
    expect(bridgeEnvelopeSchema.safeParse(envelope({
      kind: "owner.command",
      payload: {
        commandId: messageId,
        action: "cancel_task",
        approvalNonce: idempotencyKey,
      },
    })).success).toBe(false);
  });

  it("rejects deeply nested data rather than skipping inspection", () => {
    let nested: Record<string, unknown> = { safe: true };
    for (let index = 0; index < 14; index += 1) nested = { child: nested };
    expect(bridgeEnvelopeSchema.safeParse(envelope({
      kind: "sync.event",
      payload: {
        category: "research_summary",
        recordId: messageId,
        revision: 1,
        contentDigest: "a".repeat(64),
        content: nested,
      },
    })).success).toBe(false);
  });
});
