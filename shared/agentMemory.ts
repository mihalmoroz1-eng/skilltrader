import { z } from "zod";
import { AI_AGENT_IDS } from "./agentRegistry";

export const AGENT_MEMORY_TYPES = ["fact", "decision", "lesson", "project_preference"] as const;

export const agentMemoryCreateSchema = z.object({
  agentId: z.enum(AI_AGENT_IDS).optional(),
  memoryType: z.enum(AGENT_MEMORY_TYPES),
  content: z.string().trim().min(8).max(4_000),
  expiresInDays: z.number().int().min(1).max(3_650).optional(),
}).strict();

export const agentMemoryListSchema = z.object({
  agentId: z.enum(AI_AGENT_IDS).optional(),
  query: z.string().trim().max(120).optional(),
  limit: z.number().int().min(1).max(100).default(30),
}).strict();

export const agentMemoryArchiveSchema = z.object({
  memoryId: z.string().uuid(),
}).strict();

export const agentMissionListSchema = z.object({
  agentId: z.enum(AI_AGENT_IDS).optional(),
  limit: z.number().int().min(1).max(100).default(30),
}).strict();

export type AgentMemoryCreateInput = z.infer<typeof agentMemoryCreateSchema>;
