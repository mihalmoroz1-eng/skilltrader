package com.skilltrader.demo.ai

import java.util.UUID

enum class AgentProtocolPlatform { DESKTOP, ANDROID }
enum class AgentProtocolStage { INITIAL, REBUTTAL }
enum class AgentProtocolStatus { COMPLETED, FAILED, CANCELLED }

enum class AgentProtocolFailureCode {
    MODEL_CALL_FAILED,
    INVALID_MODEL_OUTPUT,
    CALL_BUDGET_EXHAUSTED,
    DEADLINE_EXCEEDED,
    CANCELLED_BY_OWNER
}

data class AgentProtocolEnvelope(
    val protocolVersion: Int,
    val messageId: String,
    val correlationId: String,
    val senderDeviceId: String,
    val senderPlatform: AgentProtocolPlatform,
    val sentAtMs: Long,
    val expiresAtMs: Long
)

sealed interface AgentProtocolMessage {
    val envelope: AgentProtocolEnvelope
}

data class MissionDispatchMessage(
    override val envelope: AgentProtocolEnvelope,
    val missionId: String,
    val agentId: String,
    val stage: AgentProtocolStage?,
    val promptVersion: String,
    val sourceDigest: String,
    val deadlineAtMs: Long,
    val modelCallBudget: Int,
    val inputJson: String
) : AgentProtocolMessage

data class MissionResultMessage(
    override val envelope: AgentProtocolEnvelope,
    val missionId: String,
    val status: AgentProtocolStatus,
    val resultDigest: String?,
    val failureCode: AgentProtocolFailureCode?
) : AgentProtocolMessage

data class MissionCancelMessage(
    override val envelope: AgentProtocolEnvelope,
    val missionId: String,
    val reason: String
) : AgentProtocolMessage

data class DeviceHeartbeatMessage(
    override val envelope: AgentProtocolEnvelope,
    val capabilities: Set<String>,
    val activeModelId: String?,
    val availableMemoryMb: Int?,
    val batteryPercent: Int?
) : AgentProtocolMessage

sealed interface AgentProtocolValidation {
    data object Valid : AgentProtocolValidation
    data class Invalid(val reason: String) : AgentProtocolValidation
}

object AgentProtocolValidator {
    const val VERSION = 1
    const val MAX_MESSAGE_BYTES = 64 * 1024
    const val MAX_TTL_MS = 24 * 60 * 60 * 1_000L
    const val MAX_CLOCK_SKEW_MS = 60 * 1_000L

    private val digestPattern = Regex("^[a-f0-9]{64}$")
    private val agentIds = setOf(
        "market", "strategy", "risk", "critic",
        "bull", "bear", "research", "strategy_author"
    )
    private val capabilities = setOf(
        "local_llm", "voice_input", "voice_output", "offline_market_cache"
    )

    fun validate(message: AgentProtocolMessage, nowMs: Long): AgentProtocolValidation {
        val envelope = message.envelope
        if (envelope.protocolVersion != VERSION) return invalid("unsupported_protocol_version")
        if (!isUuid(envelope.messageId) || !isUuid(envelope.correlationId)) return invalid("invalid_message_identity")
        if (envelope.senderDeviceId.length !in 8..128 || envelope.senderDeviceId.isBlank()) {
            return invalid("invalid_sender_device")
        }
        if (nowMs < 0 || envelope.sentAtMs < 0 || envelope.expiresAtMs <= envelope.sentAtMs ||
            envelope.sentAtMs > nowMs + MAX_CLOCK_SKEW_MS ||
            envelope.expiresAtMs - envelope.sentAtMs > MAX_TTL_MS
        ) return invalid("invalid_time_window")
        if (envelope.expiresAtMs <= nowMs) return invalid("message_expired")

        val estimatedBytes = estimateWireBytes(message)
        if (estimatedBytes > MAX_MESSAGE_BYTES) return invalid("message_too_large")

        return when (message) {
            is MissionDispatchMessage -> validateDispatch(message, nowMs)
            is MissionResultMessage -> validateResult(message)
            is MissionCancelMessage -> validateCancel(message)
            is DeviceHeartbeatMessage -> validateHeartbeat(message)
        }
    }

    private fun validateDispatch(
        message: MissionDispatchMessage,
        nowMs: Long
    ): AgentProtocolValidation {
        if (!isUuid(message.missionId)) return invalid("invalid_mission_id")
        if (message.agentId !in agentIds) return invalid("invalid_agent_id")
        if (message.promptVersion.isBlank() || message.promptVersion.length > 80) {
            return invalid("invalid_prompt_version")
        }
        if (!digestPattern.matches(message.sourceDigest)) return invalid("invalid_source_digest")
        if (message.modelCallBudget !in 1..2) return invalid("invalid_model_call_budget")
        if (message.deadlineAtMs <= nowMs || message.deadlineAtMs > message.envelope.expiresAtMs) {
            return invalid("dispatch_deadline_outside_envelope")
        }
        if (!StrictJsonObjectParser.isValid(message.inputJson)) return invalid("invalid_input")
        return AgentProtocolValidation.Valid
    }

    private fun validateResult(message: MissionResultMessage): AgentProtocolValidation {
        if (!isUuid(message.missionId)) return invalid("invalid_mission_id")
        if (message.status == AgentProtocolStatus.COMPLETED &&
            (message.resultDigest == null || !digestPattern.matches(message.resultDigest))
        ) return invalid("completed_result_requires_digest")
        if (message.status == AgentProtocolStatus.FAILED && message.failureCode == null) {
            return invalid("failed_result_requires_failure_code")
        }
        if (message.status == AgentProtocolStatus.CANCELLED &&
            message.failureCode != AgentProtocolFailureCode.CANCELLED_BY_OWNER
        ) return invalid("cancelled_result_requires_owner_code")
        return AgentProtocolValidation.Valid
    }

    private fun validateCancel(message: MissionCancelMessage): AgentProtocolValidation {
        if (!isUuid(message.missionId)) return invalid("invalid_mission_id")
        if (message.reason != "owner_requested") return invalid("invalid_cancel_reason")
        return AgentProtocolValidation.Valid
    }

    private fun validateHeartbeat(message: DeviceHeartbeatMessage): AgentProtocolValidation {
        if (message.capabilities.size > 4 || !capabilities.containsAll(message.capabilities)) {
            return invalid("invalid_capabilities")
        }
        if (message.activeModelId != null &&
            (message.activeModelId.isBlank() || message.activeModelId.length > 128)
        ) return invalid("invalid_active_model_id")
        if (message.availableMemoryMb != null && message.availableMemoryMb < 0) {
            return invalid("invalid_available_memory")
        }
        if (message.batteryPercent != null && message.batteryPercent !in 0..100) {
            return invalid("invalid_battery_percent")
        }
        return AgentProtocolValidation.Valid
    }

    private fun estimateWireBytes(message: AgentProtocolMessage): Int {
        val envelope = message.envelope
        val envelopeBytes = listOf(
            envelope.messageId, envelope.correlationId, envelope.senderDeviceId
        ).sumOf { it.toByteArray(Charsets.UTF_8).size } + 128
        val bodyBytes = when (message) {
            is MissionDispatchMessage -> message.inputJson.toByteArray(Charsets.UTF_8).size +
                message.missionId.length + message.promptVersion.length + message.sourceDigest.length + 256
            is MissionResultMessage -> message.missionId.length + (message.resultDigest?.length ?: 0) + 128
            is MissionCancelMessage -> message.missionId.length + message.reason.length + 64
            is DeviceHeartbeatMessage -> message.capabilities.sumOf { it.length } +
                (message.activeModelId?.length ?: 0) + 128
        }
        return envelopeBytes + bodyBytes
    }

    private fun isUuid(value: String): Boolean =
        runCatching { UUID.fromString(value).toString() == value }.getOrDefault(false)

    private fun invalid(reason: String) = AgentProtocolValidation.Invalid(reason)
}

/**
 * Strict JSON object syntax validation for untrusted agent input.
 *
 * Android's org.json parser accepts some non-standard JSON forms. The device bridge
 * requires RFC-style JSON syntax, a single root object, no trailing data and bounded
 * nesting so malformed input cannot bypass protocol validation or exhaust the stack.
 */
private object StrictJsonObjectParser {
    private const val MAX_DEPTH = 64

    fun isValid(source: String): Boolean =
        runCatching { Parser(source).parseDocument() }.getOrDefault(false)

    private class Parser(private val source: String) {
        private var index = 0

        fun parseDocument(): Boolean {
            skipWhitespace()
            if (peek() != '{') return false
            parseObject(0)
            skipWhitespace()
            return index == source.length
        }

        private fun parseObject(depth: Int) {
            checkDepth(depth)
            expect('{')
            skipWhitespace()
            if (consume('}')) return

            while (true) {
                parseString()
                skipWhitespace()
                expect(':')
                skipWhitespace()
                parseValue(depth + 1)
                skipWhitespace()
                if (consume('}')) return
                expect(',')
                skipWhitespace()
            }
        }

        private fun parseArray(depth: Int) {
            checkDepth(depth)
            expect('[')
            skipWhitespace()
            if (consume(']')) return

            while (true) {
                parseValue(depth + 1)
                skipWhitespace()
                if (consume(']')) return
                expect(',')
                skipWhitespace()
            }
        }

        private fun parseValue(depth: Int) {
            checkDepth(depth)
            when (peek()) {
                '{' -> parseObject(depth)
                '[' -> parseArray(depth)
                '"' -> parseString()
                't' -> parseLiteral("true")
                'f' -> parseLiteral("false")
                'n' -> parseLiteral("null")
                '-', in '0'..'9' -> parseNumber()
                else -> throw IllegalArgumentException("Invalid JSON value")
            }
        }

        private fun parseString() {
            expect('"')
            while (index < source.length) {
                val char = source[index++]
                when {
                    char == '"' -> return
                    char == '\\' -> parseEscape()
                    char.code < 0x20 -> throw IllegalArgumentException("Unescaped control character")
                }
            }
            throw IllegalArgumentException("Unterminated JSON string")
        }

        private fun parseEscape() {
            if (index >= source.length) throw IllegalArgumentException("Incomplete JSON escape")
            when (source[index++]) {
                '"', '\\', '/', 'b', 'f', 'n', 'r', 't' -> Unit
                'u' -> repeat(4) {
                    if (index >= source.length || source[index] !in '0'..'9' &&
                        source[index] !in 'a'..'f' && source[index] !in 'A'..'F'
                    ) throw IllegalArgumentException("Invalid Unicode escape")
                    index++
                }
                else -> throw IllegalArgumentException("Invalid JSON escape")
            }
        }

        private fun parseNumber() {
            consume('-')
            when {
                consume('0') -> {
                    if (peek() in '0'..'9') throw IllegalArgumentException("Leading zero")
                }
                peek() in '1'..'9' -> consumeDigits()
                else -> throw IllegalArgumentException("Invalid JSON number")
            }

            if (consume('.')) {
                if (peek() !in '0'..'9') throw IllegalArgumentException("Missing fraction digits")
                consumeDigits()
            }

            if (peek() == 'e' || peek() == 'E') {
                index++
                if (peek() == '+' || peek() == '-') index++
                if (peek() !in '0'..'9') throw IllegalArgumentException("Missing exponent digits")
                consumeDigits()
            }
        }

        private fun consumeDigits() {
            while (peek() in '0'..'9') index++
        }

        private fun parseLiteral(literal: String) {
            if (!source.startsWith(literal, index)) {
                throw IllegalArgumentException("Invalid JSON literal")
            }
            index += literal.length
        }

        private fun skipWhitespace() {
            while (peek() == ' ' || peek() == 0x09.toChar() || peek() == 0x0A.toChar() || peek() == 0x0D.toChar()) {
                index++
            }
        }

        private fun checkDepth(depth: Int) {
            if (depth > MAX_DEPTH) throw IllegalArgumentException("JSON nesting limit exceeded")
        }

        private fun peek(): Char = source.getOrNull(index) ?: '\u0000'

        private fun expect(expected: Char) {
            if (!consume(expected)) throw IllegalArgumentException("Expected $expected")
        }

        private fun consume(expected: Char): Boolean {
            if (peek() != expected) return false
            index++
            return true
        }
    }
}
