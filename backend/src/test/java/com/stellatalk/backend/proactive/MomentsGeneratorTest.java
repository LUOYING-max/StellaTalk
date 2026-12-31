package com.stellatalk.backend.proactive;

import static org.junit.jupiter.api.Assertions.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.proactive.ProactiveModels.ContextMessage;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

class MomentsGeneratorTest {
    final ObjectMapper mapper=new ObjectMapper();
    final AtomicReference<byte[]> request=new AtomicReference<>();
    ProactiveGenerator generator(String provider){return new ProactiveGenerator(mapper,Set.of("api.example.com"),host->new InetAddress[]{InetAddress.getByAddress(new byte[]{8,8,8,8})},
            (uri,headers,body,timeout)->{request.set(body);String response=switch(provider){case "anthropic"->"{\"content\":[{\"type\":\"text\",\"text\":\"这是新动态。\"}]}";case "gemini"->"{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"这是新动态。\"}]}}]}";default->"{\"choices\":[{\"message\":{\"content\":\"这是新动态。\"}}]}";};
                return new ProactiveGenerator.Response(200,response.getBytes(StandardCharsets.UTF_8));});}
    ObjectNode persona(){return mapper.createObjectNode().put("systemPrompt","伙伴专属人格").put("memory","这个伙伴的个人记忆").put("memoryEnabled",true).put("model","model");}
    ObjectNode connection(String type){return mapper.createObjectNode().put("enabled",true).put("providerType",type).put("apiKey","private-key").put("baseUrl","https://api.example.com/v1");}
    String system(JsonNode body,String provider){return switch(provider){case "anthropic"->body.path("system").asText();case "gemini"->body.path("systemInstruction").path("parts").path(0).path("text").asText();default->body.path("messages").path(0).path("content").asText();};}
    @Test void eachProviderRetainsPersonaMemoryRealContextAndTrustedTimeButUsesDistinctMomentEvent() throws Exception{
        Instant now=Instant.parse("2026-11-13T12:00:00Z");
        for(String provider:List.of("openai","anthropic","gemini")){
            assertEquals("这是新动态。",generator(provider).generateMoment(persona(),connection(provider),List.of(new ContextMessage("user","真实近期对话",now.minusSeconds(10).toEpochMilli())),now,"Asia/Shanghai",List.of("旧动态用于去重")));
            JsonNode body=mapper.readTree(request.get());String system=system(body,provider);
            assertTrue(system.contains("伙伴专属人格"));assertTrue(system.contains("这个伙伴的个人记忆"));assertTrue(system.contains("2026-11-13T20:00+08:00"));
            assertTrue(system.contains("不得伪造现实离线经历"));assertTrue(system.contains("不要泄露或引用聊天里的隐私"));assertTrue(system.contains("旧动态用于去重"));
            assertFalse(system.contains("自然发起关心、分享或轻松的话题，写一到三句简短的话"));
            String raw=new String(request.get(),StandardCharsets.UTF_8);assertTrue(raw.contains("真实近期对话"));assertTrue(raw.contains("应用内部动态发布事件"));
        }
    }
    @Test void commentReplyUsesActualPostThreadAndCommentDataWithSamePersonaAndMemory() throws Exception{
        Instant now=Instant.parse("2026-11-13T12:00:00Z");var generator=generator("openai");
        generator.generateMomentReply(persona(),connection("openai"),List.of(new ContextMessage("user","近期真实对话",1)),now,"UTC","原动态正文",
                List.of(new ContextMessage("assistant","此前的评论回复",2)),"这条用户评论要被回复");
        JsonNode body=mapper.readTree(request.get());String system=system(body,"openai");assertTrue(system.contains("回复用户在一条账号私密动态下留下的评论"));assertTrue(system.contains("这个伙伴的个人记忆"));
        String event=body.path("messages").get(body.path("messages").size()-1).path("content").asText();
        assertTrue(event.contains("原动态正文"));assertTrue(event.contains("此前的评论回复"));assertTrue(event.contains("这条用户评论要被回复"));assertFalse(event.contains("private-key"));
    }
    @Test void disabledMemoryIsNotIncludedInEitherMomentOrCommentReplyRequest()throws Exception{
        Instant now=Instant.parse("2026-11-13T12:00:00Z");var generator=generator("openai");
        generator.generateMoment(persona().put("memoryEnabled",false),connection("openai"),List.of(),now,"UTC",List.of());
        assertFalse(new String(request.get(),StandardCharsets.UTF_8).contains("这个伙伴的个人记忆"));
        generator.generateMomentReply(persona().put("memoryEnabled",false),connection("openai"),List.of(),now,"UTC","原动态",List.of(),"评论");
        assertFalse(new String(request.get(),StandardCharsets.UTF_8).contains("这个伙伴的个人记忆"));
    }
    @Test void momentsAndRepliesRetainTheSameNarrationPreference()throws Exception{
        Instant now=Instant.parse("2026-11-13T12:00:00Z");var generator=generator("openai");
        for(boolean enabled:new boolean[]{false,true}){
            var current=persona().put("narrationEnabled",enabled);
            String expected="旁白描写已"+(enabled?"开启":"关闭");
            generator.generateMoment(current,connection("openai"),List.of(),now,"UTC",List.of());
            String postSystem=system(mapper.readTree(request.get()),"openai");
            assertTrue(postSystem.contains(expected));
            assertEquals(enabled,postSystem.contains("必须完整放在中文全角括号“（……）”内"));
            assertEquals(enabled,postSystem.contains("普通对话不要加括号，不用星号代替括号。示例：（轻轻点头）我在听。"));
            generator.generateMomentReply(current,connection("openai"),List.of(),now,"UTC","原动态",List.of(),"评论");
            String replySystem=system(mapper.readTree(request.get()),"openai");
            assertTrue(replySystem.contains(expected));
            assertEquals(enabled,replySystem.contains("必须完整放在中文全角括号“（……）”内"));
            assertEquals(enabled,replySystem.contains("普通对话不要加括号，不用星号代替括号。示例：（轻轻点头）我在听。"));
        }
    }
    @Test void currentSavedNameAndPersonaRemainAuthoritativeOverNamesInsideOldPromptsMemoryAndThreads()throws Exception{
        Instant now=Instant.parse("2026-11-13T12:00:00Z");
        for(String provider:List.of("openai","anthropic","gemini")){
            var current=persona().put("name","灵感").put("systemPrompt","你叫铛铛，这是你的本名；性格温柔；故事角色小满是朋友。")
                    .put("memory","铛铛曾和用户聊过天，小满送过书。");
            String original=current.toString();
            generator(provider).generateMomentReply(current,connection(provider),List.of(new ContextMessage("user","旧名字的聊天记录",1)),
                    now,"UTC","旧名字的动态",List.of(new ContextMessage("assistant","旧名字的评论",2)),"现在怎么称呼你");
            String system=system(mapper.readTree(request.get()),provider);
            assertTrue(system.contains("当前名字：\"灵感\""));
            assertTrue(system.contains("不能把当前名字解释为界面名、显示名、昵称或动态名字"));
            assertTrue(system.contains("不是你的本名、真名或真实身份"));
            assertTrue(system.indexOf("当前名字：")>system.indexOf("铛铛曾和用户聊过天"));
            assertTrue(system.contains("性格温柔；故事角色小满是朋友。"));
            assertTrue(system.contains("故事中的其他角色或其他人的姓名保留原义，不批量替换"));
            assertEquals(original,current.toString());
            generator(provider).generateMoment(current,connection(provider),List.of(),now,"UTC",List.of("铛铛的旧动态"));
            String postSystem=system(mapper.readTree(request.get()),provider);
            assertTrue(postSystem.contains("当前名字：\"灵感\""));
            assertTrue(postSystem.contains("不能用文档旧名自称"));
        }
    }
    @Test void reactionsUseTheRealPostAndPersonaAndParseBoundedStructuredProviderOutput()throws Exception{
        String reaction="{\"liked\":true,\"comment\":\"认真看到了你的分享。\"}";
        ProactiveGenerator generator=new ProactiveGenerator(mapper,Set.of("api.example.com"),host->new InetAddress[]{InetAddress.getByAddress(new byte[]{8,8,8,8})},
                (uri,headers,body,timeout)->{request.set(body);return new ProactiveGenerator.Response(200,mapper.createObjectNode().set("choices",mapper.createArrayNode().add(mapper.createObjectNode().set("message",mapper.createObjectNode().put("content",reaction)))).toString().getBytes(StandardCharsets.UTF_8));});
        var result=generator.generateMomentReaction(persona().put("name","灵感"),connection("openai"),List.of(),Instant.parse("2026-11-13T12:00:00Z"),"UTC","用户刚分享的真实正文",List.of("图片附件描述"));
        assertTrue(result.liked());assertEquals("认真看到了你的分享。",result.comment());
        String raw=new String(request.get(),StandardCharsets.UTF_8);assertTrue(raw.contains("用户刚分享的真实正文"));assertTrue(raw.contains("图片附件描述"));assertTrue(raw.contains("伙伴专属人格"));assertTrue(raw.contains("不能编造图片内容"));
        assertFalse(result.toString().contains("认真看到了你的分享"));
        assertTrue(system(mapper.readTree(request.get()),"openai").contains("当前名字：\"灵感\""));
    }
}
