import { describe, expect, it } from "vitest";
import {
  AgentProtocolValidationError,
  AGENT_PROTOCOL_MAX_MESSAGE_BYTES,
  parseAgentProtocolMessage,
} from "../../../shared/agentProtocol";

const NOW = 1_800_000_000_000;
const BASE = {
  protocolVersion: 1,
  messageId: "11111111-1111-4111-8111-111111111111",
  correlationId: "22222222-2222-4222-8222-222222222222",
  senderDeviceId: "desktop-device-01",
  senderPlatform: "desktop" as const,
  sentAtMs: NOW,
  expiresAtMs: NOW + 60_000,
};

function dispatch(overrides: Record<string, unknown> = {}) {
  return {
    ...BASE,
    type: "mission.dispatch",
    body: {
      missionId: "33333333-3333-4333-8333-333333333333",
      agentId: "market",
      promptVersion: "v1",
      sourceDigest: "a".repeat(64),
      deadlineAtMs: NOW + 30_000,
      modelCallBudget: 1,
      input: { symbol: "BTCUSDT", interval: "15m" },
    },
    ...overrides,
  };
}

describe("shared agent wire protocol", () => {
  it("accepts a valid bounded mission dispatch", () => {
    expect(parseAgentProtocolMessage(dispatch(), NOW).type).toBe("mission.dispatch");
  });

  it("rejects unknown fields and invalid agent identities", () => {
    expect(() => parseAgentProtocolMessage(dispatch({ admin: true }), NOW))
      .toThrowError(new AgentProtocolValidationError("invalid_message"));
    expect(() => parseAgentProtocolMessage(dispatch({
      body: { ...dispatch().body, agentId: "unknown-agent" },
    }), NOW)).toThrowError(new AgentProtocolValidationError("invalid_message"));
  });

  it("rejects expired, excessively long and future-dated envelopes", () => {
    expect(() => parseAgentProtocolMessage({ ...dispatch(), expiresAtMs: NOW }, NOW))
      .toThrowError(new AgentProtocolValidationError("invalid_time_window"));
    expect(() => parseAgentProtocolMessage({ ...dispatch(), expiresAtMs: NOW + 25 * 60 * 60 * 1_000 }, NOW))
      .toThrowError(new AgentProtocolValidationError("invalid_time_window"));
    expect(() => parseAgentProtocolMessage({ ...dispatch(), sentAtMs: NOW + 61_000 }, NOW))
      .toThrowError(new AgentProtocolValidationError("invalid_time_window"));
    expect(() => parseAgentProtocolMessage({
      ...dispatch(),
      sentAtMs: NOW - 2_000,
      expiresAtMs: NOW - 1,
    }, NOW)).toThrowError(new AgentProtocolValidationError("message_expired"));
  });

  it("rejects dispatch deadlines outside the envelope", () => {
    expect(() => parseAgentProtocolMessage(dispatch({
      body: { ...dispatch().body, deadlineAtMs: NOW + 90_000 },
    }), NOW)).toThrowError(new AgentProtocolValidationError("dispatch_deadline_outside_envelope"));
  });

  it("requires a digest for completed missions and safe failure codes", () => {
    const completed = {
      ...BASE,
      type: "mission.result",
      body: { missionId: "33333333-3333-4333-8333-333333333333", status: "completed" },
    };
    expect(() => parseAgentProtocolMessage(completed, NOW))
      .toThrowError(new AgentProtocolValidationError("invalid_message"));
  });

  it("enforces the 64 KiB wire-message ceiling", () => {
    const oversized = dispatch({
      body: { ...dispatch().body, input: { note: "x".repeat(AGENT_PROTOCOL_MAX_MESSAGE_BYTES) } },
    });
    expect(() => parseAgentProtocolMessage(oversized, NOW))
      .toThrowError(new AgentProtocolValidationError("message_too_large"));
  });
});
