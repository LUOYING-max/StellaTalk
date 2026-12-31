package com.stellatalk.backend.proactive;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.common.ApiException;
import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

class ProactiveGeneratorTest {
    private static final Instant NOW = Instant.parse("2026-11-09T05:00:00Z");
    private final ObjectMapper mapper = new ObjectMapper();
    private final RecordingTransport transport = new RecordingTransport();
    private ProactiveGenerator generator() {
        return new ProactiveGenerator(mapper, Set.of("api.example.com"), host -> new InetAddress[] {
                InetAddress.getByAddress(new byte[] {8, 8, 8, 8}) }, transport);
    }
    private ObjectNode connection(String type) {
        return mapper.createObjectNode().put("enabled", true).put("providerType", type)
                .put("baseUrl", "https://api.example.com/v1/").put("apiKey", "private-provider-key")
                .put("defaultModel", "fallback-model").put("requestTimeoutMs", 3600000);
    }
    private ObjectNode persona() {
        return mapper.createObjectNode().put("systemPrompt", "你是温柔的伙伴。")
                .put("memory", "用户喜欢散步").put("memoryEnabled", true)
                .put("model", "test-model").put("temperature", 0.7).put("maxOutputTokens", 1000000);
    }
    private String generate(String type) {
        return generator().generate(persona(), connection(type), List.of(
                new ProactiveModels.ContextMessage("user", "最近忙一些。", NOW.toEpochMilli() - 3600000),
                new ProactiveModels.ContextMessage("assistant", "记得休息。", NOW.toEpochMilli() - 3500000)), NOW, "Asia/Shanghai");
    }

    @Test void openAiUsesAuthenticatedNonStreamingRequestAndExplicitInternalEvent() throws Exception {
        transport.response = "{\"choices\":[{\"message\":{\"content\":\"  想到你说最近很忙。今天有空休息一下吗？  \"}}]}";
        assertEquals("想到你说最近很忙。今天有空休息一下吗？", generate("openai"));
        JsonNode body = mapper.readTree(transport.body);
        assertEquals("https://api.example.com/v1/chat/completions", transport.uri.toString());
        assertEquals("Bearer private-provider-key", transport.headers.get("Authorization"));
        assertFalse(body.path("stream").asBoolean());
        assertEquals(2048, body.path("max_tokens").asInt());
        assertEquals(Duration.ofSeconds(60), transport.timeout);
        assertTrue(body.path("messages").path(0).path("content").asText().contains("用户喜欢散步"));
        assertTrue(body.path("messages").path(0).path("content").asText().contains("并非回复一条新的用户消息"));
        assertEquals("最近忙一些。", body.path("messages").path(1).path("content").asText());
        assertTrue(body.path("messages").path(3).path("content").asText().contains("不是用户发言"));
        assertFalse(transport.uri.toString().contains("private-provider-key"));
    }

    @Test void anthropicKeepsSystemSeparateAndReadsOnlyTextContent() throws Exception {
        transport.response = "{\"content\":[{\"type\":\"thinking\",\"text\":\"hidden\"},{\"type\":\"text\",\"text\":\"来聊聊。\"}]}";
        assertEquals("来聊聊。", generate("anthropic"));
        JsonNode body = mapper.readTree(transport.body);
        assertEquals("https://api.example.com/v1/messages", transport.uri.toString());
        assertEquals("private-provider-key", transport.headers.get("x-api-key"));
        assertEquals("2023-06-01", transport.headers.get("anthropic-version"));
        assertTrue(body.path("system").asText().contains("你是温柔的伙伴。"));
        assertEquals("user", body.path("messages").path(0).path("role").asText());
        assertFalse(body.path("stream").asBoolean());
    }

    @Test void geminiMapsRolesEncodesModelAndExcludesThinkingParts() throws Exception {
        transport.response = "{\"candidates\":[{\"content\":{\"parts\":[{\"thought\":true,\"text\":\"秘密思考\"},{\"text\":\"想到一个轻松的话题。\"}]}}]}";
        assertEquals("想到一个轻松的话题。", generator().generate(persona().put("model", "models/test model"),
                connection("gemini").put("baseUrl", "https://api.example.com/v1beta"), List.of(
                        new ProactiveModels.ContextMessage("assistant", "之前的话。", NOW.toEpochMilli() - 1)), NOW, "UTC"));
        JsonNode body = mapper.readTree(transport.body);
        assertEquals("https://api.example.com/v1beta/models/test%20model:generateContent", transport.uri.toString());
        assertEquals("private-provider-key", transport.headers.get("x-goog-api-key"));
        assertEquals("model", body.path("contents").path(0).path("role").asText());
        assertEquals("user", body.path("contents").path(1).path("role").asText());
        assertTrue(body.path("systemInstruction").path("parts").path(0).path("text").asText().contains("主动联系事件"));
    }

    @Test void disabledMemoryNeverEntersRequestAndEmptyPersonaModelUsesConnectionDefault() throws Exception {
        transport.response = "{\"choices\":[{\"message\":{\"content\":\"你好。\"}}]}";
        generator().generate(persona().put("model", "").put("memoryEnabled", false), connection("openai"), List.of(), NOW, "UTC");
        JsonNode body = mapper.readTree(transport.body);
        assertEquals("fallback-model", body.path("model").asText());
        assertFalse(new String(transport.body, StandardCharsets.UTF_8).contains("用户喜欢散步"));
    }

    @Test void narrationPreferenceReachesEveryProviderAndOnlyExplicitTrueEnablesIt() throws Exception {
        for (String provider : List.of("openai", "anthropic", "gemini")) {
            transport.response = switch (provider) {
                case "anthropic" -> "{\"content\":[{\"type\":\"text\",\"text\":\"你好。\"}]}";
                case "gemini" -> "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"你好。\"}]}}]}";
                default -> "{\"choices\":[{\"message\":{\"content\":\"你好。\"}}]}";
            };
            for (int state = 0; state < 4; state++) {
                var current = persona().put("systemPrompt", "旧样式要求每句话加动作旁白。");
                if (state == 1) current.put("narrationEnabled", false);
                if (state == 2) current.put("narrationEnabled", true);
                if (state == 3) current.put("narrationEnabled", "true");
                generator().generate(current, connection(provider), List.of(), NOW, "UTC");
                JsonNode body = mapper.readTree(transport.body);
                String system = switch (provider) {
                    case "anthropic" -> body.path("system").asText();
                    case "gemini" -> body.path("systemInstruction").path("parts").path(0).path("text").asText();
                    default -> body.path("messages").path(0).path("content").asText();
                };
                assertTrue(system.contains("旁白描写已" + (state == 2 ? "开启" : "关闭")));
                assertTrue(system.indexOf("【本轮聊天表达偏好") > system.indexOf("旧样式要求"));
                assertTrue(system.contains("优先于人格、长期记忆和历史消息中冲突的聊天样式要求"));
                assertTrue(system.contains("不限制用户明确要求的写作、故事、剧本或代码任务"));
                if (state == 2) {
                    assertTrue(system.contains("仅在情境确有需要时偶尔加一句简短"));
                    assertTrue(system.contains("不虚构用户的动作、想法或感受"));
                    assertTrue(system.contains("旁白中的动作、神态、环境或心理描写必须完整放在中文全角括号“（……）”内，与对话正文清楚分开；普通对话不要加括号，不用星号代替括号。示例：（轻轻点头）我在听。"));
                    assertTrue(system.indexOf("必须完整放在中文全角括号") > system.indexOf("不虚构用户的动作、想法或感受"));
                    assertTrue(system.indexOf("示例：（轻轻点头）我在听。") < system.indexOf("普通描写不用反引号或代码块包装"));
                } else {
                    assertFalse(system.contains("必须完整放在中文全角括号"));
                    assertTrue(system.contains("不用括号、星号、反引号或代码块插入舞台动作"));
                }
            }
        }
    }

    @Test void savedNameOverridesDocumentTrueNameWithoutRewritingPersonaMemoryOrHistoryForEveryProvider() throws Exception {
        String document = "你叫铛铛，这是你的本名。性格温柔，故事里的朋友叫小满。";
        String memory = "铛铛曾陪用户散步，朋友小满送过一本书。";
        var current = persona().put("name", "灵感").put("systemPrompt", document).put("memory", memory);
        JsonNode original = current.deepCopy();
        var history = List.of(new ProactiveModels.ContextMessage("assistant", "我是铛铛，小满是我的朋友。", NOW.minusSeconds(60).toEpochMilli()));
        for (String provider : List.of("openai", "anthropic", "gemini")) {
            transport.response = switch (provider) {
                case "anthropic" -> "{\"content\":[{\"type\":\"text\",\"text\":\"你好。\"}]}";
                case "gemini" -> "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"你好。\"}]}}]}";
                default -> "{\"choices\":[{\"message\":{\"content\":\"你好。\"}}]}";
            };
            generator().generate(current, connection(provider), history, NOW, "UTC");
            JsonNode body = mapper.readTree(transport.body);
            String system = switch (provider) {
                case "anthropic" -> body.path("system").asText();
                case "gemini" -> body.path("systemInstruction").path("parts").path(0).path("text").asText();
                default -> body.path("messages").path(0).path("content").asText();
            };
            assertTrue(system.contains("当前名字：\"灵感\""));
            assertTrue(system.contains("唯一的当前姓名、身份称呼与自称"));
            assertTrue(system.contains("只作来源角色名或历史称呼，不是你的本名、真名或真实身份"));
            assertTrue(system.contains("不能用文档旧名自称"));
            assertTrue(system.contains("不能把当前名字解释为界面名、显示名、昵称或动态名字"));
            assertTrue(system.contains("故事中的其他角色或其他人的姓名保留原义，不批量替换"));
            assertTrue(system.indexOf("【本轮当前伙伴姓名规则】") > system.indexOf(memory));
            assertTrue(system.contains(document));
            assertTrue(system.contains("旁白描写已关闭"));
            assertTrue(new String(transport.body, StandardCharsets.UTF_8).contains(history.getFirst().content()));
            assertEquals(original, current);
        }
    }

    @Test void trustedTimeUsesConfiguredTimezoneAndLatestValidUserTimestampRatherThanContextOrder() throws Exception {
        transport.response = "{\"choices\":[{\"message\":{\"content\":\"今天有想聊的话题吗？\"}}]}";
        generator().generate(persona(), connection("openai"), List.of(
                new ProactiveModels.ContextMessage("user", "较新的用户消息。", NOW.minusSeconds(5400).toEpochMilli()),
                new ProactiveModels.ContextMessage("assistant", "刚刚的助理消息。", NOW.minusSeconds(5).toEpochMilli()),
                new ProactiveModels.ContextMessage("user", "旧的用户消息。", NOW.minusSeconds(86400).toEpochMilli()),
                new ProactiveModels.ContextMessage("user", "未来的错误时间。", NOW.plusSeconds(3600).toEpochMilli())),
                NOW, "Asia/Shanghai");
        String system = mapper.readTree(transport.body).path("messages").path(0).path("content").asText();
        assertTrue(system.contains("服务器本次生成时间：2026-11-09T13:00+08:00[Asia/Shanghai]"));
        assertTrue(system.contains("用户设置时区：Asia/Shanghai；用户当地时段：中午"));
        assertTrue(system.contains("最近一条已知用户发言时间：2026-11-09T11:30+08:00[Asia/Shanghai]"));
        assertTrue(system.contains("距本次生成已过去 1小时30分钟"));
        assertTrue(system.contains("可信内部时间参考，不是用户发言"));
        assertTrue(system.contains("不要用未回复的时长催促用户"));
    }

    @Test void missingReliableUserTimeDoesNotInventAnElapsedDurationAndNightIsLocallyCorrect() throws Exception {
        transport.response = "{\"choices\":[{\"message\":{\"content\":\"想到一个轻松的话题。\"}}]}";
        generator().generate(persona(), connection("openai"), List.of(
                new ProactiveModels.ContextMessage("assistant", "之前的话。", NOW.minusSeconds(60).toEpochMilli()),
                new ProactiveModels.ContextMessage("user", "无效时间。", 0)), NOW, "America/Los_Angeles");
        String system = mapper.readTree(transport.body).path("messages").path(0).path("content").asText();
        assertTrue(system.contains("服务器本次生成时间：2026-11-08T21:00-08:00[America/Los_Angeles]"));
        assertTrue(system.contains("用户当地时段：晚上"));
        assertTrue(system.contains("未提供可靠的最近用户发言时间"));
        assertFalse(system.contains("距本次生成已过去"));
        assertTrue(system.contains("不要臆测用户行为"));
    }

    @Test void eachHistoricalMessageHasAnOrderedLocalAndUtcTimeIndexAndCalendarDates() throws Exception {
        transport.response = "{\"choices\":[{\"message\":{\"content\":\"今天有想聊的话题吗？\"}}]}";
        generator().generate(persona(), connection("openai"), List.of(
                new ProactiveModels.ContextMessage("user", "今天想早点休息。", Instant.parse("2026-11-08T15:30:00Z").toEpochMilli()),
                new ProactiveModels.ContextMessage("assistant", "明天再慢慢聊。", Instant.parse("2026-11-08T16:30:00Z").toEpochMilli()),
                new ProactiveModels.ContextMessage("user", "没有可靠时间的记录。", 0)), NOW, "Asia/Shanghai");
        String system = mapper.readTree(transport.body).path("messages").path(0).path("content").asText();
        String first = "第1条 user：本地发送时间=2026-11-08T23:30+08:00[Asia/Shanghai]；UTC发送时间=2026-11-08T15:30:00Z";
        String second = "第2条 assistant：本地发送时间=2026-11-09T00:30+08:00[Asia/Shanghai]；UTC发送时间=2026-11-08T16:30:00Z";
        String third = "第3条 user：时间未知，未提供可靠的发送时间";
        assertTrue(system.contains(first));
        assertTrue(system.indexOf(first) < system.indexOf(second));
        assertTrue(system.indexOf(second) < system.indexOf(third));
        assertTrue(system.contains("今天=2026-11-09；昨天=2026-11-08；明天=2026-11-10"));
        assertTrue(system.contains("相对日期以该条的本地发送日期为锚点"));
        assertTrue(system.contains("不包含最后的应用内部主动联系事件"));
    }

    @Test void exactHostAllowlistRejectsUnsafeUrlsBeforeAnyProviderRequest() {
        for (String url : List.of("http://api.example.com", "https://evil.example/api.example.com",
                "https://api.example.com.evil.example", "https://api.example.com:8443/v1",
                "https://user:password@api.example.com", "https://api.example.com/v1?key=private-value",
                "https://api.example.com/v1#fragment", "https://127.0.0.1/v1", "https://[::1]/v1")) {
            ApiException exception = assertThrows(ApiException.class,
                    () -> generator().validateConnection(connection("openai").put("baseUrl", url)));
            assertEquals("PROACTIVE_CONFIGURATION", exception.getCode());
            assertFalse(exception.getMessage().contains("private-value"));
        }
        assertEquals(0, transport.calls);
    }

    @Test void allResolvedAddressesMustBePublicIncludingMixedDnsAnswers() throws Exception {
        ProactiveGenerator local = new ProactiveGenerator(mapper, Set.of("api.example.com"), host -> new InetAddress[] {
                InetAddress.getByName("8.8.8.8"), InetAddress.getByName("127.0.0.1") }, transport);
        assertThrows(ApiException.class, () -> local.validateConnection(connection("openai")));
        for (String address : List.of("0.0.0.0", "10.1.2.3", "127.0.0.1", "169.254.169.254", "172.16.1.1",
                "192.168.1.1", "100.64.0.1", "192.0.2.1", "198.18.0.1", "198.51.100.2", "203.0.113.1",
                "224.0.0.1", "240.0.0.1", "::", "::1", "fd00::1", "fe80::1", "2001:db8::1", "2002::1", "3fff::1"))
            assertFalse(ProactiveGenerator.publicAddress(InetAddress.getByName(address)), address);
        for (String address : List.of("8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"))
            assertTrue(ProactiveGenerator.publicAddress(InetAddress.getByName(address)), address);
        assertEquals(0, transport.calls);
    }

    @Test void unavailableConnectionsMissingKeysAndHeaderInjectionFailClosed() {
        assertThrows(ApiException.class, () -> generator().validateConnection(connection("openai").put("enabled", false)));
        assertThrows(ApiException.class, () -> generator().validateConnection(connection("unknown")));
        for (String key : List.of("", "  ", "key\r\nInjected: value", "key\0suffix"))
            assertThrows(ApiException.class, () -> generator().validateConnection(connection("openai").put("apiKey", key)));
        assertEquals(0, transport.calls);
    }

    @Test void upstreamFailuresOversizedEmptyAndMalformedBodiesNeverEchoProviderSecrets() {
        for (String response : List.of("not-json private-provider-key", "{}", "{\"error\":\"private-provider-key\"}",
                "{\"choices\":[{\"message\":{\"content\":\"   \"}}]}", "x".repeat(ProactiveGenerator.MAX_RESPONSE_BYTES + 1))) {
            transport.response = response;
            ApiException exception = assertThrows(ApiException.class, () -> generate("openai"));
            assertEquals("PROACTIVE_GENERATION_FAILED", exception.getCode());
            assertFalse(exception.getMessage().contains("private-provider-key"));
        }
        transport.status = 302;
        assertThrows(ApiException.class, () -> generate("openai"));
        transport.status = 500;
        assertThrows(ApiException.class, () -> generate("openai"));
    }

    @Test void filtersControlCharactersAndRejectsOutputBeyondBound() throws Exception {
        transport.response = mapper.writeValueAsString(Map.of("choices", List.of(Map.of("message", Map.of("content", "\u202e你好\0。\n休息一下。")))));
        assertEquals("你好。\n休息一下。", generate("openai"));
        transport.response = mapper.writeValueAsString(Map.of("choices", List.of(Map.of("message", Map.of("content", "你".repeat(4001))))));
        assertThrows(ApiException.class, () -> generate("openai"));
    }

    @Test void transportExceptionsRemainSafe() {
        ProactiveGenerator unavailable = new ProactiveGenerator(mapper, Set.of("api.example.com"),
                host -> new InetAddress[] { InetAddress.getByName("8.8.8.8") },
                (uri, headers, body, timeout) -> { throw new IOException("private-provider-key upstream diagnostic"); });
        ApiException exception = assertThrows(ApiException.class,
                () -> unavailable.generate(persona(), connection("openai"), List.of(), NOW, "UTC"));
        assertFalse(exception.getMessage().contains("private-provider-key"));
    }

    @Test void momentReactionsAcceptUsableJsonFencesAndPlainReplies() throws Exception {
        for(String content:List.of("{\"liked\":true,\"comment\":\"看到了你的分享。\"}",
                "```json\n{\"liked\":true,\"comment\":\"看到了你的分享。\"}\n```",
                "看到了你的分享。")){
            transport.response=mapper.writeValueAsString(Map.of("choices",List.of(Map.of("message",Map.of("content",content)))));
            var reaction=generator().generateMomentReaction(persona(),connection("openai"),List.of(),NOW,"UTC","今天的分享",List.of());
            assertEquals("看到了你的分享。",reaction.comment());
            assertEquals(content.startsWith("{")||content.startsWith("```"),reaction.liked());
        }
    }

    @Test void malformedMomentReactionsRemainPrivateFailuresRatherThanVisibleComments() throws Exception {
        for(String content:List.of("{\"liked\":true,\"comment\":", "{\"error\":\"private-provider-key\"}",
                "```json\nnot json\n```", "```unexpected\nprovider trace\n```", "https://private.example.com", "长".repeat(1001))){
            transport.response=mapper.writeValueAsString(Map.of("choices",List.of(Map.of("message",Map.of("content",content)))));
            var error=assertThrows(ApiException.class,()->generator().generateMomentReaction(persona(),connection("openai"),List.of(),NOW,"UTC","分享",List.of()));
            assertFalse(error.getMessage().contains("private-provider-key"));
        }
    }

    private static final class RecordingTransport implements ProactiveGenerator.Transport {
        URI uri;
        Map<String, String> headers;
        byte[] body;
        Duration timeout;
        String response;
        int status = 200;
        int calls;
        @Override public ProactiveGenerator.Response send(URI uri, Map<String, String> headers, byte[] body, Duration timeout) {
            this.uri = uri;
            this.headers = headers;
            this.body = body;
            this.timeout = timeout;
            calls++;
            return new ProactiveGenerator.Response(status, response.getBytes(StandardCharsets.UTF_8));
        }
    }
}
