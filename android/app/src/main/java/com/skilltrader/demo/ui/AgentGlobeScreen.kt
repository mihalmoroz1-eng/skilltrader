package com.skilltrader.demo.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.skilltrader.demo.ai.AndroidRuntimeProbe
import com.skilltrader.demo.ai.LocalModelRuntimePolicy
import com.skilltrader.demo.ai.LocalRuntimeStatus
import kotlin.math.cos
import kotlin.math.sin

private data class AgentNode(
    val name: String,
    val role: String,
    val angleDegrees: Float,
    val orbit: Float,
    val color: Color
)

private val agentNodes = listOf(
    AgentNode("Market", "Рыночные данные", -90f, 0.78f, Color(0xFF39D6C5)),
    AgentNode("Strategy", "Стратегии", -38f, 0.90f, Color(0xFF8A9BFF)),
    AgentNode("Risk", "Риск-контроль", 14f, 0.78f, Color(0xFFFFC078)),
    AgentNode("Critic", "Проверка доказательств", 66f, 0.90f, Color(0xFFFF8585)),
    AgentNode("Bull", "Бычий сценарий", 118f, 0.78f, Color(0xFF45D6A4)),
    AgentNode("Bear", "Медвежий сценарий", 170f, 0.90f, Color(0xFFB69CFF)),
    AgentNode("Research", "Исследования", 222f, 0.78f, Color(0xFF73B7FF)),
    AgentNode("Strategy Author", "Разработка стратегий", 274f, 0.90f, Color(0xFFB8E986))
)

@Composable
fun AgentGlobeScreen() {
    val context = LocalContext.current
    val runtimePlan = remember(context) {
        runCatching {
            LocalModelRuntimePolicy.select(AndroidRuntimeProbe.read(context))
        }.getOrNull()
    }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            "AI-команда SkillTrade",
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold
        )
        Text(
            "Восемь специализированных ролей работают по ограниченным контрактам. Каждый результат проходит проверку доказательств и правил безопасности.",
            color = Color(0xFFB6C5D4)
        )

        Card(
            colors = CardDefaults.cardColors(
                containerColor = if (runtimePlan?.status == LocalRuntimeStatus.READY) {
                    Color(0xFF15352F)
                } else {
                    Color(0xFF3A2B1C)
                }
            )
        ) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Ресурсы устройства", fontWeight = FontWeight.SemiBold)
                Text(
                    when {
                        runtimePlan == null -> "Не удалось получить системные показатели устройства."
                        runtimePlan.status == LocalRuntimeStatus.READY ->
                            "Устройство проходит предварительные проверки для компактных локальных моделей."
                        else -> "Локальный AI приостановлен: ${runtimePlan.reason}."
                    },
                    color = Color(0xFFE8D5BF),
                    style = MaterialTheme.typography.bodySmall
                )
                Text(
                    "Проверка ресурсов не означает, что модели загружены: движок llama.cpp ещё не подключён.",
                    color = Color(0xFFB6C5D4),
                    style = MaterialTheme.typography.bodySmall
                )
            }
        }

        Card(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(18.dp),
            colors = CardDefaults.cardColors(containerColor = Color(0xFF101F31))
        ) {
            Column(
                modifier = Modifier.padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text("Глобус взаимодействия агентов", fontWeight = FontWeight.SemiBold)
                Canvas(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(270.dp)
                ) {
                    val center = Offset(size.width / 2f, size.height / 2f)
                    val radius = minOf(size.width * 0.31f, size.height * 0.39f)
                    val sphereCenter = Offset(center.x, center.y + 4.dp.toPx())
                    val sphereSize = Size(radius * 2f, radius * 2f)

                    drawCircle(
                        brush = Brush.radialGradient(
                            colors = listOf(Color(0xFF1C5670), Color(0xFF102B48), Color(0xFF071421)),
                            center = Offset(sphereCenter.x - radius * 0.28f, sphereCenter.y - radius * 0.35f),
                            radius = radius * 1.65f
                        ),
                        radius = radius,
                        center = sphereCenter
                    )
                    drawCircle(
                        color = Color(0xFF39D6C5).copy(alpha = 0.55f),
                        radius = radius,
                        center = sphereCenter,
                        style = Stroke(width = 1.4.dp.toPx())
                    )
                    drawOval(
                        color = Color(0xFF73B7FF).copy(alpha = 0.38f),
                        topLeft = Offset(sphereCenter.x - radius, sphereCenter.y - radius * 0.34f),
                        size = Size(radius * 2f, radius * 0.68f),
                        style = Stroke(width = 1.dp.toPx())
                    )
                    drawOval(
                        color = Color(0xFF73B7FF).copy(alpha = 0.28f),
                        topLeft = Offset(sphereCenter.x - radius * 0.48f, sphereCenter.y - radius),
                        size = Size(radius * 0.96f, radius * 2f),
                        style = Stroke(width = 1.dp.toPx())
                    )

                    val projected = agentNodes.map { node ->
                        val angle = Math.toRadians(node.angleDegrees.toDouble())
                        val depth = cos(angle).toFloat()
                        val x = sphereCenter.x + sin(angle).toFloat() * radius * node.orbit
                        val y = sphereCenter.y + depth * radius * 0.54f
                        Offset(x, y)
                    }

                    projected.forEachIndexed { index, point ->
                        drawLine(
                            color = agentNodes[index].color.copy(alpha = 0.48f),
                            start = sphereCenter,
                            end = point,
                            strokeWidth = 1.3.dp.toPx()
                        )
                        drawCircle(
                            color = agentNodes[index].color.copy(alpha = 0.18f),
                            radius = 11.dp.toPx(),
                            center = point
                        )
                        drawCircle(
                            color = agentNodes[index].color,
                            radius = 5.dp.toPx(),
                            center = point
                        )
                    }
                    drawCircle(
                        color = Color(0xFF39D6C5),
                        radius = 7.dp.toPx(),
                        center = sphereCenter
                    )
                    drawCircle(
                        color = Color.White.copy(alpha = 0.9f),
                        radius = 2.dp.toPx(),
                        center = sphereCenter
                    )
                }
                Text(
                    "Центр координации связывает роли; линии показывают разрешённые направления передачи структурированных данных.",
                    style = MaterialTheme.typography.bodySmall,
                    color = Color(0xFF9FB2C5)
                )
            }
        }

        Text("Роли и ответственность", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        agentNodes.forEach { agent ->
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = Color(0xFF142437))
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Canvas(modifier = Modifier.width(14.dp).height(14.dp)) {
                        drawCircle(color = agent.color, radius = size.minDimension / 2f)
                    }
                    Spacer(Modifier.width(10.dp))
                    Column {
                        Text(agent.name, fontWeight = FontWeight.SemiBold)
                        Text(agent.role, color = Color(0xFF9FB2C5), style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }

        Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF3A2B1C))) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Режим этой Android-сборки", fontWeight = FontWeight.SemiBold, color = Color(0xFFFFC078))
                Text(
                    "OFFLINE DEMO. Глобус — архитектурная визуализация, а не индикатор работающих AI-вызовов. В этой сборке не подключены Ollama, AI-сервер и биржевые источники; сетевой доступ используется только для рекламы после разрешения UMP.",
                    color = Color(0xFFE8D5BF),
                    style = MaterialTheme.typography.bodySmall
                )
            }
        }
    }
}
