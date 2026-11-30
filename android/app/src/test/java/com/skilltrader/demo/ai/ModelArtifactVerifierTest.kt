package com.skilltrader.demo.ai

import java.io.File
import java.security.MessageDigest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.io.path.createTempDirectory
import kotlin.io.path.createTempFile

class ModelArtifactVerifierTest {
    @Test
    fun verifiesModelOnlyWhenHashMatchesInsidePrivateDirectory() {
        val root = createTempDirectory(prefix = "skilltrade-models-").toFile()
        try {
            val model = File(root, "candidate.gguf").apply { writeText("local model fixture") }
            val expected = sha256(model.readBytes())

            val result = ModelArtifactVerifier.verify(model, root, expected)

            assertTrue(result is ModelArtifactVerification.Verified)
            assertEquals(model.length(), (result as ModelArtifactVerification.Verified).sizeBytes)
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun rejectsHashMismatchAndInvalidHash() {
        val root = createTempDirectory(prefix = "skilltrade-models-").toFile()
        try {
            val model = File(root, "candidate.gguf").apply { writeText("fixture") }

            assertEquals(
                ModelArtifactVerification.Rejected("sha256_mismatch"),
                ModelArtifactVerifier.verify(model, root, "0".repeat(64))
            )
            assertEquals(
                ModelArtifactVerification.Rejected("invalid_expected_sha256"),
                ModelArtifactVerifier.verify(model, root, "not-a-hash")
            )
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun rejectsFilesOutsidePrivateDirectory() {
        val root = createTempDirectory(prefix = "skilltrade-models-").toFile()
        val outside = createTempFile(prefix = "outside-model-").toFile()
        try {
            outside.writeText("fixture")
            val result = ModelArtifactVerifier.verify(outside, root, sha256(outside.readBytes()))
            assertEquals(
                ModelArtifactVerification.Rejected("outside_private_model_directory"),
                result
            )
        } finally {
            root.deleteRecursively()
            outside.delete()
        }
    }

    @Test
    fun rejectsEmptyModelFiles() {
        val root = createTempDirectory(prefix = "skilltrade-models-").toFile()
        try {
            val model = File(root, "empty.gguf").apply { createNewFile() }
            assertEquals(
                ModelArtifactVerification.Rejected("empty_model_file"),
                ModelArtifactVerifier.verify(model, root, "0".repeat(64))
            )
        } finally {
            root.deleteRecursively()
        }
    }

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {
            "%02x".format(it)
        }
}
