package com.stellatalk.backend.moments;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.moments.MomentsModels.*;
import com.stellatalk.backend.proactive.ProactiveGenerator;
import com.stellatalk.backend.proactive.ProactiveModels.ContextMessage;
import com.stellatalk.backend.vault.VaultCipher;
import com.stellatalk.backend.vault.VaultService;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

class MomentsServiceTest {
    final MomentsStore store=mock(MomentsStore.class);
    final VaultService vault=mock(VaultService.class);
    final ProactiveGenerator generator=mock(ProactiveGenerator.class);
    final MomentsMediaService media=mock(MomentsMediaService.class);
    final ObjectMapper mapper=new ObjectMapper();
    final VaultCipher cipher=new VaultCipher("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",new MockEnvironment());
    final Map<String,MomentsState> policies=new HashMap<>();
    final Map<String,MomentsStore.PostRow> posts=new HashMap<>();
    final Map<String,MomentsInteraction> jobs=new HashMap<>();
    final Map<String,MomentsStore.WriteRequest> writes=new HashMap<>();
    final Map<String,List<String>> personas=new HashMap<>();
    final Map<String,String> zones=new HashMap<>();
    final MutableClock clock=new MutableClock();
    final AtomicInteger generated=new AtomicInteger();
    final ObjectNode persona=mapper.createObjectNode().put("name","测试伙伴").put("avatar","星").put("connectionId","connection-a");
    MomentsService service;
    int locks;
    long personaVersion=1,connectionVersion=1;
    static class MutableClock extends Clock {
        long current=Instant.parse("2026-11-13T12:00:00Z").toEpochMilli();
        public ZoneId getZone(){return ZoneOffset.UTC;}
        public Clock withZone(ZoneId zone){return this;}
        public Instant instant(){return Instant.ofEpochMilli(current);}
        public long millis(){return current;}
    }
    @BeforeEach void setup(){
        service=new MomentsService(store,vault,cipher,mapper,generator,media,clock);
        personas.put("owner-a",new ArrayList<>(List.of("persona-a")));
        personas.put("owner-b",new ArrayList<>(List.of("persona-a")));
        when(store.locked(anyString(),any())).thenAnswer(c->{locks++;try{return c.<Supplier<?>>getArgument(1).get();}finally{locks--;}});
        when(store.livePersonas(anyString())).thenAnswer(c->List.copyOf(personas.getOrDefault(c.getArgument(0),List.of())));
        when(store.vaultVersion(anyString(),anyString(),anyString())).thenAnswer(c->{
            String owner=c.getArgument(0),kind=c.getArgument(1),id=c.getArgument(2);
            return kind.equals("persona")?(personas.getOrDefault(owner,List.of()).contains(id)?personaVersion:0L):connectionVersion;
        });
        when(store.timezone(anyString())).thenAnswer(c->zones.getOrDefault(c.getArgument(0),"UTC"));
        doAnswer(c->{zones.put(c.getArgument(0),c.getArgument(1));return null;}).when(store).timezone(anyString(),anyString(),anyLong());
        when(store.find(anyString(),anyString())).thenAnswer(c->Optional.ofNullable(policies.get(c.getArgument(0)+":"+c.getArgument(1))));
        when(store.list(anyString())).thenAnswer(c->policies.values().stream().filter(s->s.owner.equals(c.getArgument(0))).toList());
        doAnswer(c->{MomentsState s=c.getArgument(0);policies.put(s.owner+":"+s.personaId,s);return null;}).when(store).save(any());
        when(store.post(anyString(),anyString())).thenAnswer(c->{
            MomentsStore.PostRow row=posts.get(c.getArgument(0)+":"+c.getArgument(1));
            return row==null||!visible(row)?Optional.empty():Optional.of(row);
        });
        when(store.feed(anyString(),nullable(String.class),nullable(Long.class),nullable(String.class),anyInt())).thenAnswer(c->{
            String owner=c.getArgument(0),personaId=c.getArgument(1),beforeId=c.getArgument(3);Long before=c.getArgument(2);int limit=c.getArgument(4);
            return feed(owner,personaId).stream().filter(p->before==null||p.createdAt()<before||(p.createdAt()==before&&p.id().compareTo(beforeId)<0)).limit(limit).toList();
        });
        when(store.feed(anyString(),nullable(String.class),nullable(Long.class),nullable(String.class),nullable(Long.class),nullable(String.class),anyInt())).thenAnswer(c->{
            String owner=c.getArgument(0),personaId=c.getArgument(1),beforeId=c.getArgument(3),afterId=c.getArgument(5);
            Long before=c.getArgument(2),after=c.getArgument(4);int limit=c.getArgument(6);
            return feed(owner,personaId).stream().filter(p->before==null||p.createdAt()<before||(p.createdAt()==before&&p.id().compareTo(beforeId)<0))
                    .filter(p->after==null||p.createdAt()>after||(p.createdAt()==after&&p.id().compareTo(afterId)>0)).limit(limit).toList();
        });
        when(store.recent(anyString(),anyString())).thenAnswer(c->feed(c.getArgument(0),c.getArgument(1)).stream().limit(20).toList());
        when(store.chatContextRows(anyString(),anyString())).thenAnswer(c->feed(c.getArgument(0),c.getArgument(1)).stream()
                .filter(r->r.author().equals("ai")).limit(3000).toList());
        when(store.notifications(anyString())).thenAnswer(c->feed(c.getArgument(0),null).stream().filter(p->p.author().equals("ai")).limit(100).toList());
        when(store.posts(anyString(),anyList())).thenAnswer(c->feed(c.getArgument(0),null).stream().filter(r->c.<List<String>>getArgument(1).contains(r.id())).toList());
        when(store.interaction(anyString(),anyString())).thenAnswer(c->Optional.ofNullable(jobs.get(c.getArgument(0)+":"+c.getArgument(1))));
        when(store.hasPendingInteraction(anyString(),anyString(),anyString())).thenAnswer(c->jobs.values().stream().anyMatch(j->j.owner.equals(c.getArgument(0))&&j.postId.equals(c.getArgument(1))&&j.personaId.equals(c.getArgument(2))&&Set.of("pending","running").contains(j.state)));
        when(store.hasRunningInteraction(anyString(),anyString(),anyString(),anyString(),anyLong())).thenAnswer(c->jobs.values().stream().anyMatch(j->j.owner.equals(c.getArgument(0))&&j.postId.equals(c.getArgument(1))&&j.personaId.equals(c.getArgument(2))&&!j.id.equals(c.getArgument(3))&&j.state.equals("running")&&j.leaseUntil>c.<Long>getArgument(4)));
        doAnswer(c->{MomentsInteraction job=c.getArgument(0);jobs.putIfAbsent(job.owner+":"+job.id,job);return null;}).when(store).enqueue(any());
        doAnswer(c->{MomentsInteraction job=c.getArgument(0);jobs.put(job.owner+":"+job.id,job);return null;}).when(store).saveInteraction(any());
        when(store.dueInteractions(anyLong())).thenAnswer(c->jobs.values().stream().filter(j->List.of("pending","running").contains(j.state)&&j.nextAttemptAt<=c.<Long>getArgument(0)&&j.leaseUntil<=c.<Long>getArgument(0)).map(j->new MomentsStore.InteractionDue(j.owner,j.id)).toList());
        when(store.writeRequest(anyString(),anyString())).thenAnswer(c->Optional.ofNullable(writes.get(c.getArgument(0)+":"+c.getArgument(1))));
        doAnswer(c->{MomentsStore.WriteRequest row=c.getArgument(0);writes.put(row.owner()+":"+row.id(),row);return null;}).when(store).writeRequest(any(),anyLong());
        doAnswer(c->{String owner=c.getArgument(0),id=c.getArgument(1);jobs.values().stream().filter(j->j.owner.equals(owner)&&j.postId.equals(id)).forEach(j->{j.state="skipped";j.leaseId=null;j.leaseUntil=0;});return null;}).when(store).cancelInteractions(anyString(),anyString());
        when(store.countBetween(anyString(),anyString(),anyLong(),anyLong())).thenAnswer(c->{
            String owner=c.getArgument(0),p=c.getArgument(1);long from=c.getArgument(2),to=c.getArgument(3);
            return (int)posts.values().stream().filter(r->r.owner().equals(owner)&&r.personaId().equals(p)&&r.origin().equals("automatic")&&r.createdAt()>=from&&r.createdAt()<to).count();
        });
        when(store.nextSlotIndex(anyString(),anyString(),anyString())).thenAnswer(c->posts.values().stream()
                .filter(r->r.owner().equals(c.getArgument(0))&&r.personaId().equals(c.getArgument(1))&&r.localDate().equals(c.getArgument(2)))
                .mapToInt(MomentsStore.PostRow::slotIndex).max().orElse(-1)+1);
        when(store.room(anyString(),anyInt(),anyBoolean())).thenReturn(true);
        doAnswer(c->{MomentsStore.PostRow r=c.getArgument(0);assertTrue(posts.values().stream().noneMatch(p->p.owner().equals(r.owner())
                &&p.personaId().equals(r.personaId())&&p.localDate().equals(r.localDate())&&p.slotIndex()==r.slotIndex()));
            posts.put(r.owner()+":"+r.id(),r);return null;}).when(store).insert(any());
        doAnswer(c->{MomentsStore.PostRow r=c.getArgument(0);replace(r,new MomentsStore.PostRow(r.owner(),r.id(),r.personaId(),c.getArgument(1),
                c.getArgument(2),r.localDate(),r.slotIndex(),r.createdAt(),r.readAt(),r.liked(),c.getArgument(3),r.mediaCount(),r.deleted(),r.author(),r.origin(),r.bodyVersion(),r.updatedAt()));return null;
        }).when(store).payload(any(),anyLong(),anyString(),anyInt());
        doAnswer(c->{MomentsStore.PostRow r=c.getArgument(0);replace(r,new MomentsStore.PostRow(r.owner(),r.id(),r.personaId(),c.getArgument(1),c.getArgument(2),r.localDate(),r.slotIndex(),r.createdAt(),r.readAt(),r.liked(),r.commentCount(),c.getArgument(3),r.deleted(),r.author(),r.origin(),r.bodyVersion()+1,c.getArgument(4)));store.cancelInteractions(r.owner(),r.id());return null;}).when(store).content(any(),anyLong(),anyString(),anyInt(),anyLong());
        doAnswer(c->{MomentsStore.PostRow r=posts.get(c.getArgument(0)+":"+c.getArgument(1));replace(r,changed(r,r.readAt(),c.getArgument(2),r.deleted()));return null;})
                .when(store).like(anyString(),anyString(),anyBoolean());
        doAnswer(c->{MomentsStore.PostRow r=posts.get(c.getArgument(0)+":"+c.getArgument(1));replace(r,changed(r,r.readAt()==null?c.getArgument(2):r.readAt(),r.liked(),r.deleted()));return null;})
                .when(store).read(anyString(),anyString(),anyLong());
        doAnswer(c->{MomentsStore.PostRow r=posts.get(c.getArgument(0)+":"+c.getArgument(1));replace(r,changed(r,r.readAt(),r.liked(),true));return null;})
                .when(store).delete(anyString(),anyString());
        doAnswer(c->{String owner=c.getArgument(0),p=c.getArgument(1);var s=policies.get(owner+":"+p);if(s!=null){s.enabled=false;s.leaseId=null;s.leaseUntil=0;s.lastOutcome="removed";}
            new ArrayList<>(posts.values()).stream().filter(r->r.owner().equals(owner)&&r.personaId().equals(p)).forEach(r->replace(r,changed(r,r.readAt(),r.liked(),true)));return null;
        }).when(store).retire(anyString(),anyString());
        when(store.stats(anyString(),nullable(String.class))).thenAnswer(c->{var rows=feed(c.getArgument(0),c.getArgument(1));return new Stats(rows.size(),
                rows.stream().mapToLong(MomentsStore.PostRow::mediaCount).sum(),rows.stream().mapToLong(MomentsStore.PostRow::commentCount).sum());});
        when(vault.readPrivateRecord(anyString(),eq("persona"),anyString())).thenReturn(persona);
        when(vault.readPrivateRecord(anyString(),eq("connection"),anyString())).thenReturn(mapper.createObjectNode().put("enabled",true));
        when(generator.generateMoment(any(),any(),anyList(),any(),anyString(),anyList())).thenAnswer(c->{assertEquals(0,locks);return "想把今天的小念头认真收好，第"+generated.incrementAndGet()+"次。";});
        when(generator.generateMomentReply(any(),any(),anyList(),any(),anyString(),anyString(),anyList(),anyString())).thenAnswer(c->{assertEquals(0,locks);return "嗯，我也想和你慢慢聊这件事。";});
        when(media.resolve(anyString(),any(),any(),anyString())).thenAnswer(c->{assertEquals(0,locks);return new MomentsMediaService.Result(List.of(),"text_only","");});
        when(media.validateSubmitted(nullable(List.class))).thenAnswer(c->c.getArgument(0)==null?List.of():List.copyOf(c.<List<Media>>getArgument(0)));
        when(generator.generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList())).thenAnswer(c->{assertEquals(0,locks);return new ProactiveGenerator.MomentReaction(true,"认真看到了你的分享。");});
    }
    private boolean visible(MomentsStore.PostRow row){return !row.deleted()&&(row.author().equals("user")||personas.getOrDefault(row.owner(),List.of()).contains(row.personaId()));}
    private List<MomentsStore.PostRow> feed(String owner,String persona){return posts.values().stream().filter(r->visible(r)&&r.owner().equals(owner)&&(persona==null||persona.equals(r.personaId())))
            .sorted(Comparator.comparingLong(MomentsStore.PostRow::createdAt).thenComparing(MomentsStore.PostRow::id).reversed()).toList();}
    private void replace(MomentsStore.PostRow old,MomentsStore.PostRow value){posts.put(old.owner()+":"+old.id(),value);}
    private MomentsStore.PostRow changed(MomentsStore.PostRow r,Long read,boolean liked,boolean deleted){return new MomentsStore.PostRow(r.owner(),r.id(),r.personaId(),r.version(),r.ciphertext(),r.localDate(),r.slotIndex(),r.createdAt(),read,liked,r.commentCount(),r.mediaCount(),deleted,r.author(),r.origin(),r.bodyVersion(),r.updatedAt());}
    private MomentsState state(){return policies.get("owner-a:persona-a");}
    private ConfigRequest request(long version,boolean enabled,int limit){return new ConfigRequest(version,enabled,limit,"UTC","23:00","08:00","mixed","","",Map.of());}
    private PostView publish(){return service.publish("owner-a","persona-a").post();}
    private CommentRequest comment(String value){return new CommentRequest(value,UUID.randomUUID().toString());}
    private void interactions(){
        clock.current=jobs.values().stream().filter(j->List.of("pending","running").contains(j.state)).mapToLong(j->Math.max(j.nextAttemptAt,j.leaseUntil)).max().orElse(clock.current);
        for(var due:service.dueInteractions())service.runInteraction(due.owner(),due.id());
    }

    @Test void defaultsAreEnabledAccountPrivateEncryptedAndFollowAccountTimezone(){
        var defaults=service.configs("owner-a").getFirst();
        assertTrue(defaults.enabled());assertEquals(1,defaults.dailyLimit());assertEquals("mixed",defaults.mediaPolicy());
        assertEquals("23:00",defaults.quietStart());assertEquals("08:00",defaults.quietEnd());assertTrue(defaults.notificationsEnabled());
        var context=List.of(new ContextMessage("user","仅自己可见的秘密话题",clock.current-1000));
        var synced=service.sync("owner-a",new SyncRequest("Asia/Shanghai",List.of(new PersonaContext("persona-a",context)))).getFirst();
        assertEquals("Asia/Shanghai",synced.timezone());assertFalse(state().ciphertext.contains("秘密话题"));
        service.save("owner-a","persona-a",new ConfigRequest(synced.version(),false,1,"Asia/Shanghai","23:00","08:00","mixed","","",Map.of()));
        service.sync("owner-a",new SyncRequest("Asia/Shanghai",List.of()));
        assertFalse(service.configs("owner-a").getFirst().enabled());
        assertTrue(service.feed("owner-b",null,null,20).items().isEmpty());
    }
    @Test void optimisticVersionsCannotOverwriteAnotherDeviceOrAccount(){
        service.configs("owner-a");
        assertEquals("MOMENTS_CONFLICT",assertThrows(ApiException.class,()->service.save("owner-a","persona-a",request(0,true,1))).getCode());
        assertEquals(2,service.save("owner-a","persona-a",request(1,false,2)).version());
        assertEquals(1,service.configs("owner-b").getFirst().version());
        assertThrows(ApiException.class,()->service.save("owner-b","missing",request(0,true,1)));
    }
    @Test void syncKeepsBuiltinBindingsAcrossOlderClientsAndSettingsEdits(){
        var bindings=new MediaPacks("character-neon-chime","character-snowbell");
        var synced=service.sync("owner-a",new SyncRequest("UTC",List.of(new PersonaContext("persona-a",null,bindings)))).getFirst();
        long revision=state().contextRevision;
        service.sync("owner-a",new SyncRequest("UTC",List.of(new PersonaContext("persona-a",null))));
        assertEquals(revision,state().contextRevision);
        service.save("owner-a","persona-a",request(synced.version(),true,2));
        assertNotNull(publish());
        verify(media).resolve(eq("owner-a"),any(),argThat(config->bindings.equals(config.mediaPacks())),anyString());
        service.sync("owner-a",new SyncRequest("UTC",List.of(new PersonaContext("persona-a",null,new MediaPacks(null,null)))));
        assertEquals(revision+2,state().contextRevision);
        assertThrows(ApiException.class,()->service.sync("owner-a",new SyncRequest("UTC",
                List.of(new PersonaContext("persona-a",null,new MediaPacks("https://outside.test/image.png",null))))));
    }
    @Test void explicitlySavedTimezoneDoesNotFollowAccountEvenIfItPreviouslyMatched(){
        service.configs("owner-a");service.save("owner-a","persona-a",request(1,true,1));assertTrue(state().customTimezone);
        var synced=service.sync("owner-a",new SyncRequest("Asia/Shanghai",List.of())).getFirst();assertEquals("UTC",synced.timezone());
        personas.get("owner-a").add("new-persona");
        var newer=service.configs("owner-a").stream().filter(c->c.personaId().equals("new-persona")).findFirst().orElseThrow();assertEquals("Asia/Shanghai",newer.timezone());
    }
    @Test void successfulPostIsEncryptedAndIsTheOnlySourceOfNotifications(){
        PostView post=publish();assertNotNull(post);assertEquals("generated",state().lastOutcome);
        assertEquals(1,posts.size());assertFalse(posts.values().iterator().next().ciphertext().contains(post.content()));
        var notice=service.notifications("owner-a").getFirst();assertEquals(post.id(),notice.id());assertEquals(post.id(),notice.postId());
        assertTrue(service.notifications("owner-b").isEmpty());assertEquals(1,service.configs("owner-a").getFirst().publishedToday());
        assertTrue(state().nextPublishAt>=MomentsRules.dayEnd(request(1,true,1),clock.current));
        assertThrows(ApiException.class,()->service.get("owner-b",post.id()));
    }
    @Test void manualAndWorkerDuplicateClaimsCannotGenerateTwice(){
        service.configs("owner-a");
        when(generator.generateMoment(any(),any(),anyList(),any(),anyString(),anyList())).thenAnswer(c->{
            assertEquals(0,locks);assertNull(service.run("owner-a","persona-a",false));assertNull(service.publish("owner-a","persona-a").post());return "只发布这一次的小小想法。";
        });
        assertNotNull(publish());assertEquals(1,posts.size());
        verify(generator,times(1)).generateMoment(any(),any(),anyList(),any(),anyString(),anyList());
        assertNull(publish());clock.current+=61000;
        assertNull(publish());assertEquals("daily_limit",state().lastOutcome);
    }
    @Test void deletingPostDoesNotResetDailyBudgetButHidesItsNotification(){
        PostView post=publish();service.delete("owner-a",post.id());clock.current+=61000;
        assertTrue(service.notifications("owner-a").isEmpty());assertEquals(0,service.stats("owner-a",null).postCount());
        assertNull(publish());assertEquals("daily_limit",state().lastOutcome);
        assertEquals(1,service.configs("owner-a").getFirst().publishedToday());
    }
    @Test void threePerDayConfigurationStillCannotOvershootBudget(){
        service.save("owner-a","persona-a",request(0,true,3));
        for(int i=0;i<3;i++){assertNotNull(publish());clock.current+=61000;}
        assertNull(publish());assertEquals(3,posts.size());assertEquals("daily_limit",state().lastOutcome);
        assertEquals(List.of(0,1,2),posts.values().stream().map(MomentsStore.PostRow::slotIndex).sorted().toList());
    }
    @Test void disabledOrChangedPersonaCannotPublishInflightGeneratedContent(){
        service.configs("owner-a");
        when(generator.generateMoment(any(),any(),anyList(),any(),anyString(),anyList())).thenAnswer(c->{service.save("owner-a","persona-a",request(1,false,1));return "关闭后不该发出。";});
        assertNull(publish());assertTrue(posts.isEmpty());assertEquals("disabled",state().lastOutcome);
        service.save("owner-a","persona-a",request(2,true,1));clock.current+=61000;
        doAnswer(c->{personaVersion++;return "使用过期人格的内容。";}).when(generator).generateMoment(any(),any(),anyList(),any(),anyString(),anyList());
        assertNull(publish());assertTrue(service.notifications("owner-a").isEmpty());
    }
    @Test void removedPersonaOrConnectionVersionChangeDropsResultAfterProviderIo(){
        service.configs("owner-a");
        when(generator.generateMoment(any(),any(),anyList(),any(),anyString(),anyList())).thenAnswer(c->{connectionVersion++;return "连接已经变化。";});
        assertNull(publish());assertTrue(posts.isEmpty());clock.current+=61000;
        doAnswer(c->{personas.get("owner-a").clear();return "伙伴已被删除。";}).when(generator).generateMoment(any(),any(),anyList(),any(),anyString(),anyList());
        assertNull(publish());assertTrue(posts.isEmpty());assertFalse(state().enabled);assertEquals("removed",state().lastOutcome);
    }
    @Test void freshContextInvalidatesInflightResultButOmittedOrOldContextDoesNotEraseIt(){
        service.sync("owner-a",new SyncRequest("UTC",List.of(new PersonaContext("persona-a",List.of(new ContextMessage("user","新上下文",clock.current-1000))))));
        long revision=state().contextRevision;
        service.sync("owner-a",new SyncRequest("UTC",List.of(new PersonaContext("persona-a",List.of(new ContextMessage("user","旧上下文",1))))));
        service.sync("owner-a",new SyncRequest("UTC",List.of(new PersonaContext("persona-a",null))));assertEquals(revision,state().contextRevision);
        when(generator.generateMoment(any(),any(),anyList(),any(),anyString(),anyList())).thenAnswer(c->{
            clock.current+=1000;service.sync("owner-a",new SyncRequest("UTC",List.of(new PersonaContext("persona-a",List.of(new ContextMessage("user","刚刚的新发言",clock.current))))));
            return "未使用新上下文的内容。";
        });
        assertNull(publish());assertTrue(posts.isEmpty());assertTrue(state().contextRevision>revision);
        assertTrue(state().nextPublishAt>=clock.current+5*60000L);
        assertNull(service.run("owner-a","persona-a",false));
        doReturn("上下文稳定后可以正常发布。 ").when(generator).generateMoment(any(),any(),anyList(),any(),anyString(),anyList());
        clock.current=state().nextPublishAt;assertNotNull(service.run("owner-a","persona-a",false));assertEquals(2,state().attempts);
    }
    @Test void generationFailureIsRedactedBacksOffAndStopsAfterFiveDailyAttempts(){
        when(generator.generateMoment(any(),any(),anyList(),any(),anyString(),anyList())).thenThrow(new IllegalStateException("secret-provider-key"));
        for(int i=0;i<5;i++){
            assertNull(publish());assertEquals("failed",state().lastOutcome);assertTrue(state().nextPublishAt>clock.current);
            assertFalse(state().errorMessage.contains("secret-provider-key"));clock.current+=61000;
        }
        assertNull(publish());assertEquals("daily_attempt_limit",state().lastOutcome);assertTrue(posts.isEmpty());
        assertTrue(service.notifications("owner-a").isEmpty());verify(generator,times(5)).generateMoment(any(),any(),anyList(),any(),anyString(),anyList());
    }
    @Test void quietHoursAndExpiredLeaseNeverPublishAndDoNotNotify(){
        clock.current=Instant.parse("2026-11-13T23:10:00Z").toEpochMilli();assertNull(publish());assertEquals("quiet_hours",state().lastOutcome);
        verifyNoInteractions(generator);clock.current=Instant.parse("2026-11-14T12:00:00Z").toEpochMilli();
        when(generator.generateMoment(any(),any(),anyList(),any(),anyString(),anyList())).thenAnswer(c->{clock.current+=6*60000;return "超时结果。";});
        assertNull(publish());assertEquals("failed",state().lastOutcome);assertTrue(posts.isEmpty());
    }
    @Test void enteringQuietHoursDuringGenerationDropsTheResult(){
        clock.current=Instant.parse("2026-11-13T22:59:00Z").toEpochMilli();
        when(generator.generateMoment(any(),any(),anyList(),any(),anyString(),anyList())).thenAnswer(c->{clock.current+=2*60000;return "现在已经静默。";});
        assertNull(publish());assertEquals("quiet_hours",state().lastOutcome);assertTrue(posts.isEmpty());
    }
    @Test void restartingDaysLaterSkipsExpiredDaysWithoutCatchupBurst(){
        service.configs("owner-a");clock.current+=5*86400000L;
        assertNull(service.run("owner-a","persona-a",false));assertTrue(state().nextPublishAt>clock.current);
        verifyNoInteractions(generator);assertTrue(posts.isEmpty());
    }
    @Test void duplicateGeneratedTextAndStorageLimitDoNotProduceNotifications(){
        service.save("owner-a","persona-a",request(0,true,3));PostView first=publish();clock.current+=61000;
        when(generator.generateMoment(any(),any(),anyList(),any(),anyString(),anyList())).thenReturn(first.content());
        assertNull(publish());assertEquals(1,posts.size());clock.current+=61000;
        when(generator.generateMoment(any(),any(),anyList(),any(),anyString(),anyList())).thenReturn("完全不同的新主题，认真把每一天的变化记下来。");
        when(store.room(anyString(),anyInt(),eq(true))).thenReturn(false);
        assertNull(publish());assertEquals("storage_limit",state().lastOutcome);assertEquals(1,service.notifications("owner-a").size());
    }
    @Test void mediaFailureDegradesToTextAndARealSuccessfulPost(){
        when(media.resolve(anyString(),any(),any(),anyString())).thenThrow(new IllegalStateException("secret-mcp-token"));
        PostView post=publish();assertNotNull(post);assertTrue(post.media().isEmpty());assertEquals("unavailable",post.mediaStatus());
        assertFalse(post.mediaError().contains("secret-mcp-token"));assertEquals(1,service.notifications("owner-a").size());
    }
    @Test void likesAndReadStateAreIdempotentAndReadNotificationsRemainAvailable(){
        PostView post=publish();service.like("owner-a",post.id(),new LikeRequest(true));service.like("owner-a",post.id(),new LikeRequest(true));
        assertEquals(1,service.get("owner-a",post.id()).likeCount());service.read("owner-a",post.id());Long read=service.get("owner-a",post.id()).readAt();
        clock.current+=60000;service.read("owner-a",post.id());assertEquals(read,service.get("owner-a",post.id()).readAt());
        assertEquals(1,service.notifications("owner-a").size());assertEquals(read,service.notifications("owner-a").getFirst().readAt());
    }
    @Test void commentsPersistThenUseActualModelOutsideTransactionAndRequestIdDeduplicates(){
        PostView post=publish();CommentRequest request=comment("这是我的真实评论。");
        PostView initial=service.comment("owner-a",post.id(),request);assertEquals(1,initial.commentCount());
        verify(generator,never()).generateMomentReply(any(),any(),anyList(),any(),anyString(),anyString(),anyList(),anyString());
        interactions();PostView replied=service.get("owner-a",post.id());assertEquals(2,replied.commentCount());assertEquals("user",replied.comments().getFirst().author());
        assertEquals("ai",replied.comments().getLast().author());assertEquals(replied.comments().getFirst().id(),replied.comments().getLast().replyTo());
        assertEquals(2,service.comment("owner-a",post.id(),request).commentCount());
        verify(generator,times(1)).generateMomentReply(any(),any(),anyList(),any(),anyString(),eq(post.content()),anyList(),eq("这是我的真实评论。"));
        assertFalse(posts.get("owner-a:"+post.id()).ciphertext().contains("真实评论"));assertEquals(2,service.stats("owner-a",null).commentCount());
        PostView removed=service.deleteComment("owner-a",post.id(),replied.comments().getFirst().id());assertEquals(0,removed.commentCount());
    }
    @Test void failedReplyRetriesThreeTimesThenSilentlySkipsWithoutFakeAiText(){
        PostView post=publish();when(generator.generateMomentReply(any(),any(),anyList(),any(),anyString(),anyString(),anyList(),anyString())).thenThrow(new IllegalStateException("provider-secret"));
        var request=comment("不能丢失这条留言。");PostView result=service.comment("owner-a",post.id(),request);
        assertEquals(1,result.commentCount());assertEquals("user",result.comments().getFirst().author());assertTrue(result.replyError().isBlank());
        for(int attempt=1;attempt<=4;attempt++){interactions();assertEquals(attempt,jobs.values().iterator().next().attempts);assertEquals(1,service.get("owner-a",post.id()).commentCount());}
        assertEquals("skipped",jobs.values().iterator().next().state);interactions();
        assertTrue(service.get("owner-a",post.id()).replyError().isEmpty());assertEquals(1,service.comment("owner-a",post.id(),request).commentCount());
        verify(generator,times(4)).generateMomentReply(any(),any(),anyList(),any(),anyString(),anyString(),anyList(),anyString());
    }
    @Test void deletingCommentOrChangingPersonaDuringReplyPreventsStaleAiAppend(){
        PostView post=publish();when(generator.generateMomentReply(any(),any(),anyList(),any(),anyString(),anyString(),anyList(),anyString())).thenAnswer(c->{
            var current=service.get("owner-a",post.id());service.deleteComment("owner-a",post.id(),current.comments().getFirst().id());return "不应重新复活已删除的评论。";
        });
        service.comment("owner-a",post.id(),comment("删除测试"));interactions();assertEquals(0,service.get("owner-a",post.id()).commentCount());
        doAnswer(c->{personaVersion++;return "旧人格回复。";}).when(generator).generateMomentReply(any(),any(),anyList(),any(),anyString(),anyString(),anyList(),anyString());
        service.comment("owner-a",post.id(),comment("人格更新测试"));interactions();var result=service.get("owner-a",post.id());assertEquals(1,result.commentCount());assertTrue(result.replyError().isBlank());
    }
    @Test void concurrentLikeIsPreservedWhenAiReplyCompletes(){
        PostView post=publish();when(generator.generateMomentReply(any(),any(),anyList(),any(),anyString(),anyString(),anyList(),anyString())).thenAnswer(c->{
            service.like("owner-a",post.id(),new LikeRequest(true));return "谢谢你认真留言。";
        });
        service.comment("owner-a",post.id(),comment("并发点赞"));interactions();var result=service.get("owner-a",post.id());assertTrue(result.liked());assertEquals(2,result.commentCount());
    }
    @Test void chatContextUsesLatestRealCommentTimeRatherThanPublicationOrderAndOnlyThisOwnersPersona(){
        service.save("owner-a","persona-a",request(0,false,1));
        List<String> ids=new ArrayList<>();
        for(int i=0;i<7;i++){
            ids.add(service.createPersona("owner-a","persona-a",direct("自己的动态"+i)).id());clock.current+=61000;
        }
        personas.get("owner-a").add("persona-b");
        service.createPersona("owner-a","persona-b",direct("其他伙伴的私密动态"));clock.current+=61000;
        service.createPersona("owner-b","persona-a",direct("其他账号的私密动态"));clock.current+=61000;
        service.createUser("owner-a",direct("用户自己的动态不混入"));
        service.comment("owner-a",ids.getFirst(),comment("刚刚在旧动态下的真实留言"));
        var context=service.chatContext("owner-a","persona-a");
        assertEquals(List.of(ids.get(0),ids.get(6),ids.get(5),ids.get(4),ids.get(3)),context.items().stream().map(ChatContextPost::id).toList());
        assertEquals(clock.current,context.items().getFirst().updatedAt());
        assertEquals(posts.get("owner-a:"+ids.getFirst()).createdAt(),posts.get("owner-a:"+ids.getFirst()).updatedAt());
        assertTrue(context.items().stream().allMatch(p->p.personaId().equals("persona-a")&&p.author().equals("ai")));
        assertFalse(state().enabled);verifyNoInteractions(generator);
    }
    @Test void chatContextKeepsTwentyRecentCommentsAndLikeMediaDescriptionsWithoutImageAvatarOrRequestData()throws Exception{
        String image="data:image/png;base64,PRIVATE_IMAGE_BYTES";
        persona.put("avatar",image);
        when(store.profile("owner-a")).thenReturn(new MomentsStore.Profile("真实昵称",image));
        var post=service.createPersona("owner-a","persona-a",new PostRequest("带图的真实正文",
                List.of(new Media("image",image,"image/png","真实图片描述")),UUID.randomUUID().toString()));
        for(int i=0;i<22;i++){clock.current++;service.comment("owner-a",post.id(),comment("留言"+i));}
        service.like("owner-a",post.id(),new LikeRequest(true));
        var context=service.chatContext("owner-a","persona-a");var item=context.items().getFirst();
        assertEquals(22,item.commentCount());assertEquals(20,item.comments().size());
        assertEquals("留言2",item.comments().getFirst().content());assertEquals("留言21",item.comments().getLast().content());
        assertEquals("真实昵称",item.comments().getFirst().senderName());
        assertTrue(item.liked());assertEquals(1,item.likeCount());assertEquals("user",item.likes().getFirst().author());
        assertEquals("真实图片描述",item.media().getFirst().alt());
        String json=mapper.writeValueAsString(context);
        assertFalse(json.contains("PRIVATE_IMAGE_BYTES"));assertFalse(json.contains("avatar"));
        assertFalse(json.contains("url"));assertFalse(json.contains("requestId"));
        assertFalse(context.toString().contains("真实"));
        service.like("owner-a",post.id(),new LikeRequest(false));
        assertEquals(0,service.chatContext("owner-a","persona-a").items().getFirst().likeCount());
    }
    @Test void chatContextImmediatelyReflectsCommentRecallPostDeletionAndRemovedPersona(){
        var post=service.createPersona("owner-a","persona-a",direct("之后会撤回的动态"));
        service.comment("owner-a",post.id(),comment("之后会撤回的评论"));interactions();
        var context=service.chatContext("owner-a","persona-a");
        assertEquals(2,context.items().getFirst().commentCount());
        service.deleteComment("owner-a",post.id(),context.items().getFirst().comments().getFirst().id());
        var recalled=service.chatContext("owner-a","persona-a").items().getFirst();
        assertTrue(recalled.comments().isEmpty());assertEquals(0,recalled.commentCount());
        assertEquals(post.createdAt(),recalled.updatedAt());
        service.delete("owner-a",post.id());assertTrue(service.chatContext("owner-a","persona-a").items().isEmpty());
        personas.get("owner-a").clear();assertThrows(ApiException.class,()->service.chatContext("owner-a","persona-a"));
        assertThrows(ApiException.class,()->service.chatContext("owner-a","../invalid"));
        assertThrows(ApiException.class,()->service.chatContext("unknown-owner","persona-a"));
    }
    @Test void chatContextLoadsTheOwnersDisplayNameOnlyOnceForMultipleLikedPosts(){
        for(int i=0;i<3;i++){
            var post=service.createPersona("owner-a","persona-a",direct("被点赞的动态"+i));
            service.like("owner-a",post.id(),new LikeRequest(true));clock.current+=61000;
        }
        clearInvocations(store);
        assertEquals(3,service.chatContext("owner-a","persona-a").items().size());
        verify(store,times(1)).profile("owner-a");
    }
    @Test void feedPaginationIsBoundedAndStatsCountAllRowsRatherThanTheFirstPage(){
        service.save("owner-a","persona-a",request(0,true,3));
        for(int i=0;i<3;i++){publish();clock.current+=61000;}
        Page first=service.feed("owner-a",null,null,1);assertEquals(1,first.items().size());assertNotNull(first.nextCursor());
        Page second=service.feed("owner-a",null,first.nextCursor(),2);assertEquals(2,second.items().size());assertNull(second.nextCursor());
        assertFalse(second.items().stream().anyMatch(p->p.id().equals(first.items().getFirst().id())));assertEquals(3,service.stats("owner-a",null).postCount());
        for(int limit:new int[]{0,51})assertThrows(ApiException.class,()->service.feed("owner-a",null,null,limit));
        for(String cursor:List.of("bogus","a".repeat(161)))assertThrows(ApiException.class,()->service.feed("owner-a",null,cursor,20));
    }
    @Test void lazyDefaultScanCreatesNewPoliciesWithoutReenablingDisabledOnes(){
        when(store.missing()).thenReturn(List.of(new MomentsStore.Due("owner-a","persona-a")));
        service.maintainDefaults();assertTrue(state().enabled);service.save("owner-a","persona-a",request(1,false,1));
        service.maintainDefaults();assertFalse(state().enabled);assertEquals(2,state().version);
    }
    private PostRequest direct(String content){return new PostRequest(content,List.of(),UUID.randomUUID().toString());}
    @Test void userPostsSaveImmediatelyAndIndependentlyStaggerAllOwnedPersonas(){
        personas.get("owner-a").addAll(List.of("persona-b","persona-c","persona-d"));
        when(store.profile("owner-a")).thenReturn(new MomentsStore.Profile("我的真实昵称","我"));
        var post=service.createUser("owner-a",direct("今天想分享这一刻。"));
        assertEquals("user",post.author());assertEquals("",post.personaId());assertEquals("我的真实昵称",post.senderName());
        assertEquals(1,post.version());assertEquals(1,post.revision());assertEquals(4,jobs.size());
        int participants=jobs.size();
        assertEquals(participants,jobs.values().stream().map(j->j.nextAttemptAt).distinct().count());
        verify(generator,never()).generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList());
        assertTrue(service.notifications("owner-a").isEmpty());assertTrue(service.feed("owner-b",null,null,20).items().isEmpty());
        interactions();var reacted=service.get("owner-a",post.id());
        assertEquals(participants,reacted.likeCount());assertEquals(participants,reacted.commentCount());assertEquals(participants,reacted.likes().stream().map(LikeView::personaId).distinct().count());
        assertTrue(reacted.comments().stream().allMatch(c->c.author().equals("ai")&&c.personaId()!=null&&!c.senderName().isBlank()));
        assertEquals(1,reacted.version());assertTrue(reacted.revision()>1);
    }
    @Test void directAiPostsBypassDisabledAutomaticPolicyQuietHoursAndDailyAutomaticBudget(){
        service.save("owner-a","persona-a",request(0,false,1));clock.current=Instant.parse("2026-11-13T23:30:00Z").toEpochMilli();
        var input=direct("这是聊天里明确请我分享的内容。");var post=service.createPersona("owner-a","persona-a",input);
        assertEquals("ai",post.author());assertEquals(0,service.configs("owner-a").getFirst().publishedToday());
        assertEquals(1,service.notifications("owner-a").size());assertTrue(jobs.isEmpty());
        assertEquals(post.id(),service.createPersona("owner-a","persona-a",input).id());
        assertEquals(1,service.notifications("owner-a").size());verifyNoInteractions(generator);
    }
    @Test void aiPostsInviteOnlyOtherOwnedPartnersAndReactionsDoNotStartAnotherRound(){
        personas.get("owner-a").addAll(List.of("persona-b","persona-c","persona-d"));
        PostView post=publish();
        assertEquals(3,jobs.size());
        assertTrue(jobs.values().stream().allMatch(job->!job.personaId.equals(post.personaId()) && job.owner.equals("owner-a")));
        int scheduled=jobs.size();interactions();
        assertEquals(scheduled,service.get("owner-a",post.id()).commentCount());
        assertEquals(scheduled,jobs.size());assertTrue(service.dueInteractions().isEmpty());
        verify(generator,never()).generateMomentReply(any(),any(),anyList(),any(),anyString(),anyString(),anyList(),anyString());
    }
    @Test void explicitMentionsRouteOneOwnedPartnerAndReplyToAnExistingComment(){
        var other=persona.deepCopy().put("name","被指定伙伴");
        when(vault.readPrivateRecord("owner-a","persona","persona-b")).thenReturn(other);
        var post=service.createPersona("owner-a","persona-a",direct("原作者的动态"));
        service.comment("owner-a",post.id(),comment("先请作者聊聊"));
        interactions();
        personas.get("owner-a").add("persona-b");
        String previous=service.get("owner-a",post.id()).comments().getFirst().id();
        var request=new CommentRequest("请你聊聊这条评论",UUID.randomUUID().toString(),previous,"persona-b");
        var initial=service.comment("owner-a",post.id(),request);
        assertEquals(previous,initial.comments().getLast().replyTo());
        assertEquals(1,jobs.values().stream().filter(job->job.kind.equals("reply") && job.personaId.equals("persona-b")).count());
        service.comment("owner-a",post.id(),request);interactions();
        var replied=service.get("owner-a",post.id());
        assertEquals("persona-b",replied.comments().getLast().personaId());
        assertEquals(initial.comments().getLast().id(),replied.comments().getLast().replyTo());
        verify(generator,times(1)).generateMomentReply(eq(other),any(),anyList(),any(),anyString(),anyString(),anyList(),eq(request.content()));
        assertThrows(ApiException.class,()->service.comment("owner-a",post.id(),new CommentRequest(request.content(),request.clientRequestId(),previous,"persona-a")));
    }
    @Test void externalPartnersCommentOnceEvenWhenMentionedAgainWhileTheAuthorMayKeepReplying(){
        personas.get("owner-a").add("persona-b");
        var post=service.createPersona("owner-a","persona-a",direct("每个外部伙伴限一条"));
        service.comment("owner-a",post.id(),new CommentRequest("等待时重复指定",UUID.randomUUID().toString(),null,"persona-b"));
        assertEquals(1,jobs.size());
        interactions();
        service.comment("owner-a",post.id(),new CommentRequest("再次指定",UUID.randomUUID().toString(),null,"persona-b"));
        assertEquals(1,jobs.size());
        service.comment("owner-a",post.id(),comment("请作者继续"));interactions();
        service.comment("owner-a",post.id(),comment("作者再回复一次"));interactions();
        var comments=service.get("owner-a",post.id()).comments();
        assertEquals(1,comments.stream().filter(c->"persona-b".equals(c.personaId())).count());
        assertEquals(2,comments.stream().filter(c->"persona-a".equals(c.personaId())).count());
        verify(generator,times(1)).generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList());
        verify(generator,times(2)).generateMomentReply(any(),any(),anyList(),any(),anyString(),anyString(),anyList(),anyString());
    }
    @Test void legacyDuplicateJobsAndConcurrentCompletionsCannotAppendAnotherExternalComment(){
        var post=service.createUser("owner-a",direct("旧队列并发测试"));
        var first=jobs.values().iterator().next();
        var duplicate=new MomentsInteraction("owner-a",UUID.randomUUID().toString(),post.id(),"persona-a","","reaction",post.version(),clock.current,clock.current);
        jobs.put("owner-a:"+duplicate.id,duplicate);
        clock.current=Math.max(first.nextAttemptAt,duplicate.nextAttemptAt);
        when(generator.generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList())).thenAnswer(c->{
            service.runInteraction("owner-a",duplicate.id);
            return new ProactiveGenerator.MomentReaction(false,"仅评论一次");
        });
        service.runInteraction("owner-a",first.id);
        assertEquals(1,service.get("owner-a",post.id()).commentCount());
        assertEquals("skipped",duplicate.state);
        verify(generator,times(1)).generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList());
        // A stale independently claimed job still cannot commit a second comment.
        duplicate.state="pending";duplicate.leaseUntil=0;duplicate.nextAttemptAt=clock.current;
        service.runInteraction("owner-a",duplicate.id);
        assertEquals("skipped",duplicate.state);
        assertEquals(1,service.get("owner-a",post.id()).commentCount());
    }
    @Test void renamedIdentitiesProjectAcrossExistingPostsCommentsAndContextWithinTheirOwner(){
        var post=service.createPersona("owner-a","persona-a",direct("历史动态"));
        service.comment("owner-a",post.id(),comment("历史评论"));interactions();
        var stored=posts.get("owner-a:"+post.id());
        var otherAccount=persona.deepCopy().put("name","其他账号同ID伙伴");
        when(vault.readPrivateRecord("owner-b","persona","persona-a")).thenReturn(otherAccount);
        var otherPost=service.createPersona("owner-b","persona-a",direct("其他账号动态"));
        persona.put("name","新名字").put("avatar","新头像");
        var current=service.get("owner-a",post.id());
        assertEquals("新名字",current.senderName());assertEquals("新头像",current.avatar());
        assertEquals("新名字",current.comments().getLast().senderName());
        assertEquals("新头像",current.comments().getLast().avatar());
        assertEquals("新名字",service.feed("owner-a",null,null,20).items().getFirst().senderName());
        assertEquals("新名字",service.chatContext("owner-a","persona-a").items().getFirst().senderName());
        assertEquals("新名字",service.notifications("owner-a").getFirst().senderName());
        assertEquals("其他账号同ID伙伴",service.get("owner-b",otherPost.id()).senderName());
        assertEquals(stored.ciphertext(),posts.get("owner-a:"+post.id()).ciphertext());
        assertEquals(stored.version(),posts.get("owner-a:"+post.id()).version());
    }
    @Test void timelineIdentityProjectionLoadsEachPersonaOnlyOncePerResponse(){
        List<PostView> created=new ArrayList<>();
        for(int i=0;i<3;i++){
            var post=service.createPersona("owner-a","persona-a",direct("同一伙伴的历史动态"+i));
            service.comment("owner-a",post.id(),comment("请回复"));interactions();
            created.add(service.get("owner-a",post.id()));clock.current+=61000;
        }
        persona.put("name","更新后的伙伴").put("avatar","更新后的头像");
        clearInvocations(vault);
        var feed=service.feed("owner-a",null,null,20);
        assertEquals(3,feed.items().size());
        assertTrue(feed.items().stream().allMatch(post->post.senderName().equals("更新后的伙伴")
                && post.comments().getLast().senderName().equals("更新后的伙伴")));
        verify(vault,times(1)).readPrivateRecord("owner-a","persona","persona-a");
        clearInvocations(vault);
        assertEquals(3,service.chatContext("owner-a","persona-a").items().size());
        verify(vault,times(1)).readPrivateRecord("owner-a","persona","persona-a");
        clearInvocations(vault);
        assertEquals(3,service.notifications("owner-a").size());
        verify(vault,times(1)).readPrivateRecord("owner-a","persona","persona-a");
        clearInvocations(vault);
        String ids=created.stream().map(PostView::id).collect(java.util.stream.Collectors.joining(","));
        assertEquals(3,service.updates("owner-a",ids).size());
        verify(vault,times(1)).readPrivateRecord("owner-a","persona","persona-a");
    }
    @Test void repliesWithoutMentionAlwaysUsePostAuthorEvenWhenReplyingToAnotherAi(){
        personas.get("owner-a").add("persona-b");
        var post=service.createPersona("owner-a","persona-a",direct("原作者"));interactions();
        String otherComment=service.get("owner-a",post.id()).comments().getFirst().id();
        service.comment("owner-a",post.id(),new CommentRequest("没有指定伙伴",UUID.randomUUID().toString(),otherComment,null));
        assertTrue(jobs.values().stream().filter(job->job.kind.equals("reply")).allMatch(job->job.personaId.equals("persona-a")));
        interactions();assertEquals("persona-a",service.get("owner-a",post.id()).comments().getLast().personaId());
    }
    @Test void invalidMentionOrReplyCannotWriteAndAmbientJobsHaveAPerPartnerDailyBudget(){
        var post=service.createPersona("owner-a","persona-a",direct("权限检查"));
        assertThrows(ApiException.class,()->service.comment("owner-a",post.id(),new CommentRequest("越权指定",UUID.randomUUID().toString(),null,"not-owned")));
        assertThrows(ApiException.class,()->service.comment("owner-a",post.id(),new CommentRequest("不存在的评论",UUID.randomUUID().toString(),UUID.randomUUID().toString(),null)));
        assertEquals(0,service.get("owner-a",post.id()).commentCount());
        when(store.reactionCount(eq("owner-a"),eq("persona-a"),anyLong())).thenReturn(12);
        service.createUser("owner-a",direct("今天的评论参与达到上限"));assertTrue(jobs.isEmpty());
        service.comment("owner-a",post.id(),comment("用户直接提问仍然能回复"));assertEquals(1,jobs.size());
    }
    @Test void durableWriteIdsRejectChangedContentDifferentOperationsAndDeletedPostResurrection(){
        var input=direct("仅保存一次。");var post=service.createUser("owner-a",input);
        var fresh=new MomentsService(store,vault,cipher,mapper,generator,media,clock);
        assertEquals(post.id(),fresh.createUser("owner-a",input).id());assertEquals(1,posts.size());
        assertFalse(writes.values().iterator().next().ciphertext().contains("仅保存一次"));
        assertThrows(ApiException.class,()->fresh.createUser("owner-a",new PostRequest("更换了内容",List.of(),input.clientRequestId())));
        assertThrows(ApiException.class,()->fresh.createPersona("owner-a","persona-a",input));
        assertNotEquals(post.id(),fresh.createUser("owner-b",input).id());
        service.delete("owner-a",post.id());assertThrows(ApiException.class,()->fresh.createUser("owner-a",input));
        assertTrue(service.feed("owner-a",null,null,20).items().isEmpty());
    }
    @Test void editsUseBodyVersionsRetainCommentsAndDeduplicateAcrossLaterPayloadChanges(){
        var post=service.createPersona("owner-a","persona-a",direct("原文"));
        service.comment("owner-a",post.id(),comment("保存我的留言"));
        var edit=new EditPostRequest("新正文",List.of(),post.version(),UUID.randomUUID().toString());
        var edited=service.editPersona("owner-a","persona-a",post.id(),edit);
        assertEquals(2,edited.version());assertEquals(1,edited.commentCount());assertEquals("新正文",edited.content());
        assertEquals(edited.id(),service.editPersona("owner-a","persona-a",post.id(),edit).id());
        assertThrows(ApiException.class,()->service.editUser("owner-a",post.id(),new EditPostRequest("冒充用户修改",List.of(),2L,UUID.randomUUID().toString())));
        assertThrows(ApiException.class,()->service.editPersona("owner-a","other",post.id(),new EditPostRequest("修改别的AI",List.of(),2L,UUID.randomUUID().toString())));
        assertThrows(ApiException.class,()->service.editPersona("owner-a","persona-a",post.id(),new EditPostRequest("过期版本",List.of(),1L,UUID.randomUUID().toString())));
        assertThrows(ApiException.class,()->service.editPersona("owner-a","persona-a",post.id(),new EditPostRequest("相同ID新正文",List.of(),2L,edit.clientRequestId())));
        assertTrue(jobs.values().stream().allMatch(j->j.state.equals("skipped")));
    }
    @Test void duplicateInteractionWorkersAndLaterScansCannotAppendTheSameReactionTwice(){
        var post=service.createUser("owner-a",direct("分享一个小想法"));var job=jobs.values().iterator().next();
        when(generator.generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList())).thenAnswer(c->{
            assertEquals(0,locks);service.runInteraction(job.owner,job.id);return new ProactiveGenerator.MomentReaction(true,"看到啦。");
        });
        interactions();service.runInteraction(job.owner,job.id);
        assertEquals(1,service.get("owner-a",post.id()).commentCount());assertEquals(1,service.get("owner-a",post.id()).likeCount());
        verify(generator,times(1)).generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList());
    }
    @Test void brokenPartnerCannotSuppressHealthyPartnerReactionsOrExposeFailurePlaceholders(){
        personas.get("owner-a").addAll(List.of("persona-b","persona-c"));
        when(vault.readPrivateRecord("owner-a","persona","persona-a")).thenReturn(persona.deepCopy().put("connectionId",""));
        when(vault.readPrivateRecord("owner-a","persona","persona-b")).thenReturn(persona.deepCopy().put("name","伙伴乙"));
        when(vault.readPrivateRecord("owner-a","persona","persona-c")).thenReturn(persona.deepCopy().put("name","伙伴丙"));
        var post=service.createUser("owner-a",direct("每位伙伴都可以独立回应这条分享。"));
        assertEquals(3,jobs.size());
        interactions();
        var result=service.get("owner-a",post.id());
        assertEquals(2,result.commentCount());assertEquals(2,result.likeCount());
        assertEquals(Set.of("persona-b","persona-c"),result.comments().stream().map(CommentView::personaId).collect(java.util.stream.Collectors.toSet()));
        assertTrue(result.replyError().isBlank());
        assertTrue(result.comments().stream().noneMatch(comment->comment.content().contains("失败")||comment.content().contains("连接")));
        var broken=jobs.values().stream().filter(job->job.personaId.equals("persona-a")).findFirst().orElseThrow();
        assertEquals("pending",broken.state);
        assertTrue(jobs.values().stream().filter(job->!job.personaId.equals("persona-a")).allMatch(job->job.state.equals("done")));
        interactions();
        assertEquals(2,service.get("owner-a",post.id()).commentCount());
    }
    @Test void userPostReactionFailuresRetryAtMostThreeTimesAfterTheFirstAttemptWithoutPlaceholders(){
        var post=service.createUser("owner-a",direct("失败时不要打扰用户"));
        when(generator.generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList())).thenThrow(new IllegalStateException("private-provider-secret"));
        for(int attempt=1;attempt<=4;attempt++){
            interactions();var job=jobs.values().iterator().next();assertEquals(attempt,job.attempts);
            assertEquals(0,service.get("owner-a",post.id()).commentCount());assertTrue(service.get("owner-a",post.id()).replyError().isBlank());
            if(attempt<4)assertTrue(job.nextAttemptAt>clock.current);
        }
        interactions();assertEquals("skipped",jobs.values().iterator().next().state);
        verify(generator,times(4)).generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList());
    }
    @Test void editingOrDeletingThePostWhileProviderRunsCannotReviveStaleInteractions(){
        var post=service.createUser("owner-a",direct("旧正文"));
        when(generator.generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList())).thenAnswer(c->{
            service.editUser("owner-a",post.id(),new EditPostRequest("更新后的正文",List.of(),1L,UUID.randomUUID().toString()));
            return new ProactiveGenerator.MomentReaction(true,"这是一条过期评论");
        });
        interactions();var edited=service.get("owner-a",post.id());assertEquals("更新后的正文",edited.content());assertEquals(0,edited.commentCount());assertEquals(0,edited.likeCount());
        var another=service.createUser("owner-a",direct("将要删除的动态"));
        doAnswer(c->{service.delete("owner-a",another.id());return new ProactiveGenerator.MomentReaction(true,"不能复活");}).when(generator).generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList());
        interactions();assertThrows(ApiException.class,()->service.get("owner-a",another.id()));
    }
    @Test void changesToThePersonaInvalidateTheInFlightReactionAndRetryWithFreshSource(){
        var post=service.createUser("owner-a",direct("人格修改并发测试"));
        when(generator.generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList())).thenAnswer(c->{personaVersion++;return new ProactiveGenerator.MomentReaction(true,"旧人格回复");});
        interactions();assertEquals(0,service.get("owner-a",post.id()).commentCount());assertEquals("pending",jobs.values().iterator().next().state);
        when(generator.generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList())).thenReturn(new ProactiveGenerator.MomentReaction(true,"新人格回复"));
        interactions();assertEquals("新人格回复",service.get("owner-a",post.id()).comments().getFirst().content());
    }
    @Test void delayedReactionLoadsTheLatestNameAndPersonaPromptBeforeCallingTheProvider(){
        var post=service.createUser("owner-a",direct("排队期间修改伙伴"));
        persona.put("name","新名字").put("systemPrompt","更新后的OC设定");
        when(generator.generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList())).thenAnswer(c->{
            com.fasterxml.jackson.databind.JsonNode sent=c.getArgument(0);
            assertEquals("新名字",sent.path("name").asText());
            assertEquals("更新后的OC设定",sent.path("systemPrompt").asText());
            return new ProactiveGenerator.MomentReaction(false,"使用当前设定生成");
        });
        interactions();
        assertEquals("新名字",service.get("owner-a",post.id()).comments().getFirst().senderName());
    }
    @Test void personaJsonChangesDuringProviderIoAreDiscardedEvenBeforeTheVersionAdvances(){
        var post=service.createUser("owner-a",direct("生成过程中修改名称和OC"));
        when(generator.generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList())).thenAnswer(c->{
            persona.put("name","生成期间的新名字").put("systemPrompt","生成期间更新的设定");
            return new ProactiveGenerator.MomentReaction(true,"旧设定的回答");
        });
        interactions();
        assertEquals(0,service.get("owner-a",post.id()).commentCount());
        assertEquals(0,service.get("owner-a",post.id()).likeCount());
        assertEquals("pending",jobs.values().iterator().next().state);
        when(generator.generateMomentReaction(any(),any(),anyList(),any(),anyString(),anyString(),anyList())).thenAnswer(c->{
            com.fasterxml.jackson.databind.JsonNode sent=c.getArgument(0);
            assertEquals("生成期间的新名字",sent.path("name").asText());
            assertEquals("生成期间更新的设定",sent.path("systemPrompt").asText());
            return new ProactiveGenerator.MomentReaction(false,"重试采用新设定");
        });
        interactions();
        assertEquals("重试采用新设定",service.get("owner-a",post.id()).comments().getFirst().content());
    }
    @Test void updateBatchesOnlyReturnChangedOwnedPostsAndRevisionIncludesLikeAndCommentChanges(){
        var post=service.createUser("owner-a",direct("增量测试"));
        assertTrue(service.updates("owner-a",post.id(),"1").isEmpty());
        var liked=service.like("owner-a",post.id(),new LikeRequest(true));assertEquals(2,liked.revision());assertEquals(1,liked.version());
        assertEquals(2,service.like("owner-a",post.id(),new LikeRequest(true)).revision());
        assertEquals(1,service.updates("owner-a",post.id(),"1").size());assertTrue(service.updates("owner-a",post.id(),"2").isEmpty());
        assertTrue(service.updates("owner-b",post.id(),null).isEmpty());
        service.comment("owner-a",post.id(),comment("使版本递增"));assertEquals(3,service.updates("owner-a",post.id(),"2").getFirst().revision());
        assertThrows(ApiException.class,()->service.updates("owner-a",post.id(),"1,2"));
        assertThrows(ApiException.class,()->service.updates("owner-a",post.id(),"-1"));
        service.delete("owner-a",post.id());assertTrue(service.updates("owner-a",post.id(),null).isEmpty());
    }
    private String position(PostView post){return java.util.Base64.getUrlEncoder().withoutPadding()
            .encodeToString((post.createdAt()+":"+post.id()).getBytes(java.nio.charset.StandardCharsets.US_ASCII));}
    @Test void feedSyncPagesOnlyNewPostsAndHandlesIdenticalTimestampsWithoutGaps(){
        for(int index=0;index<4;index++)service.createUser("owner-a",direct("同一毫秒"+index));
        service.createUser("owner-b",direct("其他账号不可读取"));
        List<PostView> ordered=service.feed("owner-a",null,null,20).items();
        String after=position(ordered.get(2));
        var first=service.syncFeed("owner-a",null,after,null,null,null,1);
        assertEquals(List.of(ordered.getFirst().id()),first.items().stream().map(PostView::id).toList());
        assertNotNull(first.nextCursor());assertTrue(first.updated().isEmpty());assertTrue(first.deletedIds().isEmpty());
        var second=service.syncFeed("owner-a",null,after,first.nextCursor(),null,null,1);
        assertEquals(List.of(ordered.get(1).id()),second.items().stream().map(PostView::id).toList());assertNull(second.nextCursor());
        assertTrue(service.syncFeed("owner-a",null,position(ordered.getFirst()),null,null,null,20).items().isEmpty());
        assertEquals(4,service.syncFeed("owner-a",null,null,null,null,null,null).items().size());
    }
    @Test void feedSyncReturnsOnlyChangedPayloadsAndExplicitRemovalsWithinTheAccount(){
        var changed=service.createUser("owner-a",direct("变化的动态"));
        clock.current+=61000;var unchanged=service.createUser("owner-a",direct("已缓存的不重传"));
        clock.current+=61000;var deleted=service.createUser("owner-a",direct("被删除"));
        var foreign=service.createUser("owner-b",direct("另一个账号的私人动态"));
        clock.current+=61000;var retired=service.createPersona("owner-a","persona-a",direct("已删除的伙伴"));
        service.comment("owner-a",changed.id(),comment("静默收到的评论"));
        service.delete("owner-a",deleted.id());personas.get("owner-a").clear();
        String missing=UUID.randomUUID().toString();
        String ids=String.join(",",changed.id(),unchanged.id(),deleted.id(),foreign.id(),retired.id(),missing);
        var synced=service.syncFeed("owner-a",null,position(retired),null,ids,"1,1,1,1,1,1",20);
        assertTrue(synced.items().isEmpty());assertEquals(1,synced.updated().size());
        assertEquals(changed.id(),synced.updated().getFirst().id());assertEquals("静默收到的评论",synced.updated().getFirst().comments().getFirst().content());
        assertEquals(List.of(deleted.id(),foreign.id(),retired.id(),missing),synced.deletedIds());
        assertTrue(service.syncFeed("owner-b",null,position(retired),null,changed.id(),"1",20).updated().isEmpty());
    }
    @Test void feedSyncRespectsPersonaFilteringForNewAndExistingPosts(){
        var own=service.createPersona("owner-a","persona-a",direct("伙伴的动态"));
        var user=service.createUser("owner-a",direct("我的动态"));
        var result=service.syncFeed("owner-a","persona-a",null,null,own.id()+","+user.id(),"0,0",20);
        assertEquals(List.of(own.id()),result.items().stream().map(PostView::id).toList());
        assertEquals(List.of(own.id()),result.updated().stream().map(PostView::id).toList());assertEquals(List.of(user.id()),result.deletedIds());
    }
    @Test void feedSyncRejectsMalformedPositionsAndKnownRevisionListsBeforeReading(){
        for(String invalid:List.of("","bogus","a".repeat(161),java.util.Base64.getUrlEncoder().encodeToString("-1:00000000-0000-4000-8000-000000000001".getBytes(java.nio.charset.StandardCharsets.US_ASCII)))){
            assertThrows(ApiException.class,()->service.syncFeed("owner-a",null,invalid,null,null,null,20));
            assertThrows(ApiException.class,()->service.syncFeed("owner-a",null,null,invalid,null,null,20));
        }
        String id=UUID.randomUUID().toString();
        for(String revisions:List.of("-1","1,2","9223372036854775808"))
            assertThrows(ApiException.class,()->service.syncFeed("owner-a",null,null,null,id,revisions,20));
        assertThrows(ApiException.class,()->service.syncFeed("owner-a",null,null,null,id+","+id,"1,1",20));
        assertThrows(ApiException.class,()->service.syncFeed("owner-a",null,null,null,null,"1",20));
        for(int limit:new int[]{0,51})assertThrows(ApiException.class,()->service.syncFeed("owner-a",null,null,null,null,null,limit));
        verify(store,never()).feed(anyString(),nullable(String.class),nullable(Long.class),nullable(String.class),nullable(Long.class),nullable(String.class),anyInt());
        verify(store,never()).posts(anyString(),anyList());
    }
    @Test void detailsSyncOnlyChecksRequestedRevisionsAndNeverReadsTheTimeline(){
        var post=service.createUser("owner-a",direct("详情页的动态"));
        service.comment("owner-a",post.id(),comment("详情页无感评论"));
        clearInvocations(store);
        var result=service.syncFeed("owner-a",null,null,null,post.id(),"1",20,true);
        assertTrue(result.items().isEmpty());assertNull(result.nextCursor());assertEquals(1,result.updated().size());
        verify(store,never()).feed(anyString(),nullable(String.class),nullable(Long.class),nullable(String.class),nullable(Long.class),nullable(String.class),anyInt());
        service.delete("owner-a",post.id());
        assertEquals(List.of(post.id()),service.syncFeed("owner-a",null,null,null,post.id(),"2",20,true).deletedIds());
    }
}
