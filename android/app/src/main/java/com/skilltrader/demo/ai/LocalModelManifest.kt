package com.skilltrader.demo.ai

import java.net.URI

enum class ModelQuantization {
    Q4_0,
    Q4_K_M,
    Q5_K_M,
    Q8_0
}

data class ModelTokenizerMetadata(
    val tokenizerModelId: String,
    val vocabularySize: Int,
    val bosTokenId: Int,
    val eosTokenId: Int
)

/**
 * Reviewed metadata required before a local GGUF file can be loaded.
 *
 * A manifest is metadata, not proof that a model is safe or correctly converted.
 * The file hash, provenance and license review must all be checked independently.
 */
data class LocalModelManifest(
    val schemaVersion: Int,
    val modelId: String,
    val displayName: String,
    val fileName: String,
    val expectedSizeBytes: Long,
    val sha256: String,
    val sourceUrl: String,
    val sourceRevision: String,
    val architecture: String,
    val quantization: ModelQuantization,
    val contextLength: Int,
    val tokenizer: ModelTokenizerMetadata,
    val licenseIdentifier: String,
    val licenseUrl: String,
    val provenanceReviewed: Boolean,
    val licenseReviewed: Boolean
)

sealed interface ModelManifestValidation {
    data object Valid : ModelManifestValidation
    data class Invalid(val reason: String) : ModelManifestValidation
}

object LocalModelManifestValidator {
    private const val SUPPORTED_SCHEMA_VERSION = 1
    private const val MIN_MODEL_SIZE_BYTES = 1L * 1024L * 1024L
    private const val MAX_MODEL_SIZE_BYTES = 8L * 1024L * 1024L * 1024L
    private const val MIN_CONTEXT_TOKENS = 512
    private const val MAX_CONTEXT_TOKENS = 4_096

    private val identifierPattern = Regex("^[a-z0-9][a-z0-9._-]{2,63}$")
    private val sha256Pattern = Regex("^[a-fA-F0-9]{64}$")
    private val revisionPattern = Regex("^[a-fA-F0-9]{7,64}$")
    private val fileNamePattern = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,123}\\.gguf$")

    fun validate(manifest: LocalModelManifest): ModelManifestValidation {
        if (manifest.schemaVersion != SUPPORTED_SCHEMA_VERSION) return invalid("unsupported_schema_version")
        if (!identifierPattern.matches(manifest.modelId)) return invalid("invalid_model_id")
        if (manifest.displayName.isBlank() || manifest.displayName.length > 120) return invalid("invalid_display_name")
        if (!fileNamePattern.matches(manifest.fileName) || ".." in manifest.fileName) {
            return invalid("invalid_file_name")
        }
        if (manifest.expectedSizeBytes !in MIN_MODEL_SIZE_BYTES..MAX_MODEL_SIZE_BYTES) {
            return invalid("invalid_model_size")
        }
        if (!sha256Pattern.matches(manifest.sha256)) return invalid("invalid_sha256")
        if (!isHttpsUrl(manifest.sourceUrl)) return invalid("invalid_source_url")
        if (!revisionPattern.matches(manifest.sourceRevision)) return invalid("source_revision_not_pinned")
        if (!identifierPattern.matches(manifest.architecture)) return invalid("invalid_architecture")
        if (manifest.contextLength !in MIN_CONTEXT_TOKENS..MAX_CONTEXT_TOKENS) {
            return invalid("invalid_context_length")
        }
        if (manifest.tokenizer.tokenizerModelId.isBlank() ||
            manifest.tokenizer.tokenizerModelId.length > 256
        ) return invalid("invalid_tokenizer_model_id")
        if (manifest.tokenizer.vocabularySize <= 0) return invalid("invalid_vocabulary_size")
        if (manifest.tokenizer.bosTokenId !in 0 until manifest.tokenizer.vocabularySize ||
            manifest.tokenizer.eosTokenId !in 0 until manifest.tokenizer.vocabularySize
        ) return invalid("invalid_tokenizer_special_token")
        if (manifest.licenseIdentifier.isBlank() || manifest.licenseIdentifier.length > 80) {
            return invalid("invalid_license_identifier")
        }
        if (!isHttpsUrl(manifest.licenseUrl)) return invalid("invalid_license_url")
        if (!manifest.provenanceReviewed) return invalid("provenance_not_reviewed")
        if (!manifest.licenseReviewed) return invalid("license_not_reviewed")

        return ModelManifestValidation.Valid
    }

    private fun isHttpsUrl(value: String): Boolean = runCatching {
        val uri = URI(value)
        uri.scheme.equals("https", ignoreCase = true) &&
            !uri.host.isNullOrBlank() &&
            uri.userInfo == null &&
            uri.fragment == null
    }.getOrDefault(false)

    private fun invalid(reason: String) = ModelManifestValidation.Invalid(reason)
}
