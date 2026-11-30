package com.skilltrader.demo.ai

import org.junit.Assert.assertEquals
import org.junit.Test

class AgentProtocolTest {
    private val now = 1_800_000_000_000L

    @Test
    fun acceptsValidDispatch() {
        assertEquals(
            AgentProtocolValidation.Valid,
            AgentProtocolValidator.validate(dispatch(), now)
        )
    }

    @Test
    fun rejectsUnknownAgentAndOversizedInput() {
        assertInvalid(dispatch().copy(agentId = "unknown"), "invalid_agent_id")
        assertInvalid(
            dispatch().copy(inputJson = """{"data":"${"x".repeat(AgentProtocolValidator.MAX_MESSAGE_BYTES)}"}"""),
            "message_too_large"
        )
    }

    @Test
    fun rejectsMalformedMissionInput() {
        assertInvalid(dispatch().copy(inputJson = "{not-json"), "invalid_input")
    }

    @Test
    fun rejectsExpiredMessagesAndDeadlinesOutsideEnvelope() {
        val expired = dispatch().copy(
            envelope = envelope().copy(
                sentAtMs = now - 120_000,
                expiresAtMs = now - 1
            )
        )
        assertInvalid(expired, "message_expired")
        assertInvalid(dispatch().copy(deadlineAtMs = now + 90_000), "dispatch_deadline_outside_envelope")
    }

    @Test
    fun requiresResultDigestAndOwnerCancellationCode() {
        val result = MissionResultMessage(
            envelope(), missionId, AgentProtocolStatus.COMPLETED, null, null
        )
        assertInvalid(result, "completed_result_requires_digest")
        val cancelled = result.copy(
            status = AgentProtocolStatus.CANCELLED,
            failureCode = AgentProtocolFailureCode.MODEL_CALL_FAILED
        )
        assertInvalid(cancelled, "cancelled_result_requires_owner_code")
    }

    private fun dispatch() = MissionDispatchMessage(
        envelope = envelope(),
        missionId = missionId,
        agentId = "market",
        stage = AgentProtocolStage.INITIAL,
        promptVersion = "v1",
        sourceDigest = "a".repeat(64),
        deadlineAtMs = now + 30_000,
        modelCallBudget = 1,
        inputJson = """{"symbol":"BTCUSDT","interval":"15m"}"""
    )

    private val missionId = "33333333-3333-4333-8333-333333333333"

    private fun envelope() = AgentProtocolEnvelope(
        protocolVersion = 1,
        messageId = "11111111-1111-4111-8111-111111111111",
        correlationId = "22222222-2222-4222-8222-222222222222",
        senderDeviceId = "android-device-01",
        senderPlatform = AgentProtocolPlatform.ANDROID,
        sentAtMs = now,
        expiresAtMs = now + 60_000
    )

    private fun assertInvalid(message: AgentProtocolMessage, reason: String) {
        assertEquals(
            AgentProtocolValidation.Invalid(reason),
            AgentProtocolValidator.validate(message, now)
        )
    }
}
