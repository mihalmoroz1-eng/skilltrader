CREATE TABLE IF NOT EXISTS knowledge_documents (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  title VARCHAR(512) NOT NULL,
  authors TEXT NULL,
  source_url VARCHAR(2048) NOT NULL,
  publisher VARCHAR(255) NULL,
  published_year SMALLINT UNSIGNED NULL,
  language VARCHAR(16) NOT NULL DEFAULT 'en',
  source_type VARCHAR(32) NOT NULL,
  licence_id VARCHAR(128) NULL,
  licence_url VARCHAR(2048) NULL,
  redistribution_status ENUM('allowed','metadata_only','user_supplied_only','rejected','pending') NOT NULL DEFAULT 'pending',
  acquisition_status ENUM('discovered','metadata_review','licence_verified','stored','extracted','indexed','approved','quarantined','withdrawn') NOT NULL DEFAULT 'discovered',
  sha256 CHAR(64) NULL,
  version_label VARCHAR(128) NULL,
  topics JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY knowledge_documents_source_sha_unique (source_url(512), sha256),
  KEY knowledge_documents_status_idx (acquisition_status, redistribution_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  document_id VARCHAR(64) NOT NULL,
  chunk_index INT UNSIGNED NOT NULL,
  section_title VARCHAR(512) NULL,
  locator VARCHAR(512) NOT NULL,
  content MEDIUMTEXT NOT NULL,
  content_sha256 CHAR(64) NOT NULL,
  embedding_model VARCHAR(128) NOT NULL,
  embedding_dimensions SMALLINT UNSIGNED NOT NULL,
  embedding_json JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY knowledge_chunks_document_index_unique (document_id, chunk_index),
  KEY knowledge_chunks_document_idx (document_id),
  CONSTRAINT knowledge_chunks_document_fk FOREIGN KEY (document_id)
    REFERENCES knowledge_documents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
