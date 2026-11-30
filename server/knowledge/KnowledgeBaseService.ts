import { createHash, randomUUID } from "node:crypto";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { ENV } from "../_core/env";

const MAX_QUERY_LENGTH = 2_000;
const MAX_CHUNK_LENGTH = 12_000;
const MAX_RESULTS = 12;
const EMBEDDING_TIMEOUT_MS = 20_000;

export type KnowledgeAgentId =
  | "research" | "strategy_author" | "market" | "strategy" | "risk"
  | "critic" | "bull" | "bear";

export type KnowledgeDocumentInput = {
  id?: string;
  title: string;
  authors?: string[];
  sourceUrl: string;
  publisher?: string;
  publishedYear?: number;
  language?: string;
  sourceType: "book" | "paper" | "documentation" | "course" | "manual";
  licenceId?: string;
  licenceUrl?: string;
  redistributionStatus: "allowed" | "metadata_only" | "user_supplied_only" | "rejected" | "pending";
  acquisitionStatus?: "discovered" | "metadata_review" | "licence_verified" | "stored" | "extracted" | "indexed" | "approved" | "quarantined" | "withdrawn";
  sha256?: string;
  versionLabel?: string;
  topics: string[];
};

export type KnowledgeChunkInput = {
  chunkIndex: number;
  sectionTitle?: string;
  locator: string;
  content: string;
};

export type EvidenceChunk = {
  chunkId: string;
  documentId: string;
  title: string;
  sourceUrl: string;
  licenceId: string | null;
  sectionTitle: string | null;
  locator: string;
  excerpt: string;
  similarity: number;
  sha256: string;
};

const AGENT_TOPICS: Record<KnowledgeAgentId, readonly string[]> = {
  research: ["crypto", "market_microstructure", "trading_research", "quant", "risk", "blockchain"],
  strategy_author: ["trading_research", "technical_analysis", "quant", "crypto", "market_microstructure"],
  market: ["crypto", "market_microstructure", "technical_analysis"],
  strategy: ["technical_analysis", "trading_research", "quant", "crypto"],
  risk: ["risk", "quant", "trading_research"],
  critic: ["crypto", "market_microstructure", "technical_analysis", "trading_research", "risk", "quant"],
  bull: ["technical_analysis", "trading_research", "crypto"],
  bear: ["technical_analysis", "trading_research", "crypto", "risk"],
};

let pool: Pool | undefined;

function getPool(): Pool {
  if (!ENV.databaseUrl) throw new Error("Knowledge database is not configured");
  pool ??= mysql.createPool(ENV.databaseUrl);
  return pool;
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function validateTopics(topics: string[]): string[] {
  if (!Array.isArray(topics) || topics.length === 0 || topics.length > 20) {
    throw new Error("Document must have between 1 and 20 topics");
  }
  const normalized = [...new Set(topics.map(topic => topic.trim().toLowerCase()))];
  if (normalized.some(topic => !/^[a-z0-9_]{2,64}$/.test(topic))) {
    throw new Error("Invalid knowledge topic");
  }
  return normalized;
}

async function embed(input: string): Promise<number[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), EMBEDDING_TIMEOUT_MS);
  try {
    const response = await fetch(new URL("/api/embed", ENV.ollamaApiUrl.replace(/\/v1\/?$/, "")), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: process.env.OLLAMA_EMBEDDING_MODEL ?? "embeddinggemma", input, truncate: false }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Ollama embedding request failed: ${response.status}`);
    const payload = await response.json() as { embeddings?: number[][] };
    const vector = payload.embeddings?.[0];
    if (!vector?.length || vector.some(value => !Number.isFinite(value))) {
      throw new Error("Ollama returned an invalid embedding");
    }
    return vector;
  } finally {
    clearTimeout(timeout);
  }
}

function cosineSimilarity(left: number[], right: number[]): number {
  if (left.length !== right.length || left.length === 0) return -1;
  let dot = 0, leftNorm = 0, rightNorm = 0;
  for (let i = 0; i < left.length; i++) {
    dot += left[i] * right[i];
    leftNorm += left[i] ** 2;
    rightNorm += right[i] ** 2;
  }
  if (leftNorm === 0 || rightNorm === 0) return -1;
  return dot / Math.sqrt(leftNorm * rightNorm);
}

export async function registerKnowledgeDocument(input: KnowledgeDocumentInput): Promise<string> {
  if (!input.title.trim() || input.title.length > 512) throw new Error("Invalid document title");
  if (!/^https:\/\//i.test(input.sourceUrl) || input.sourceUrl.length > 2048) {
    throw new Error("sourceUrl must be an HTTPS URL");
  }
  if (input.sha256 && !/^[a-f0-9]{64}$/i.test(input.sha256)) throw new Error("Invalid SHA-256");
  if (input.publishedYear !== undefined &&
      (!Number.isInteger(input.publishedYear) || input.publishedYear < 1400 || input.publishedYear > new Date().getUTCFullYear() + 1)) {
    throw new Error("Invalid publication year");
  }
  const id = input.id ?? randomUUID();
  const topics = validateTopics(input.topics);
  await getPool().execute(
    `INSERT INTO knowledge_documents
      (id,title,authors,source_url,publisher,published_year,language,source_type,licence_id,licence_url,
       redistribution_status,acquisition_status,sha256,version_label,topics)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, input.title.trim(), input.authors?.join("; ") ?? null, input.sourceUrl, input.publisher ?? null,
      input.publishedYear ?? null, input.language ?? "en", input.sourceType, input.licenceId ?? null,
      input.licenceUrl ?? null, input.redistributionStatus, input.acquisitionStatus ?? "discovered",
      input.sha256?.toLowerCase() ?? null, input.versionLabel ?? null, JSON.stringify(topics)],
  );
  return id;
}

export async function indexKnowledgeChunks(
  documentId: string,
  chunks: KnowledgeChunkInput[],
): Promise<number> {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(documentId)) throw new Error("Invalid document id");
  if (!Array.isArray(chunks) || chunks.length === 0 || chunks.length > 500) {
    throw new Error("Chunk batch must contain 1 to 500 chunks");
  }
  const db = getPool();
  const [rows] = await db.execute<RowDataPacket[]>(
    "SELECT id, redistribution_status, acquisition_status FROM knowledge_documents WHERE id=? LIMIT 1",
    [documentId],
  );
  const document = rows[0];
  if (!document || !["allowed", "user_supplied_only"].includes(document.redistribution_status) ||
      !["licence_verified", "stored", "extracted", "indexed", "approved"].includes(document.acquisition_status)) {
    throw new Error("Document is not approved for text indexing");
  }

  const chunkIndexes = new Set<number>();
  for (const chunk of chunks) {
    if (!Number.isSafeInteger(chunk.chunkIndex) || chunk.chunkIndex < 0 ||
        chunkIndexes.has(chunk.chunkIndex) ||
        !chunk.locator.trim() || chunk.locator.length > 512 ||
        !chunk.content.trim() || chunk.content.length > MAX_CHUNK_LENGTH) {
      throw new Error("Invalid or duplicate knowledge chunk");
    }
    chunkIndexes.add(chunk.chunkIndex);
  }

  // Re-indexing revokes prior approval and removes stale chunks before replacement.
  await db.execute(
    "UPDATE knowledge_documents SET acquisition_status='extracted' WHERE id=?",
    [documentId],
  );
  await db.execute("DELETE FROM knowledge_chunks WHERE document_id=?", [documentId]);

  let indexed = 0;
  for (const chunk of chunks) {
    const vector = await embed(chunk.content);
    const id = randomUUID();
    await db.execute(
      `INSERT INTO knowledge_chunks
        (id,document_id,chunk_index,section_title,locator,content,content_sha256,embedding_model,embedding_dimensions,embedding_json)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE section_title=VALUES(section_title), locator=VALUES(locator),
         content=VALUES(content), content_sha256=VALUES(content_sha256), embedding_model=VALUES(embedding_model),
         embedding_dimensions=VALUES(embedding_dimensions), embedding_json=VALUES(embedding_json)`,
      [id, documentId, chunk.chunkIndex, chunk.sectionTitle ?? null, chunk.locator,
       chunk.content, sha256(chunk.content), process.env.OLLAMA_EMBEDDING_MODEL ?? "embeddinggemma",
       vector.length, JSON.stringify(vector)],
    );
    indexed++;
  }
  await db.execute("UPDATE knowledge_documents SET acquisition_status='indexed' WHERE id=?", [documentId]);
  return indexed;
}

export async function approveKnowledgeDocument(documentId: string): Promise<void> {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(documentId)) throw new Error("Invalid document id");
  const [result] = await getPool().execute<mysql.ResultSetHeader>(
    `UPDATE knowledge_documents
     SET acquisition_status='approved'
     WHERE id=? AND acquisition_status='indexed'
       AND redistribution_status IN ('allowed','user_supplied_only')
       AND EXISTS (SELECT 1 FROM knowledge_chunks WHERE document_id=?)`,
    [documentId, documentId],
  );
  if (result.affectedRows !== 1) {
    throw new Error("Only indexed documents with an approved usage status can be approved");
  }
}

export async function withdrawKnowledgeDocument(documentId: string): Promise<void> {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(documentId)) throw new Error("Invalid document id");
  const [result] = await getPool().execute<mysql.ResultSetHeader>(
    "UPDATE knowledge_documents SET acquisition_status='withdrawn' WHERE id=? AND acquisition_status<>'withdrawn'",
    [documentId],
  );
  if (result.affectedRows !== 1) throw new Error("Knowledge document was not found or is already withdrawn");
}

export async function retrieveKnowledgeEvidence(input: {
  query: string;
  agentId: KnowledgeAgentId;
  topics?: string[];
  limit?: number;
}): Promise<EvidenceChunk[]> {
  const query = input.query.trim();
  if (!query || query.length > MAX_QUERY_LENGTH) throw new Error("Invalid knowledge query");
  const allowed = AGENT_TOPICS[input.agentId];
  if (!allowed) throw new Error("Unknown knowledge agent");
  const requested = input.topics?.length ? validateTopics(input.topics) : [...allowed];
  const topics = requested.filter(topic => allowed.includes(topic));
  if (topics.length === 0) return [];
  const limit = Math.min(MAX_RESULTS, Math.max(1, Math.trunc(input.limit ?? 6)));
  const queryVector = await embed(query);
  const [rows] = await getPool().execute<mysql.RowDataPacket[]>(
    `SELECT c.id AS chunkId, c.document_id AS documentId, d.title, d.source_url AS sourceUrl,
       d.licence_id AS licenceId, c.section_title AS sectionTitle, c.locator, c.content,
       c.content_sha256 AS sha256, c.embedding_dimensions AS dimensions, c.embedding_json AS embeddingJson,
       d.topics
     FROM knowledge_chunks c
     INNER JOIN knowledge_documents d ON d.id=c.document_id
     WHERE d.acquisition_status='approved' AND d.redistribution_status IN ('allowed','user_supplied_only')
     ORDER BY c.created_at DESC LIMIT 2000`,
  );
  const matches: EvidenceChunk[] = [];
  for (const row of rows) {
    const rowTopics = typeof row.topics === "string" ? JSON.parse(row.topics) as string[] : row.topics as string[];
    if (!topics.some(topic => rowTopics.includes(topic))) continue;
    if (Number(row.dimensions) !== queryVector.length) continue;
    const vector = typeof row.embeddingJson === "string"
      ? JSON.parse(row.embeddingJson) as number[]
      : row.embeddingJson as number[];
    const similarity = cosineSimilarity(queryVector, vector);
    if (similarity < 0.15) continue;
    matches.push({
      chunkId: row.chunkId, documentId: row.documentId, title: row.title, sourceUrl: row.sourceUrl,
      licenceId: row.licenceId, sectionTitle: row.sectionTitle, locator: row.locator,
      excerpt: String(row.content).slice(0, 4_000), similarity, sha256: row.sha256,
    });
  }
  return matches.sort((a, b) => b.similarity - a.similarity).slice(0, limit);
}
