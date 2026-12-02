package com.skilltrader.demo.ai

import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest

sealed interface ModelArtifactVerification {
    data class Verified(val sha256: String, val sizeBytes: Long) : ModelArtifactVerification
    data class Rejected(val reason: String) : ModelArtifactVerification
}

object ModelArtifactVerifier {
    fun verify(
        modelFile: File,
        privateModelDirectory: File,
        manifest: LocalModelManifest
    ): ModelArtifactVerification {
        when (val validation = LocalModelManifestValidator.validate(manifest)) {
            ModelManifestValidation.Valid -> Unit
            is ModelManifestValidation.Invalid ->
                return ModelArtifactVerification.Rejected("manifest_${validation.reason}")
        }
        if (modelFile.name != manifest.fileName) {
            return ModelArtifactVerification.Rejected("manifest_file_name_mismatch")
        }
        if (!modelFile.isFile || modelFile.length() != manifest.expectedSizeBytes) {
            return ModelArtifactVerification.Rejected("manifest_file_size_mismatch")
        }
        return verify(modelFile, privateModelDirectory, manifest.sha256)
    }

    private val sha256Pattern = Regex("^[a-fA-F0-9]{64}$")

    fun verify(
        modelFile: File,
        privateModelDirectory: File,
        expectedSha256: String
    ): ModelArtifactVerification {
        if (!sha256Pattern.matches(expectedSha256)) {
            return ModelArtifactVerification.Rejected("invalid_expected_sha256")
        }

        val root = runCatching { privateModelDirectory.canonicalFile }.getOrElse {
            return ModelArtifactVerification.Rejected("invalid_model_directory")
        }
        val candidate = runCatching { modelFile.canonicalFile }.getOrElse {
            return ModelArtifactVerification.Rejected("invalid_model_path")
        }
        val rootPrefix = root.path.trimEnd(File.separatorChar) + File.separator
        if (!candidate.path.startsWith(rootPrefix)) {
            return ModelArtifactVerification.Rejected("outside_private_model_directory")
        }
        if (!candidate.isFile || !candidate.canRead()) {
            return ModelArtifactVerification.Rejected("model_file_unavailable")
        }
        if (candidate.length() <= 0L) {
            return ModelArtifactVerification.Rejected("empty_model_file")
        }

        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
        return try {
            FileInputStream(candidate).use { input ->
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    digest.update(buffer, 0, read)
                }
            }
            val actual = digest.digest().joinToString("") { byte ->
                "%02x".format(byte)
            }
            if (!actual.equals(expectedSha256, ignoreCase = true)) {
                ModelArtifactVerification.Rejected("sha256_mismatch")
            } else {
                ModelArtifactVerification.Verified(actual, candidate.length())
            }
        } catch (_: Exception) {
            ModelArtifactVerification.Rejected("model_verification_failed")
        }
    }
}
