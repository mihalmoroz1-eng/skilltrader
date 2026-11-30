package com.skilltrader.demo.ai

import org.junit.Assert.assertEquals
import org.junit.Test

class LocalModelManifestTest {
    @Test
    fun acceptsACompleteReviewedManifest() {
        assertEquals(
            ModelManifestValidation.Valid,
            LocalModelManifestValidator.validate(validManifest())
        )
    }

    @Test
    fun rejectsUnsupportedSchemaAndInvalidIdentity() {
        assertInvalid(validManifest().copy(schemaVersion = 2), "unsupported_schema_version")
        assertInvalid(validManifest().copy(modelId = "../model"), "invalid_model_id")
        assertInvalid(validManifest().copy(fileName = "../model.gguf"), "invalid_file_name")
    }

    @Test
    fun rejectsInvalidSizeHashAndUnpinnedSourceRevision() {
        assertInvalid(validManifest().copy(expectedSizeBytes = 0), "invalid_model_size")
        assertInvalid(validManifest().copy(sha256 = "bad"), "invalid_sha256")
        assertInvalid(validManifest().copy(sourceRevision = "main"), "source_revision_not_pinned")
    }

    @Test
    fun requiresHttpsSourceAndLicenseUrlsWithoutCredentialsOrFragments() {
        assertInvalid(validManifest().copy(sourceUrl = "http://models.example/model"), "invalid_source_url")
        assertInvalid(validManifest().copy(sourceUrl = "https://user:pass@models.example/model"), "invalid_source_url")
        assertInvalid(validManifest().copy(licenseUrl = "https://licenses.example/mit#section"), "invalid_license_url")
    }

    @Test
    fun rejectsInvalidContextAndTokenizerMetadata() {
        assertInvalid(validManifest().copy(contextLength = 16_384), "invalid_context_length")
        assertInvalid(
            validManifest().copy(tokenizer = validManifest().tokenizer.copy(vocabularySize = 0)),
            "invalid_vocabulary_size"
        )
        assertInvalid(
            validManifest().copy(tokenizer = validManifest().tokenizer.copy(eosTokenId = 99_999)),
            "invalid_tokenizer_special_token"
        )
    }

    @Test
    fun requiresIndependentProvenanceAndLicenseReview() {
        assertInvalid(validManifest().copy(provenanceReviewed = false), "provenance_not_reviewed")
        assertInvalid(validManifest().copy(licenseReviewed = false), "license_not_reviewed")
    }

    private fun assertInvalid(manifest: LocalModelManifest, expectedReason: String) {
        assertEquals(
            ModelManifestValidation.Invalid(expectedReason),
            LocalModelManifestValidator.validate(manifest)
        )
    }

    private fun validManifest() = LocalModelManifest(
        schemaVersion = 1,
        modelId = "deepseek-r1-mobile",
        displayName = "Reviewed mobile GGUF fixture",
        fileName = "reviewed-model-q4_k_m.gguf",
        expectedSizeBytes = 1_048_576,
        sha256 = "a".repeat(64),
        sourceUrl = "https://models.example/repository",
        sourceRevision = "0123456789abcdef0123456789abcdef01234567",
        architecture = "qwen2",
        quantization = ModelQuantization.Q4_K_M,
        contextLength = 2_048,
        tokenizer = ModelTokenizerMetadata(
            tokenizerModelId = "reviewed-tokenizer-v1",
            vocabularySize = 32_000,
            bosTokenId = 1,
            eosTokenId = 2
        ),
        licenseIdentifier = "Apache-2.0",
        licenseUrl = "https://www.apache.org/licenses/LICENSE-2.0",
        provenanceReviewed = true,
        licenseReviewed = true
    )
}
