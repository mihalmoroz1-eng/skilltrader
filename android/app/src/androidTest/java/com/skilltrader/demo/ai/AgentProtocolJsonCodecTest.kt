package com.skilltrader.demo.ai

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class AgentProtocolJsonCodecTest {
    @Test
    fun dispatchUsesCanonicalFlatEnvelopeAndNestedBody() {
        val json = JSONObject(AgentProtocolJsonCodec.encode(dispatch()))
        assertEquals(1, json.getInt("protocolVersion"))
        assertEquals("android", json.getString("senderPlatform"))
        assertEquals("mission.dispatch", json.getString("type"))
        assertFalse(json.has("envelope"))

        val body = json.getJSONObject("body")
        assertEquals("market", body.getString("agentId"))
        assertEquals("initial", body.getString("stage"))
        assertEquals("BTCUSDT", body.getJSONObject("input").getString("symbol"))
    }

    @Test
    fun optionalFieldsAreOmittedAndEnumValuesAreLowercase() {
        val message = MissionResultMessage(
            envelope = envelope(),
            missionId = missionId,
            status = AgentProtocolStatus.FAILED,
            resultDigest = null,
            failureCode = AgentProtocolFailureCode.MODEL_CALL_FAILED
        )
        val body = JSONObject(AgentProtocolJsonCodec.encode(message)).getJSONObject("body")
        assertEquals("failed", body.getString("status"))
        assertEquals("model_call_failed", body.getString("failureCode"))
        assertFalse(body.has("resultDigest"))
    }

    @Test
    fun heartbeatCapabilitiesAreStableAndSorted() {
        val message = DeviceHeartbeatMessage(
            envelope = envelope(),
            capabilities = setOf("voice_output", "local_llm"),
            activeModelId = null,
            availableMemoryMb = 512,
            batteryPercent = 80
        )
        val body = JSONObject(AgentProtocolJsonCodec.encode(message)).getJSONObject("body")
        val capabilities = body.getJSONArray("capabilities")
        assertEquals("local_llm", capabilities.getString(0))
        assertEquals("voice_output", capabilities.getString(1))
        assertTrue(body.has("availableMemoryMb"))
    }

    private val missionId = "33333333-3333-4333-8333-333333333333"

    private fun envelope() = AgentProtocolEnvelope(
        protocolVersion = 1,
        messageId = "11111111-1111-4111-8111-111111111111",
        correlationId = "22222222-2222-4222-8222-222222222222",
        senderDeviceId = "android-device-01",
        senderPlatform = AgentProtocolPlatform.ANDROID,
        sentAtMs = 1_800_000_000_000L,
        expiresAtMs = 1_800_000_060_000L
    )

    private fun dispatch() = MissionDispatchMessage(
        envelope = envelope(),
        missionId = missionId,
        agentId = "market",
        stage = AgentProtocolStage.INITIAL,
        promptVersion = "v1",
        sourceDigest = "a".repeat(64),
        deadlineAtMs = 1_800_000_030_000L,
        modelCallBudget = 1,
        inputJson = """{"symbol":"BTCUSDT","interval":"15m"}"""
    )
}
