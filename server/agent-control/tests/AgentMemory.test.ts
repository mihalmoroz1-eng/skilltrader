import { describe, expect, it } from "vitest";
import {
  agentMemoryArchiveSchema,
  agentMemoryCreateSchema,
  agentMemoryListSchema,
  agentMissionListSchema,
} from "@shared/agentMemory";

describe("AI Brain memory contracts", () => {
  it("accepts owner-authored shared or agent-scoped project memory", () => {
    expect(agentMemoryCreateSchema.parse({
      memoryType: "decision",
      content: "Keep LIVE trading disabled until explicit owner approval.",
    })).toMatchObject({
      memoryType: "decision",
      content: "Keep LIVE trading disabled until explicit owner approval.",
    });

    expect(agentMemoryCreateSchema.parse({
      agentId: "risk",
      memoryType: "lesson",
      content: "Risk limits are enforced by deterministic server code.",
      expiresInDays: 90,
    }).agentId).toBe("risk");
  });

  it("rejects unknown agents, short content, oversized content and invalid retention", () => {
    expect(agentMemoryCreateSchema.safeParse({
      agentId: "unknown",
      memoryType: "fact",
      content: "This content is long enough.",
    }).success).toBe(false);

    expect(agentMemoryCreateSchema.safeParse({
      memoryType: "fact",
      content: "short",
    }).success).toBe(false);

    expect(agentMemoryCreateSchema.safeParse({
      memoryType: "fact",
      content: "x".repeat(4_001),
    }).success).toBe(false);

    expect(agentMemoryCreateSchema.safeParse({
      memoryType: "fact",
      content: "Valid content with enough detail.",
      expiresInDays: 0,
    }).success).toBe(false);
  });

  it("applies bounded defaults to memory and mission history queries", () => {
    expect(agentMemoryListSchema.parse({})).toMatchObject({ limit: 30 });
    expect(agentMissionListSchema.parse({ agentId: "critic" })).toMatchObject({
      agentId: "critic",
      limit: 30,
    });
    expect(agentMemoryListSchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(agentMissionListSchema.safeParse({ limit: 0 }).success).toBe(false);
  });

  it("requires a UUID before a memory record can be archived", () => {
    expect(agentMemoryArchiveSchema.safeParse({
      memoryId: "f3a5bd26-1a1e-4e8d-a5a2-f4a4b83a6f2a",
    }).success).toBe(true);
    expect(agentMemoryArchiveSchema.safeParse({ memoryId: "not-an-id" }).success).toBe(false);
  });
});
