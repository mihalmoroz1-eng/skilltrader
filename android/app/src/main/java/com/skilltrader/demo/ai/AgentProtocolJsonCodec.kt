package com.skilltrader.demo.ai

import org.json.JSONArray
import org.json.JSONObject

/**
 * Encodes Android protocol DTOs into the canonical v1 JSON envelope used by shared/agentProtocol.ts.
 * Keep field names and enum wire values aligned with the TypeScript Zod schema.
 */
object AgentProtocolJsonCodec {
    fun encode(message: AgentProtocolMessage): String {
        val envelope = message.envelope
        val root = JSONObject()
            .put("protocolVersion", envelope.protocolVersion)
            .put("messageId", envelope.messageId)
            .put("correlationId", envelope.correlationId)
            .put("senderDeviceId", envelope.senderDeviceId)
            .put("senderPlatform", envelope.senderPlatform.wireValue)
            .put("sentAtMs", envelope.sentAtMs)
            .put("expiresAtMs", envelope.expiresAtMs)

        val body = when (message) {
            is MissionDispatchMessage -> JSONObject()
                .put("missionId", message.missionId)
                .put("agentId", message.agentId)
                .putOptional("stage", message.stage?.wireValue)
                .put("promptVersion", message.promptVersion)
                .put("sourceDigest", message.sourceDigest)
                .put("deadlineAtMs", message.deadlineAtMs)
                .put("modelCallBudget", message.modelCallBudget)
                .put("input", JSONObject(message.inputJson))
            is MissionResultMessage -> JSONObject()
                .put("missionId", message.missionId)
                .put("status", message.status.wireValue)
                .putOptional("resultDigest", message.resultDigest)
                .putOptional("failureCode", message.failureCode?.wireValue)
            is MissionCancelMessage -> JSONObject()
                .put("missionId", message.missionId)
                .put("reason", message.reason)
            is DeviceHeartbeatMessage -> JSONObject()
                .put("capabilities", JSONArray(message.capabilities.sorted()))
                .putOptional("activeModelId", message.activeModelId)
                .putOptional("availableMemoryMb", message.availableMemoryMb)
                .putOptional("batteryPercent", message.batteryPercent)
        }

        root.put("type", message.typeWireValue)
        root.put("body", body)
        return root.toString()
    }

    private fun JSONObject.putOptional(key: String, value: String?): JSONObject =
        apply { if (value != null) put(key, value) }

    private fun JSONObject.putOptional(key: String, value: Int?): JSONObject =
        apply { if (value != null) put(key, value) }

    private val AgentProtocolPlatform.wireValue: String
        get() = when (this) {
            AgentProtocolPlatform.DESKTOP -> "desktop"
            AgentProtocolPlatform.ANDROID -> "android"
        }

    private val AgentProtocolStage.wireValue: String
        get() = when (this) {
            AgentProtocolStage.INITIAL -> "initial"
            AgentProtocolStage.REBUTTAL -> "rebuttal"
        }

    private val AgentProtocolStatus.wireValue: String
        get() = when (this) {
            AgentProtocolStatus.COMPLETED -> "completed"
            AgentProtocolStatus.FAILED -> "failed"
            AgentProtocolStatus.CANCELLED -> "cancelled"
        }

    private val AgentProtocolFailureCode.wireValue: String
        get() = when (this) {
            AgentProtocolFailureCode.MODEL_CALL_FAILED -> "model_call_failed"
            AgentProtocolFailureCode.INVALID_MODEL_OUTPUT -> "invalid_model_output"
            AgentProtocolFailureCode.CALL_BUDGET_EXHAUSTED -> "call_budget_exhausted"
            AgentProtocolFailureCode.DEADLINE_EXCEEDED -> "deadline_exceeded"
            AgentProtocolFailureCode.CANCELLED_BY_OWNER -> "cancelled_by_owner"
        }

    private val AgentProtocolMessage.typeWireValue: String
        get() = when (this) {
            is MissionDispatchMessage -> "mission.dispatch"
            is MissionResultMessage -> "mission.result"
            is MissionCancelMessage -> "mission.cancel"
            is DeviceHeartbeatMessage -> "device.heartbeat"
        }
}
