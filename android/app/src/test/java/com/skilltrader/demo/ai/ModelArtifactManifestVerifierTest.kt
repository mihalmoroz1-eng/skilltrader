package com.skilltrader.demo.ai

import java.io.File
import java.security.MessageDigest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.io.path.createTempDirectory

class ModelArtifactManifestVerifierTest {
    @Test
    fun verifiesFileNameSizeAndHashAgainstManifest() {
        val root = createTempDirectory(prefix = "skilltrade-manifest-").toFile()
        try {
            val bytes = ByteArray(1_048_576) { index -> (index % 251).toByte() }
            val model = File(root, "fixture.gguf").apply { writeBytes(bytes) }
            val manifest = manifestFor(model, bytes)

            val result = ModelArtifactVerifier.verify(model, root, manifest)

            assertTrue(result is ModelArtifactVerification.Verified)
            assertEquals(bytes.size.toLong(), (result as ModelArtifactVerification.Verified).sizeBytes)
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun rejectsSizeAndFileNameMismatchBeforeNativeLoad() {
        val root = createTempDirectory(prefix = "skilltrade-manifest-").toFile()
        try {
            val bytes = ByteArray(1_048_576) { index -> (index % 251).toByte() }
            val model = File(root, "fixture.gguf").apply { writeBytes(bytes) }
            val manifest = manifestFor(model, bytes)

            assertEquals(
                ModelArtifactVerification.Rejected("manifest_file_size_mismatch"),
                ModelArtifactVerifier.verify(model, root, manifest.copy(expectedSizeBytes = 2_097_152))
            )
            assertEquals(
                ModelArtifactVerification.Rejected("manifest_file_name_mismatch"),
                ModelArtifactVerifier.verify(model, root, manifest.copy(fileName = "other.gguf"))
            )
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun rejectsUnreviewedManifestAndHashMismatch() {
        val root = createTempDirectory(prefix = "skilltrade-manifest-").toFile()
        try {
            val bytes = ByteArray(1_048_576) { index -> (index % 251).toByte() }
            val model = File(root, "fixture.gguf").apply { writeBytes(bytes) }
            val manifest = manifestFor(model, bytes)

            assertEquals(
                ModelArtifactVerification.Rejected("manifest_license_not_reviewed"),
                ModelArtifactVerifier.verify(model, root, manifest.copy(licenseReviewed = false))
            )
            assertEquals(
                ModelArtifactVerification.Rejected("sha256_mismatch"),
                ModelArtifactVerifier.verify(model, root, manifest.copy(sha256 = "0".repeat(64)))
            )
        } finally {
            root.deleteRecursively()
        }
    }

    private fun manifestFor(file: File, bytes: ByteArray): LocalModelManifest =
        LocalModelManifest(
            schemaVersion = 1,
            modelId = "test-model",
            displayName = "Test GGUF",
            fileName = file.name,
            expectedSizeBytes = bytes.size.toLong(),
            sha256 = sha256(bytes),
            sourceUrl = "https://models.example/test",
            sourceRevision = "0123456789abcdef0123456789abcdef01234567",
            architecture = "qwen2",
            quantization = ModelQuantization.Q4_K_M,
            contextLength = 2_048,
            tokenizer = ModelTokenizerMetadata("test-tokenizer", 32_000, 1, 2),
            licenseIdentifier = "Apache-2.0",
            licenseUrl = "https://www.apache.org/licenses/LICENSE-2.0",
            provenanceReviewed = true,
            licenseReviewed = true
        )

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {
            "%02x".format(it)
        }
}
