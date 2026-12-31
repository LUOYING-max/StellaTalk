package com.stellatalk.backend.moments;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.AuthSessionRepository;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.config.CorsProperties;
import com.stellatalk.backend.config.SecurityConfig;
import com.stellatalk.backend.moments.MomentsModels.*;
import java.time.Clock;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(MomentsController.class)
@Import({SecurityConfig.class,MomentsControllerTest.TimeConfiguration.class})
@EnableConfigurationProperties(CorsProperties.class)
@TestPropertySource(properties="app.cors.allowed-origins=https://localhost")
class MomentsControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean MomentsService service;
    @MockitoBean AuthRateLimiter limiter;
    @MockitoBean AuthSessionRepository sessions;
    @MockitoBean com.stellatalk.backend.admin.AdminAccessService adminAccess;
    final UsernamePasswordAuthenticationToken signedIn=new UsernamePasswordAuthenticationToken(new UserPrincipal("owner-a"),null,List.of());
    @TestConfiguration static class TimeConfiguration{@Bean Clock clock(){return Clock.systemUTC();}}
    @Test void allTimelinesSettingsMediaAndMutationsRequireAuthentication()throws Exception{
        for(String path:List.of("","/configs","/posts/post","/posts/updates?ids=id","/posts/sync","/stats","/notifications","/personas/persona/chat-context"))mvc.perform(get("/api/v1/me/moments"+path)).andExpect(status().isUnauthorized());
        for(String path:List.of("/sync","/posts","/personas/persona/posts","/personas/persona/publish","/posts/post/comments","/notifications/post/read"))
            mvc.perform(post("/api/v1/me/moments"+path).contentType(MediaType.APPLICATION_JSON).content("{}")) .andExpect(status().isUnauthorized());
        mvc.perform(put("/api/v1/me/moments/configs/persona").contentType(MediaType.APPLICATION_JSON).content("{}")) .andExpect(status().isUnauthorized());
        mvc.perform(put("/api/v1/me/moments/posts/post/like").contentType(MediaType.APPLICATION_JSON).content("{}")) .andExpect(status().isUnauthorized());
        mvc.perform(delete("/api/v1/me/moments/posts/post")).andExpect(status().isUnauthorized());verifyNoInteractions(service);
    }
    @Test void feedStatsConfigsAndNotificationsAreOwnerScopedAndNotCached()throws Exception{
        when(service.feed("owner-a",null,null,20)).thenReturn(new Page(List.of(),null));when(service.configs("owner-a")).thenReturn(List.of());
        when(service.notifications("owner-a")).thenReturn(List.of());when(service.stats("owner-a","persona")).thenReturn(new Stats(500,100,90));
        mvc.perform(get("/api/v1/me/moments?owner=owner-b").with(authentication(signedIn))).andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store")).andExpect(jsonPath("$.data.items").isArray());
        mvc.perform(get("/api/v1/me/moments/configs?owner=owner-b").with(authentication(signedIn))).andExpect(status().isOk()).andExpect(header().string("Pragma","no-cache"));
        mvc.perform(get("/api/v1/me/moments/stats?personaId=persona&owner=owner-b").with(authentication(signedIn))).andExpect(status().isOk()).andExpect(jsonPath("$.data.postCount").value(500));
        mvc.perform(get("/api/v1/me/moments/notifications?owner=owner-b").with(authentication(signedIn))).andExpect(status().isOk());
        verify(service).feed("owner-a",null,null,20);verify(service).configs("owner-a");verify(service).stats("owner-a","persona");verify(service).notifications("owner-a");verifyNoMoreInteractions(service);
    }
    @Test void allWritesIgnoreCallerSuppliedOwner()throws Exception{
        mvc.perform(post("/api/v1/me/moments/sync?owner=owner-b").with(authentication(signedIn)).contentType(MediaType.APPLICATION_JSON).content("{\"timezone\":\"UTC\",\"personas\":[]}")).andExpect(status().isOk());
        mvc.perform(put("/api/v1/me/moments/configs/persona?owner=owner-b").with(authentication(signedIn)).contentType(MediaType.APPLICATION_JSON).content("{\"version\":1}")).andExpect(status().isOk());
        mvc.perform(post("/api/v1/me/moments/personas/persona/publish?owner=owner-b").with(authentication(signedIn))).andExpect(status().isOk());
        mvc.perform(put("/api/v1/me/moments/posts/post/like?owner=owner-b").with(authentication(signedIn)).contentType(MediaType.APPLICATION_JSON).content("{\"liked\":true}")).andExpect(status().isOk());
        mvc.perform(post("/api/v1/me/moments/posts/post/comments?owner=owner-b").with(authentication(signedIn)).contentType(MediaType.APPLICATION_JSON).content("{\"content\":\"评论\",\"clientRequestId\":\"id\"}")).andExpect(status().isOk());
        mvc.perform(delete("/api/v1/me/moments/posts/post/comments/comment?owner=owner-b").with(authentication(signedIn))).andExpect(status().isOk());
        mvc.perform(delete("/api/v1/me/moments/posts/post?owner=owner-b").with(authentication(signedIn))).andExpect(status().isNoContent()).andExpect(header().string("Cache-Control","no-store"));
        mvc.perform(post("/api/v1/me/moments/notifications/post/read?owner=owner-b").with(authentication(signedIn))).andExpect(status().isNoContent());
        verify(service).sync(eq("owner-a"),any());verify(service).save(eq("owner-a"),eq("persona"),any());verify(service).publish("owner-a","persona");
        verify(service).like(eq("owner-a"),eq("post"),any());verify(service).comment(eq("owner-a"),eq("post"),any());verify(service).deleteComment("owner-a","post","comment");verify(service).delete("owner-a","post");verify(service).read("owner-a","post");verifyNoMoreInteractions(service);
    }
    @Test void chatContextUsesAuthenticatedOwnerAndReturnsOnlyTheCompactUncachedProjection()throws Exception{
        var comment=new ChatContextComment("comment","user","真实留言",20,null,null,"我");
        var post=new ChatContextPost("post","persona","ai","伙伴","真实正文",10,20,List.of(comment),1,true,1,
                List.of(new ChatContextLike("user",null,"我")),List.of(new ChatContextMedia("image","image/png","附件描述")));
        when(service.chatContext("owner-a","persona")).thenReturn(new ChatContextPage(List.of(post)));
        mvc.perform(get("/api/v1/me/moments/personas/persona/chat-context?owner=owner-b").with(authentication(signedIn)))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
                .andExpect(header().string("Pragma","no-cache")).andExpect(jsonPath("$.data.items[0].comments[0].content").value("真实留言"))
                .andExpect(jsonPath("$.data.items[0].media[0].alt").value("附件描述"))
                .andExpect(jsonPath("$.data.items[0].media[0].url").doesNotExist())
                .andExpect(jsonPath("$.data.items[0].avatar").doesNotExist())
                .andExpect(jsonPath("$.data.items[0].comments[0].avatar").doesNotExist())
                .andExpect(jsonPath("$.data.items[0].comments[0].requestId").doesNotExist());
        verify(service).chatContext("owner-a","persona");verifyNoMoreInteractions(service);
    }
    @Test void oversizedBodiesNeverReachJsonBindingOrService()throws Exception{
        mvc.perform(post("/api/v1/me/moments/sync").with(authentication(signedIn)).contentType(MediaType.APPLICATION_JSON).content("x".repeat(2*1024*1024+1)))
                .andExpect(status().isPayloadTooLarge()).andExpect(jsonPath("$.error.code").value("MOMENTS_TOO_LARGE"));verifyNoInteractions(service);
    }
    @Test void replyAndMentionAreBoundToTheAuthenticatedOwnerAndCommentRateLimit()throws Exception{
        mvc.perform(post("/api/v1/me/moments/posts/post/comments?owner=owner-b").with(authentication(signedIn))
                .contentType(MediaType.APPLICATION_JSON).content("{\"content\":\"指定回复\",\"clientRequestId\":\"request\",\"replyTo\":\"comment\",\"targetPersonaId\":\"persona-b\"}"))
                .andExpect(status().isOk());
        verify(service).comment("owner-a","post",new CommentRequest("指定回复","request","comment","persona-b"));
        verify(limiter).check(any(),eq("moments-comment"),eq(30),eq(java.time.Duration.ofMinutes(1)));
    }
    @Test void directPostsEditsAndBatchUpdatesUseOnlyAuthenticatedOwnerAndFixedUpdatesRoute()throws Exception{
        String body="{\"content\":\"真实正文\",\"media\":[],\"clientRequestId\":\"00000000-0000-4000-8000-000000000001\",\"owner\":\"owner-b\",\"author\":\"ai\"}";
        mvc.perform(post("/api/v1/me/moments/posts?owner=owner-b").with(authentication(signedIn)).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk());
        mvc.perform(post("/api/v1/me/moments/personas/persona/posts").with(authentication(signedIn)).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk());
        String edit=body.substring(0,body.length()-1)+",\"version\":1}";
        mvc.perform(put("/api/v1/me/moments/posts/post").with(authentication(signedIn)).contentType(MediaType.APPLICATION_JSON).content(edit)).andExpect(status().isOk());
        mvc.perform(put("/api/v1/me/moments/personas/persona/posts/post").with(authentication(signedIn)).contentType(MediaType.APPLICATION_JSON).content(edit)).andExpect(status().isOk());
        when(service.updates("owner-a","id1,id2","1,2")).thenReturn(List.of());
        mvc.perform(get("/api/v1/me/moments/posts/updates?ids=id1,id2&revisions=1,2&owner=owner-b").with(authentication(signedIn)))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store")).andExpect(jsonPath("$.data").isArray());
        verify(service).createUser(eq("owner-a"),any());verify(service).createPersona(eq("owner-a"),eq("persona"),any());
        verify(service).editUser(eq("owner-a"),eq("post"),any());verify(service).editPersona(eq("owner-a"),eq("persona"),eq("post"),any());
        verify(service).updates("owner-a","id1,id2","1,2");verify(service,never()).get(anyString(),anyString());
    }
    @Test void incrementalSyncUsesTheFixedRouteAndAuthenticatedOwnerAndNeverHttpCachesPrivateData()throws Exception{
        when(service.syncFeed("owner-a","persona","after","cursor","id1,id2","1,2",10,false))
                .thenReturn(new FeedSync(List.of(),"more",List.of(),List.of("id2")));
        mvc.perform(get("/api/v1/me/moments/posts/sync?owner=owner-b&personaId=persona&after=after&cursor=cursor&ids=id1,id2&revisions=1,2&limit=10").with(authentication(signedIn)))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store")).andExpect(header().string("Pragma","no-cache"))
                .andExpect(jsonPath("$.data.items").isArray()).andExpect(jsonPath("$.data.updated").isArray())
                .andExpect(jsonPath("$.data.nextCursor").value("more")).andExpect(jsonPath("$.data.deletedIds[0]").value("id2"));
        mvc.perform(get("/api/v1/me/moments/posts/sync").with(authentication(signedIn))).andExpect(status().isOk());
        mvc.perform(get("/api/v1/me/moments/posts/sync?ids=id1&revisions=1&updatesOnly=true").with(authentication(signedIn))).andExpect(status().isOk());
        verify(service).syncFeed("owner-a","persona","after","cursor","id1,id2","1,2",10,false);
        verify(service).syncFeed("owner-a",null,null,null,null,null,20,false);
        verify(service).syncFeed("owner-a",null,null,null,"id1","1",20,true);verify(service,never()).get(anyString(),anyString());
    }
}
