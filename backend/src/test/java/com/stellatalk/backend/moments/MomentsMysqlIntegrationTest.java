package com.stellatalk.backend.moments;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.moments.MomentsModels.*;
import com.stellatalk.backend.proactive.ProactiveGenerator;
import com.stellatalk.backend.vault.VaultCipher;
import com.stellatalk.backend.vault.VaultService;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.env.MockEnvironment;

/** Only the local harness can opt in: it supplies and verifies a disposable, nonstandard-port MySQL datadir. */
@EnabledIfEnvironmentVariable(named="MOMENTS_TEST_JDBC_URL",matches="jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/moments_test_[a-z0-9_]+\\?.*")
class MomentsMysqlIntegrationTest {
    static DriverManagerDataSource dataSource;
    static JdbcTemplate jdbc;
    final ObjectMapper mapper=new ObjectMapper();
    final VaultCipher cipher=new VaultCipher("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",new MockEnvironment());
    final VaultService vault=mock(VaultService.class);
    final ProactiveGenerator generator=mock(ProactiveGenerator.class);
    final MomentsMediaService media=mock(MomentsMediaService.class);
    final MutableClock clock=new MutableClock();
    final AtomicInteger generated=new AtomicInteger();
    MomentsStore store;
    MomentsService first,second;
    static class MutableClock extends Clock {
        volatile long current=Instant.parse("2026-11-13T12:00:00Z").toEpochMilli();
        public ZoneId getZone(){return ZoneOffset.UTC;}public Clock withZone(ZoneId zone){return this;}
        public Instant instant(){return Instant.ofEpochMilli(current);}public long millis(){return current;}
    }
    @BeforeAll static void migrateOnlyTheDisposableDatabase()throws Exception{
        String url=System.getenv("MOMENTS_TEST_JDBC_URL");assertFalse(url.startsWith("jdbc:mysql://127.0.0.1:3306/"));
        dataSource=new DriverManagerDataSource(url,"root","");jdbc=new JdbcTemplate(dataSource);
        String directory=System.getenv("MOMENTS_TEST_DATADIR");assertNotNull(directory);
        assertEquals(Path.of(directory).toRealPath(),Path.of(jdbc.queryForObject("SELECT @@datadir",String.class)).toRealPath());
        assertTrue(jdbc.queryForObject("SELECT DATABASE()",String.class).startsWith("moments_test_"));
        // Deliberately retain the legacy users collation; vault/moments use the MySQL 5.7-compatible collation.
        jdbc.execute("CREATE TABLE users(id VARCHAR(36) NOT NULL PRIMARY KEY) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci");
        Path migrations=Files.createTempDirectory(Path.of(directory).getParent(),"moments-migrations-");
        for(String file:List.of("V4__encrypted_vault.sql","V11__private_ai_moments.sql","V12__moments_authors_and_interactions.sql"))
            try(var source=new ClassPathResource("db/migration/"+file).getInputStream()){Files.copy(source,migrations.resolve(file));}
        Flyway flyway=Flyway.configure().dataSource(dataSource).locations("filesystem:"+migrations).baselineOnMigrate(true).baselineVersion("0").load();
        assertEquals(3,flyway.migrate().migrationsExecuted);assertEquals(0,flyway.migrate().migrationsExecuted);assertTrue(flyway.validateWithResult().validationSuccessful);
    }
    @BeforeEach void setup(){
        for(String table:List.of("moments_interactions","moments_write_requests","moments_posts","moments_policies","moments_account_settings","user_vault_entries","users"))jdbc.update("DELETE FROM "+table);
        for(String owner:List.of("owner-a","owner-b")){
            jdbc.update("INSERT INTO users(id) VALUES(?)",owner);
            for(String kind:List.of("persona","connection"))jdbc.update("INSERT INTO user_vault_entries(owner_id,kind,entry_id,version,deleted,ciphertext,updated_at) VALUES(?,?,?,1,FALSE,'fixture',NOW(3))",owner,kind,kind+"-a");
        }
        when(vault.readPrivateRecord(anyString(),eq("persona"),eq("persona-a"))).thenReturn(mapper.createObjectNode().put("name","隔离测试伙伴").put("avatar","").put("connectionId","connection-a"));
        when(vault.readPrivateRecord(anyString(),eq("connection"),eq("connection-a"))).thenReturn(mapper.createObjectNode().put("enabled",true));
        when(generator.generateMoment(any(),any(),anyList(),any(),anyString(),anyList())).thenAnswer(c->"这是第"+generated.incrementAndGet()+"条来自真实持久化流程的测试动态。");
        when(generator.generateMomentReply(any(),any(),anyList(),any(),anyString(),anyString(),anyList(),anyString())).thenReturn("认真看到了这条评论。");
        when(media.resolve(anyString(),any(),any(),anyString())).thenReturn(new MomentsMediaService.Result(List.of(),"text_only",""));
        when(media.validateSubmitted(nullable(List.class))).thenAnswer(c->c.getArgument(0)==null?List.of():List.copyOf(c.<List<Media>>getArgument(0)));
        when(generator.generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList())).thenReturn(new ProactiveGenerator.MomentReaction(true,"认真看到了你的分享。"));
        store=new MomentsStore(jdbc,new DataSourceTransactionManager(dataSource));
        first=new MomentsService(store,vault,cipher,mapper,generator,media,clock);
        second=new MomentsService(new MomentsStore(new JdbcTemplate(dataSource),new DataSourceTransactionManager(dataSource)),vault,cipher,mapper,generator,media,clock);
    }
    ConfigRequest request(long version,int limit){return new ConfigRequest(version,true,limit,"UTC","23:00","08:00","mixed","","",Map.of());}
    void runInteractions(MomentsService service){
        Long due=jdbc.queryForObject("SELECT COALESCE(MAX(GREATEST(next_attempt_at,lease_until)),0) FROM moments_interactions WHERE state IN ('pending','running')",Long.class);
        clock.current=Math.max(clock.current,due);
        for(var job:service.dueInteractions())service.runInteraction(job.owner(),job.id());
    }
    @Test void postCommentLikesReadsAndStatsSurviveNewServiceInstanceAndRemainAccountPrivate(){
        PostView post=first.publish("owner-a","persona-a").post();assertNotNull(post);
        String encrypted=jdbc.queryForObject("SELECT ciphertext FROM moments_posts WHERE owner_id=? AND id=?",String.class,"owner-a",post.id());assertFalse(encrypted.contains(post.content()));
        var commented=first.comment("owner-a",post.id(),new CommentRequest("需要持久保存的真实留言",UUID.randomUUID().toString()));assertEquals(1,commented.commentCount());
        runInteractions(second);
        first.like("owner-a",post.id(),new LikeRequest(true));first.read("owner-a",post.id());
        var loaded=second.get("owner-a",post.id());assertEquals(post.content(),loaded.content());assertEquals(2,loaded.commentCount());assertTrue(loaded.liked());assertNotNull(loaded.readAt());
        assertEquals(1,second.notifications("owner-a").size());assertNotNull(second.notifications("owner-a").getFirst().readAt());
        assertTrue(second.notifications("owner-b").isEmpty());assertEquals(new Stats(1,0,2),second.stats("owner-a",null));assertEquals(new Stats(0,0,0),second.stats("owner-b",null));
        first.delete("owner-a",post.id());clock.current+=61000;assertNull(second.publish("owner-a","persona-a").post());
        assertEquals("daily_limit",second.configs("owner-a").getFirst().lastOutcome());assertEquals(1,store.countBetween("owner-a","persona-a",clock.current-86400000,clock.current+86400000));
        assertEquals("",jdbc.queryForObject("SELECT ciphertext FROM moments_posts WHERE owner_id='owner-a'",String.class));
    }
    @Test void compactChatContextUsesEncryptedCommentActivityAndFreshOwnerScopedSqlReads(){
        first.save("owner-a","persona-a",new ConfigRequest(0L,false,1,"UTC","23:00","08:00","mixed","","",Map.of()));
        List<String> ids=new java.util.ArrayList<>();
        for(int i=0;i<6;i++){
            ids.add(first.createPersona("owner-a","persona-a",new PostRequest("自己的动态"+i,List.of(),UUID.randomUUID().toString())).id());
            clock.current+=61000;
        }
        first.createPersona("owner-b","persona-a",new PostRequest("其他账号的秘密",List.of(),UUID.randomUUID().toString()));
        jdbc.update("INSERT INTO user_vault_entries(owner_id,kind,entry_id,version,deleted,ciphertext,updated_at) VALUES('owner-a','persona','persona-b',1,FALSE,'fixture',NOW(3))");
        when(vault.readPrivateRecord("owner-a","persona","persona-b")).thenReturn(mapper.createObjectNode().put("name","别的伙伴").put("connectionId","connection-a"));
        first.createPersona("owner-a","persona-b",new PostRequest("其他伙伴的秘密",List.of(),UUID.randomUUID().toString()));
        clock.current+=61000;
        first.comment("owner-a",ids.getFirst(),new CommentRequest("旧动态上的新评论",UUID.randomUUID().toString()));
        var context=second.chatContext("owner-a","persona-a");
        assertEquals(List.of(ids.get(0),ids.get(5),ids.get(4),ids.get(3),ids.get(2)),context.items().stream().map(ChatContextPost::id).toList());
        assertEquals(clock.current,context.items().getFirst().updatedAt());
        assertEquals("旧动态上的新评论",context.items().getFirst().comments().getFirst().content());
        first.deleteComment("owner-a",ids.getFirst(),context.items().getFirst().comments().getFirst().id());
        assertEquals(ids.get(5),second.chatContext("owner-a","persona-a").items().getFirst().id());
        first.delete("owner-a",ids.get(5));
        assertTrue(second.chatContext("owner-a","persona-a").items().stream().noneMatch(p->p.id().equals(ids.get(5))));
        jdbc.update("UPDATE user_vault_entries SET deleted=TRUE WHERE owner_id='owner-a' AND kind='persona' AND entry_id='persona-a'");
        assertThrows(com.stellatalk.backend.common.ApiException.class,()->second.chatContext("owner-a","persona-a"));
        assertEquals(1,second.chatContext("owner-b","persona-a").items().size());
    }
    @Test void twoInstancesCommitLeaseBeforeProviderIoAndUniqueSlotRejectsDuplicateInsert()throws Exception{
        first.configs("owner-a");CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1);
        doAnswer(c->{entered.countDown();assertTrue(release.await(10,TimeUnit.SECONDS));return "并发时也只保留一次发布。";}).when(generator).generateMoment(any(),any(),anyList(),any(),anyString(),anyList());
        try(var pool=Executors.newFixedThreadPool(2)){
            var running=pool.submit(()->first.publish("owner-a","persona-a"));assertTrue(entered.await(10,TimeUnit.SECONDS));
            assertNull(second.publish("owner-a","persona-a").post());assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM moments_posts",Integer.class));
            release.countDown();assertNotNull(running.get(10,TimeUnit.SECONDS).post());
        }finally{release.countDown();}
        verify(generator,times(1)).generateMoment(any(),any(),anyList(),any(),anyString(),anyList());assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM moments_posts",Integer.class));
        var row=store.recent("owner-a","persona-a").getFirst();
        assertThrows(DataIntegrityViolationException.class,()->store.locked("owner-a",()->{store.insert(new MomentsStore.PostRow(row.owner(),UUID.randomUUID().toString(),row.personaId(),1,row.ciphertext(),row.localDate(),row.slotIndex(),row.createdAt(),null,false,0,0,false));return null;}));
    }
    @Test void lazyDefaultsDueQueriesPersonaRetirementAndAccountCleanupExecuteAgainstRealMysql(){
        first.maintainDefaults();assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM moments_policies",Integer.class));assertTrue(store.missing().isEmpty());
        first.sync("owner-a",new SyncRequest("UTC",List.of(new PersonaContext("persona-a",List.of(new com.stellatalk.backend.proactive.ProactiveModels.ContextMessage("user","删除伙伴时也应清理的历史上下文",clock.current-1000))))));
        jdbc.update("UPDATE moments_policies SET next_publish_at=?",clock.current-1000);assertEquals(2,store.due(clock.current).size());
        PostView post=first.publish("owner-a","persona-a").post();assertNotNull(post);
        jdbc.update("UPDATE user_vault_entries SET deleted=TRUE,version=2 WHERE owner_id='owner-a' AND kind='persona'");
        assertTrue(first.notifications("owner-a").isEmpty());first.maintainDefaults();assertFalse(store.find("owner-a","persona-a").orElseThrow().enabled);
        assertEquals("removed",store.find("owner-a","persona-a").orElseThrow().lastOutcome);
        var retired=store.find("owner-a","persona-a").orElseThrow();String retiredPayload=cipher.decrypt("owner-a","moments-policy","persona-a",retired.version,retired.ciphertext);assertFalse(retiredPayload.contains("历史上下文"));
        jdbc.update("DELETE FROM users WHERE id='owner-b'");first.maintainDefaults();assertTrue(store.list("owner-b").isEmpty());
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM moments_account_settings WHERE owner_id='owner-b'",Integer.class));
        store.purgeTombstones(clock.current+1);assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM moments_posts",Integer.class));
    }
    @Test void savedTimezoneFlagAndCursorPaginationRoundTripThroughSql(){
        first.save("owner-a","persona-a",request(0,3));
        assertTrue(store.find("owner-a","persona-a").orElseThrow().customTimezone);
        first.sync("owner-a",new SyncRequest("Asia/Shanghai",List.of()));assertEquals("UTC",second.configs("owner-a").getFirst().timezone());
        for(int i=0;i<3;i++){assertNotNull(first.publish("owner-a","persona-a").post());clock.current+=61000;}
        Page page=second.feed("owner-a","persona-a",null,1);assertEquals(1,page.items().size());assertNotNull(page.nextCursor());
        Page rest=second.feed("owner-a","persona-a",page.nextCursor(),2);assertEquals(2,rest.items().size());assertNull(rest.nextCursor());assertEquals(3,second.stats("owner-a","persona-a").postCount());
    }
    private String position(PostView post){return java.util.Base64.getUrlEncoder().withoutPadding()
            .encodeToString((post.createdAt()+":"+post.id()).getBytes(java.nio.charset.StandardCharsets.US_ASCII));}
    @Test void incrementalSyncFiltersSqlByBothBoundsAndReturnsOnlyChangedOrRemovedOwnedPosts(){
        for(int index=0;index<4;index++){
            first.createUser("owner-a",new PostRequest("本地持久缓存"+index,List.of(),UUID.randomUUID().toString()));clock.current+=61000;
        }
        var persona=first.createPersona("owner-a","persona-a",new PostRequest("伙伴的私密动态",List.of(),UUID.randomUUID().toString()));
        var foreign=first.createUser("owner-b",new PostRequest("其他账号不能泄漏",List.of(),UUID.randomUUID().toString()));
        // Force ties to exercise the SQL id boundary as well as the timestamp boundary.
        jdbc.update("UPDATE moments_posts SET created_at=?",clock.current);
        List<PostView> ordered=second.feed("owner-a",null,null,20).items();String after=position(ordered.get(3));
        var page=second.syncFeed("owner-a",null,after,null,null,null,2);
        assertEquals(ordered.subList(0,2).stream().map(PostView::id).toList(),page.items().stream().map(PostView::id).toList());
        assertNotNull(page.nextCursor());
        var rest=second.syncFeed("owner-a",null,after,page.nextCursor(),null,null,2);
        assertEquals(List.of(ordered.get(2).id()),rest.items().stream().map(PostView::id).toList());assertNull(rest.nextCursor());
        var changed=ordered.getFirst();first.comment("owner-a",changed.id(),new CommentRequest("后台有了新回复",UUID.randomUUID().toString()));
        var synced=second.syncFeed("owner-a",null,position(ordered.getFirst()),null,
                changed.id()+","+ordered.get(4).id()+","+foreign.id(),"1,1,1",20);
        assertTrue(synced.items().isEmpty());assertEquals(List.of(changed.id()),synced.updated().stream().map(PostView::id).toList());
        assertEquals("后台有了新回复",synced.updated().getFirst().comments().getFirst().content());assertEquals(List.of(foreign.id()),synced.deletedIds());
        var filtered=second.syncFeed("owner-a","persona-a",null,null,null,null,20);
        assertEquals(List.of(persona.id()),filtered.items().stream().map(PostView::id).toList());
        first.delete("owner-a",ordered.get(4).id());store.purgeTombstones(clock.current+1);
        assertEquals(List.of(ordered.get(4).id()),second.syncFeed("owner-a",null,null,null,ordered.get(4).id(),"1",20,true).deletedIds());
        jdbc.update("UPDATE user_vault_entries SET deleted=TRUE WHERE owner_id='owner-a' AND kind='persona'");
        assertEquals(List.of(persona.id()),second.syncFeed("owner-a","persona-a",null,null,persona.id(),"1",20,true).deletedIds());
    }
    @Test void sourceRevisionChangeDuringProviderIoCannotPublishStaleContent(){
        doAnswer(c->{jdbc.update("UPDATE user_vault_entries SET version=version+1 WHERE owner_id='owner-a' AND kind='connection'");return "来源已发生变化的旧内容。";}).when(generator).generateMoment(any(),any(),anyList(),any(),anyString(),anyList());
        assertNull(first.publish("owner-a","persona-a").post());assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM moments_posts",Integer.class));
        assertTrue(first.notifications("owner-a").isEmpty());assertEquals("failed",store.find("owner-a","persona-a").orElseThrow().lastOutcome);
    }
    @Test void userPostsAndTheirDurableReactionsSurviveFreshInstancesAndCannotCrossAccounts(){
        PostRequest input=new PostRequest("用户发布的私密真实动态",List.of(),UUID.randomUUID().toString());
        PostView post=first.createUser("owner-a",input);assertEquals("user",post.author());assertEquals("",post.personaId());
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM moments_interactions WHERE owner_id='owner-a'",Integer.class));
        assertEquals(1,second.get("owner-a",post.id()).revision());assertTrue(second.notifications("owner-a").isEmpty());
        assertEquals(post.id(),second.createUser("owner-a",input).id());
        assertThrows(com.stellatalk.backend.common.ApiException.class,()->second.createUser("owner-a",new PostRequest("复用ID伪造其他内容",List.of(),input.clientRequestId())));
        assertTrue(second.feed("owner-b",null,null,20).items().isEmpty());
        String encrypted=jdbc.queryForObject("SELECT ciphertext FROM moments_posts WHERE owner_id='owner-a'",String.class);assertFalse(encrypted.contains(input.content()));
        verify(generator,never()).generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList());
        runInteractions(second);var loaded=first.get("owner-a",post.id());assertEquals(1,loaded.commentCount());assertEquals(1,loaded.likeCount());
        assertEquals("persona-a",loaded.likes().getFirst().personaId());assertEquals("ai",loaded.comments().getFirst().author());assertTrue(loaded.revision()>post.revision());
        assertTrue(second.updates("owner-a",post.id(),String.valueOf(loaded.revision())).isEmpty());
        assertEquals(1,second.updates("owner-a",post.id(),"1").size());
        first.delete("owner-a",post.id());store.purgeTombstones(clock.current+1);
        assertThrows(com.stellatalk.backend.common.ApiException.class,()->second.createUser("owner-a",input));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM moments_posts WHERE deleted=FALSE",Integer.class));
    }
    @Test void crossPartnerReactionsAndExplicitReplyRoutesPersistWithAnOwnedDailyBudget(){
        jdbc.update("INSERT INTO user_vault_entries(owner_id,kind,entry_id,version,deleted,ciphertext,updated_at) VALUES('owner-a','persona','persona-b',1,FALSE,'fixture',NOW(3))");
        var partner=mapper.createObjectNode().put("name","另一位伙伴").put("connectionId","connection-a");
        when(vault.readPrivateRecord("owner-a","persona","persona-b")).thenReturn(partner);
        var post=first.createPersona("owner-a","persona-a",new PostRequest("伙伴的分享",List.of(),UUID.randomUUID().toString()));
        assertEquals(1,store.reactionCount("owner-a","persona-b",clock.current-86400000));
        runInteractions(second);var otherComment=first.get("owner-a",post.id()).comments().getFirst();
        assertEquals("persona-b",otherComment.personaId());
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM moments_interactions",Integer.class));
        for(int index=0;index<11;index++){
            var budget=new MomentsInteraction("owner-a",UUID.randomUUID().toString(),post.id(),"persona-b",UUID.randomUUID().toString(),"reaction",1,clock.current,clock.current);
            budget.state="skipped";store.enqueue(budget);
        }
        clock.current+=6000;first.createPersona("owner-a","persona-a",new PostRequest("已经到参与上限",List.of(),UUID.randomUUID().toString()));
        assertEquals(12,store.reactionCount("owner-a","persona-b",clock.current-86400000));
        var request=new CommentRequest("请你回应这条评论",UUID.randomUUID().toString(),otherComment.id(),"persona-b");
        var saved=first.comment("owner-a",post.id(),request);
        assertEquals("persona-b",second.get("owner-a",post.id()).comments().getLast().targetPersonaId());
        assertEquals(otherComment.id(),saved.comments().getLast().replyTo());
        assertEquals(saved.commentCount(),second.comment("owner-a",post.id(),request).commentCount());
        runInteractions(second);var reply=first.get("owner-a",post.id()).comments().getLast();
        assertEquals("persona-b",reply.personaId());assertEquals(saved.comments().getLast().id(),reply.replyTo());
        assertEquals(13,jdbc.queryForObject("SELECT COUNT(*) FROM moments_interactions",Integer.class));
        assertThrows(com.stellatalk.backend.common.ApiException.class,()->second.comment("owner-a",post.id(),new CommentRequest(request.content(),request.clientRequestId(),otherComment.id(),"persona-a")));
        assertThrows(com.stellatalk.backend.common.ApiException.class,()->first.comment("owner-b",post.id(),request));
    }
    @Test void backgroundFailuresKeepDurableRetryCountAndSilentlyStopAfterFourAttempts(){
        PostView post=first.createUser("owner-a",new PostRequest("不要出现失败占位",List.of(),UUID.randomUUID().toString()));
        when(generator.generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList())).thenThrow(new IllegalStateException("upstream-private-detail"));
        for(int attempt=1;attempt<=4;attempt++){
            runInteractions(attempt%2==0?first:second);
            assertEquals(attempt,jdbc.queryForObject("SELECT attempts FROM moments_interactions",Integer.class));
            assertEquals(0,second.get("owner-a",post.id()).commentCount());assertTrue(second.get("owner-a",post.id()).replyError().isEmpty());
            if(attempt<4)assertTrue(jdbc.queryForObject("SELECT next_attempt_at FROM moments_interactions",Long.class)>clock.current);
        }
        assertEquals("skipped",jdbc.queryForObject("SELECT state FROM moments_interactions",String.class));
        clock.current+=86400000;runInteractions(second);verify(generator,times(4)).generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList());
    }
    @Test void twoRealDatabaseInstancesCannotClaimTheSameInteractionDuringProviderIo()throws Exception{
        PostView post=first.createUser("owner-a",new PostRequest("互动并发锁测试",List.of(),UUID.randomUUID().toString()));
        String job=jdbc.queryForObject("SELECT id FROM moments_interactions",String.class);clock.current+=120000;
        CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1);
        doAnswer(c->{entered.countDown();assertTrue(release.await(10,TimeUnit.SECONDS));return new ProactiveGenerator.MomentReaction(true,"只评论一次。");})
                .when(generator).generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList());
        try(var pool=Executors.newFixedThreadPool(2)){
            var running=pool.submit(()->first.runInteraction("owner-a",job));assertTrue(entered.await(10,TimeUnit.SECONDS));
            second.runInteraction("owner-a",job);assertEquals("running",jdbc.queryForObject("SELECT state FROM moments_interactions",String.class));
            assertEquals(0,second.get("owner-a",post.id()).commentCount());release.countDown();running.get(10,TimeUnit.SECONDS);
        }finally{release.countDown();}
        assertEquals(1,second.get("owner-a",post.id()).commentCount());assertEquals(1,second.get("owner-a",post.id()).likeCount());
        assertEquals("done",jdbc.queryForObject("SELECT state FROM moments_interactions",String.class));
        verify(generator,times(1)).generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList());
    }
    @Test void expiredLeaseCanRecoverButLateOldWorkerCannotAppendAgain()throws Exception{
        PostView post=first.createUser("owner-a",new PostRequest("崩溃恢复测试",List.of(),UUID.randomUUID().toString()));
        String job=jdbc.queryForObject("SELECT id FROM moments_interactions",String.class);clock.current+=120000;
        CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1);AtomicInteger calls=new AtomicInteger();
        doAnswer(c->{if(calls.incrementAndGet()==1){entered.countDown();assertTrue(release.await(10,TimeUnit.SECONDS));return new ProactiveGenerator.MomentReaction(true,"旧租约回复。");}
            return new ProactiveGenerator.MomentReaction(true,"新租约回复。");}).when(generator).generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList());
        try(var pool=Executors.newFixedThreadPool(2)){
            var running=pool.submit(()->first.runInteraction("owner-a",job));assertTrue(entered.await(10,TimeUnit.SECONDS));
            clock.current+=6*60000;second.runInteraction("owner-a",job);
            assertEquals(2,jdbc.queryForObject("SELECT attempts FROM moments_interactions",Integer.class));
            release.countDown();running.get(10,TimeUnit.SECONDS);
        }finally{release.countDown();}
        var loaded=second.get("owner-a",post.id());assertEquals(1,loaded.commentCount());assertEquals("新租约回复。",loaded.comments().getFirst().content());assertEquals(1,loaded.likeCount());
    }
    @Test void explicitAiPostsBypassAutomaticQuotaAndEditingCancelsOldJobsWithDurableVersionChecks(){
        clock.current=Instant.parse("2026-11-13T23:30:00Z").toEpochMilli();
        first.save("owner-a","persona-a",new ConfigRequest(0L,false,1,"UTC","23:00","08:00","mixed","","",Map.of()));
        PostRequest input=new PostRequest("聊天中明确要求发布",List.of(),UUID.randomUUID().toString());
        var ai=first.createPersona("owner-a","persona-a",input);assertEquals(1,second.notifications("owner-a").size());
        assertEquals(0,second.configs("owner-a").getFirst().publishedToday());assertEquals(ai.id(),second.createPersona("owner-a","persona-a",input).id());
        var edit=new EditPostRequest("聊天明确要求编辑后的正文",List.of(),1L,UUID.randomUUID().toString());
        var changed=second.editPersona("owner-a","persona-a",ai.id(),edit);assertEquals(2,changed.version());assertTrue(changed.revision()>ai.revision());
        assertEquals(changed.content(),first.editPersona("owner-a","persona-a",ai.id(),edit).content());assertEquals(1,second.notifications("owner-a").size());
        assertThrows(com.stellatalk.backend.common.ApiException.class,()->first.editUser("owner-a",ai.id(),new EditPostRequest("错误作者",List.of(),2L,UUID.randomUUID().toString())));
        assertThrows(com.stellatalk.backend.common.ApiException.class,()->first.editPersona("owner-a","persona-a",ai.id(),new EditPostRequest("过期版本",List.of(),1L,UUID.randomUUID().toString())));
        clock.current+=6000;var user=first.createUser("owner-a",new PostRequest("原用户正文",List.of(),UUID.randomUUID().toString()));
        second.editUser("owner-a",user.id(),new EditPostRequest("最新用户正文",List.of(),1L,UUID.randomUUID().toString()));
        assertEquals("skipped",jdbc.queryForObject("SELECT state FROM moments_interactions WHERE post_id=?",String.class,user.id()));
        runInteractions(first);assertEquals(0,second.get("owner-a",user.id()).commentCount());
    }
}
