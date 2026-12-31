package com.stellatalk.backend.moments;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.moments.MomentsModels.*;
import com.stellatalk.backend.proactive.ProactiveGenerator;
import com.stellatalk.backend.proactive.ProactiveModels.ContextMessage;
import com.stellatalk.backend.vault.VaultCipher;
import com.stellatalk.backend.vault.VaultService;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

@Service
public class MomentsService {
    private final MomentsStore store;
    private final VaultService vault;
    private final VaultCipher cipher;
    private final ObjectMapper mapper;
    private final ProactiveGenerator generator;
    private final MomentsMediaService media;
    private final Clock clock;

    public MomentsService(MomentsStore store, VaultService vault, VaultCipher cipher, ObjectMapper mapper,
            ProactiveGenerator generator, MomentsMediaService media, Clock clock) {
        this.store=store;this.vault=vault;this.cipher=cipher;this.mapper=mapper;
        this.generator=generator;this.media=media;this.clock=clock;

    }

    public List<ConfigView> configs(String owner) {
        cipher.requireAvailable();
        return store.locked(owner, () -> {
            Set<String> live = ensure(owner,store.timezone(owner));
            return store.list(owner).stream().filter(s->live.contains(s.personaId)).map(this::view).toList();
        });
    }

    public List<ConfigView> sync(String owner,SyncRequest submitted) {
        if(submitted==null || submitted.personas()==null || submitted.personas().size()>500) throw MomentsRules.invalid();
        String timezone=MomentsRules.timezone(submitted.timezone());
        Map<String,List<ContextMessage>> contexts=new HashMap<>();
        Map<String,MediaPacks> mediaPacks=new HashMap<>();
        Set<String> ids=new HashSet<>();
        for(PersonaContext persona:submitted.personas()) {
            if(persona==null) throw MomentsRules.invalid();
            MomentsRules.id(persona.personaId());
            if(!ids.add(persona.personaId())) throw MomentsRules.invalid();
            if(persona.context()!=null) contexts.put(persona.personaId(),MomentsRules.context(persona.context(),now()));
            MomentsRules.mediaPacks(persona.mediaPacks());
            if(persona.mediaPacks()!=null) mediaPacks.put(persona.personaId(),persona.mediaPacks());
        }
        cipher.requireAvailable();
        return store.locked(owner,()->{
            String oldTimezone=store.timezone(owner);
            store.timezone(owner,timezone,now());
            Set<String> live=ensure(owner,timezone);
            List<ConfigView> result=new ArrayList<>();
            for(MomentsState state:store.list(owner)) {
                if(!live.contains(state.personaId)) continue;
                PolicyPayload previous=policy(state);
                ConfigRequest config=previous.config();
                List<ContextMessage> context=previous.context();
                boolean changed=false;
                if(!state.customTimezone && !oldTimezone.equals(timezone) && config.timezone().equals(oldTimezone)) {
                    state.version++;
                    config=new ConfigRequest(state.version,state.enabled,config.dailyLimit(),timezone,config.quietStart(),
                            config.quietEnd(),config.mediaPolicy(),config.mediaServerId(),config.mediaToolName(),config.mediaArguments(),config.mediaPacks());
                    state.nextPublishAt=MomentsRules.nextSlot(owner,state.personaId,config,now());
                    changed=true;
                }
                List<ContextMessage> incoming=contexts.get(state.personaId);
                // Omitted context and older offline clients cannot erase the server's newer conversation snapshot.
                if(incoming!=null && latest(incoming)>=latest(context) && !incoming.equals(context)) {
                    context=incoming;state.contextRevision++;changed=true;
                }
                MediaPacks incomingPacks=mediaPacks.get(state.personaId);
                if(incomingPacks!=null && !Objects.equals(incomingPacks,config.mediaPacks())) {
                    config=config.withMediaPacks(incomingPacks);
                    state.contextRevision++;changed=true;
                }
                if(changed) {
                    boolean cancelledGeneration=state.leaseId!=null;
                    state.leaseId=null;state.leaseUntil=0;
                    if(cancelledGeneration && state.enabled) {
                        // Real conversation updates invalidate old prose, but must not leave a past-due hot retry loop.
                        long jitter=Math.floorMod((owner+state.personaId).hashCode(),60000);
                        state.nextPublishAt=Math.max(state.nextPublishAt,MomentsRules.nextAwake(config,now()+5*60000L+jitter));
                        state.lastOutcome="scheduled";state.errorMessage="";
                    }
                    persist(state,config,context);
                }
                result.add(view(state));
            }
            return List.copyOf(result);
        });
    }

    public ConfigView save(String owner,String personaId,ConfigRequest submitted) {
        MomentsRules.id(personaId);
        ConfigRequest request=MomentsRules.validate(submitted);
        if(json(request.mediaArguments()).length()>8192) throw MomentsRules.invalid();
        cipher.requireAvailable();
        return store.locked(owner,()->{
            if(!store.livePersonas(owner).contains(personaId)) throw notFound();
            MomentsState state=store.find(owner,personaId).orElse(null);
            if((state==null?0:state.version)!=request.version()) throw conflict();
            PolicyPayload previous=state==null?null:policy(state);
            List<ContextMessage> context=previous==null?List.of():previous.context();
            if(state==null) state=new MomentsState(owner,personaId);
            state.version++;state.contextRevision++;state.enabled=request.enabled();
            state.customTimezone=true;
            state.nextPublishAt=MomentsRules.nextSlot(owner,personaId,request,now());
            state.leaseId=null;state.leaseUntil=0;
            state.lastOutcome=state.enabled?"scheduled":"disabled";state.errorMessage="";
            persist(state,request.withMediaPacks(previous==null?null:previous.config().mediaPacks()),context);
            return view(state);
        });
    }

    private Set<String> ensure(String owner,String timezone) {
        Set<String> live=new HashSet<>(store.livePersonas(owner));
        for(String id:live) ensureOne(owner,id,timezone);
        for(MomentsState state:store.list(owner)) if(!live.contains(state.personaId) && !state.lastOutcome.equals("removed"))
            retire(owner,state.personaId);
        return live;
    }
    private void ensureOne(String owner,String id,String timezone) {
        if(store.find(owner,id).isPresent()) return;
        MomentsState state=new MomentsState(owner,id);
        ConfigRequest config=MomentsRules.defaults(timezone);
        state.version=1;state.nextPublishAt=MomentsRules.nextSlot(owner,id,config,now());
        persist(state,config,List.of());
    }

    /** Called by the backend worker, so the default is active even when Moments was never opened. */
    void maintainDefaults() {
        cipher.requireAvailable();
        store.cleanDeletedAccounts();
        // Keep a long budget/unique-slot tombstone window; no old deleted text or unbounded tombstones remain.
        store.purgeTombstones(now()-32L*86400000);
        for(MomentsStore.Due removed:store.removed()) {
            try { store.locked(removed.owner(),()->{
                if(store.vaultVersion(removed.owner(),"persona",removed.personaId())==0) retire(removed.owner(),removed.personaId());
                return null;
            }); } catch(RuntimeException ignored) { /* Retried after transient database failures. */ }
        }
        for(MomentsStore.Due missing:store.missing()) {
            try { store.locked(missing.owner(),()->{
                if(store.vaultVersion(missing.owner(),"persona",missing.personaId())>0)
                    ensureOne(missing.owner(),missing.personaId(),store.timezone(missing.owner()));
                return null;
            }); } catch(RuntimeException ignored) { /* Other owners must still be processed. */ }
        }
    }
    List<MomentsStore.Due> due() { return store.due(now()); }

    public PublishResult publish(String owner,String personaId) {
        MomentsRules.id(personaId);
        configs(owner);
        PostView post=run(owner,personaId,true);
        return new PublishResult(view(find(owner,personaId)),post);
    }

    /** Claim commits before provider/MCP I/O. Only a revalidated successful insert becomes a notification. */
    PostView run(String owner,String personaId,boolean manual) {
        Claim claim=store.locked(owner,()->claim(owner,personaId,manual));
        if(claim==null) return null;
        try {
            String content=MomentsRules.content(generator.generateMoment(claim.source.persona(),claim.source.connection(),
                    claim.context,Instant.ofEpochMilli(now()),claim.config.timezone(),claim.recent));
            if(MomentsRules.duplicate(content,claim.recent)) throw MomentsRules.generationFailed();
            MomentsMediaService.Result result;
            try { result=media.resolve(owner,claim.source.persona(),claim.config,content); }
            catch(RuntimeException ignored) { result=new MomentsMediaService.Result(List.of(),"unavailable","媒体暂不可用，已发布纯文字动态。"); }
            return complete(claim,content,result,null);
        } catch(RuntimeException failure) { return complete(claim,null,null,failure); }
    }

    private Claim claim(String owner,String personaId,boolean manual) {
        MomentsState state=store.find(owner,personaId).orElse(null);
        if(state==null) { if(manual) throw notFound();return null; }
        PolicyPayload payload=policy(state);ConfigRequest config=payload.config();long now=now();
        if(!state.enabled) { state.lastOutcome="disabled";persist(state,config,payload.context());return null; }
        if(store.vaultVersion(owner,"persona",personaId)==0) { retire(owner,personaId);return null; }
        if(!manual && state.nextPublishAt>now) return null;
        if(state.leaseUntil>now) { if(manual) {state.lastOutcome="busy";persist(state,config,payload.context());}return null; }
        if(manual && state.lastManualAt>0 && now-state.lastManualAt<60000) {
            state.lastOutcome="cooldown";persist(state,config,payload.context());return null;
        }
        if(manual) state.lastManualAt=now;
        state.leaseId=null;state.leaseUntil=0;state.errorMessage="";
        String date=MomentsRules.localDate(config,now);
        if(!date.equals(state.attemptDate)) {state.attemptDate=date;state.attempts=0;}
        String guard=MomentsRules.quiet(config,now)?"quiet_hours":count(state,config)>=config.dailyLimit()?"daily_limit":
                state.attempts>=5?"daily_attempt_limit":"";
        if(!guard.isEmpty()) {
            state.lastOutcome=guard;
            state.nextPublishAt=guard.equals("quiet_hours")?MomentsRules.nextAwake(config,now+60000):nextDay(state,config,now);
            persist(state,config,payload.context());return null;
        }
        // A stopped server skips old calendar days rather than rapidly publishing missed posts.
        if(!manual && state.nextPublishAt<MomentsRules.dayStart(config,now)) {
            state.lastOutcome="scheduled";state.nextPublishAt=MomentsRules.nextSlot(owner,personaId,config,now);
            persist(state,config,payload.context());return null;
        }
        state.attempts++;
        Source source;
        try { source=source(owner,personaId); }
        catch(RuntimeException failure) { fail(state,config,payload.context(),failure);return null; }
        List<String> recent=store.recent(owner,personaId).stream().map(row->postPayload(row).content()).toList();
        state.leaseId=UUID.randomUUID().toString();state.leaseUntil=now+5*60000L;
        state.lastOutcome="generating";
        persist(state,config,payload.context());
        return new Claim(owner,personaId,state.version,state.contextRevision,state.leaseId,config,payload.context(),
                date,store.nextSlotIndex(owner,personaId,date),source,recent);
    }

    private PostView complete(Claim claim,String content,MomentsMediaService.Result mediaResult,RuntimeException failure) {
        return store.locked(claim.owner,()->{
            MomentsState state=store.find(claim.owner,claim.personaId).orElse(null);
            if(state==null || state.version!=claim.version || state.contextRevision!=claim.revision || !claim.lease.equals(state.leaseId)) return null;
            PolicyPayload current=policy(state);ConfigRequest config=current.config();long now=now();
            String guard=!state.enabled?"disabled":MomentsRules.quiet(config,now)?"quiet_hours":
                    count(state,config)>=config.dailyLimit()?"daily_limit":"";
            if(!guard.isEmpty()) {
                state.lastOutcome=guard;state.leaseId=null;state.leaseUntil=0;
                state.nextPublishAt=guard.equals("quiet_hours")?MomentsRules.nextAwake(config,now+60000):nextDay(state,config,now);
                persist(state,config,current.context());return null;
            }
            if(failure!=null || state.leaseUntil<=now || !claim.date.equals(MomentsRules.localDate(config,now))) {
                fail(state,config,current.context(),failure);return null;
            }
            if(!sameSource(claim.owner,claim.personaId,claim.source)) {
                if(store.vaultVersion(claim.owner,"persona",claim.personaId)==0) retire(claim.owner,claim.personaId);
                else fail(state,config,current.context(),null);
                return null;
            }
            String id=UUID.randomUUID().toString();
            PostPayload post=new PostPayload(claim.source.persona().path("name").asText("AI 伙伴"),
                    claim.source.persona().path("avatar").asText(""),content,List.copyOf(mediaResult.media()),List.of(),
                    mediaResult.status(),mediaResult.error(),"");
            String encrypted=encode(claim.owner,"moments-post",id,1,post);
            if(!store.room(claim.owner,encrypted.length(),true)) {
                state.lastOutcome="storage_limit";state.errorMessage="动态存储已满，请清理历史动态或联系管理员。";
                state.leaseId=null;state.leaseUntil=0;state.nextPublishAt=nextDay(state,config,now);
                persist(state,config,current.context());return null;
            }
            var row=new MomentsStore.PostRow(claim.owner,id,claim.personaId,1,encrypted,claim.date,claim.slot,
                    now,null,false,0,post.media().size(),false);
            store.insert(row);
            enqueueReactions(row,post,"","reaction");
            state.lastPublishedAt=now;state.lastOutcome="generated";state.errorMessage="";state.mediaStatus=mediaResult.status();
            state.leaseId=null;state.leaseUntil=0;
            state.nextPublishAt=count(state,config)>=config.dailyLimit()?nextDay(state,config,now):
                    MomentsRules.nextSlot(claim.owner,claim.personaId,config,now+30*60000L);
            persist(state,config,current.context());
            return view(row);
        });
    }
    private void fail(MomentsState state,ConfigRequest config,List<ContextMessage> context,RuntimeException failure) {
        state.lastOutcome="failed";state.errorMessage=failure instanceof ApiException api && api.getCode().equals("PROACTIVE_NOT_SYNCED")
                ?"请先同步伙伴及已启用的 AI 连接，稍后会重试。":"本次动态生成未成功，未发布内容或发送通知，稍后会重试。";
        state.leaseId=null;state.leaseUntil=0;
        long delay=Math.min(120,5L<<Math.min(5,Math.max(0,state.attempts-1)))*60000L;
        long jitter=Math.floorMod((state.owner+state.personaId+state.attempts).hashCode(),60000);
        state.nextPublishAt=state.attempts>=5?nextDay(state,config,now()):MomentsRules.nextAwake(config,now()+delay+jitter);
        persist(state,config,context);
    }
    private long nextDay(MomentsState state,ConfigRequest config,long now) {
        return MomentsRules.nextSlot(state.owner,state.personaId,config,MomentsRules.dayEnd(config,now)-1);
    }
    private void retire(String owner,String personaId) {
        MomentsState state=store.find(owner,personaId).orElse(null);
        if(state!=null && !"removed".equals(state.lastOutcome)) {
            // Keep only an inert policy and slot tombstones; deleting a persona also erases its copied chat context.
            state.enabled=false;state.customTimezone=false;state.version++;state.contextRevision++;
            state.leaseId=null;state.leaseUntil=0;state.lastOutcome="removed";state.errorMessage="";
            persist(state,MomentsRules.defaults(store.timezone(owner)),List.of());
        }
        store.retire(owner,personaId);
    }
    private int count(MomentsState state,ConfigRequest config) {
        return store.countBetween(state.owner,state.personaId,MomentsRules.dayStart(config,now()),MomentsRules.dayEnd(config,now()));
    }
    private record Source(JsonNode persona,JsonNode connection,long personaVersion,long connectionVersion,String connectionId) {
        @Override public String toString(){return "MomentSource[private=redacted]";}
    }
    private record Claim(String owner,String personaId,long version,long revision,String lease,ConfigRequest config,
            List<ContextMessage> context,String date,int slot,Source source,List<String> recent) {
        @Override public String toString(){return "MomentClaim[private=redacted]";}
    }
    private Source source(String owner,String personaId) {
        JsonNode persona=vault.readPrivateRecord(owner,"persona",personaId).deepCopy();
        String id=persona.path("connectionId").asText("");
        if(id.isBlank()) throw new ApiException(HttpStatus.CONFLICT,"PROACTIVE_NOT_SYNCED","伙伴尚未配置 AI 连接。");
        JsonNode connection=vault.readPrivateRecord(owner,"connection",id).deepCopy();
        long pv=store.vaultVersion(owner,"persona",personaId),cv=store.vaultVersion(owner,"connection",id);
        if(pv==0 || cv==0) throw notFound();
        return new Source(persona,connection,pv,cv,id);
    }
    private boolean sameSource(String owner,String persona,Source original) {
        try {
            Source current=source(owner,persona);
            return current.personaVersion==original.personaVersion && current.connectionVersion==original.connectionVersion
                    && current.persona.equals(original.persona) && current.connection.equals(original.connection);
        } catch(RuntimeException failure) { return false; }
    }

    public Page feed(String owner,String persona,String cursor,Integer requestedLimit) {
        cipher.requireAvailable();
        if(persona!=null) MomentsRules.id(persona);
        int limit=requestedLimit==null?20:requestedLimit;
        if(limit<1 || limit>50) throw MomentsRules.invalid();
        Long before=null;String beforeId=null;
        if(cursor!=null && !cursor.isEmpty()) {
            try {
                if(cursor.length()>160) throw MomentsRules.invalid();
                String[] parts=new String(Base64.getUrlDecoder().decode(cursor),StandardCharsets.US_ASCII).split(":",-1);
                if(parts.length!=2) throw MomentsRules.invalid();
                before=Long.parseLong(parts[0]);beforeId=uuid(parts[1]);if(before<0) throw MomentsRules.invalid();
            } catch(IllegalArgumentException failure) { throw MomentsRules.invalid(); }
        }
        List<MomentsStore.PostRow> rows=store.feed(owner,persona,before,beforeId,limit+1);
        List<MomentsStore.PostRow> page=rows.subList(0,Math.min(limit,rows.size()));
        String next=null;
        if(rows.size()>limit) {
            var last=page.getLast();
            next=Base64.getUrlEncoder().withoutPadding().encodeToString((last.createdAt()+":"+last.id()).getBytes(StandardCharsets.US_ASCII));
        }
        return new Page(views(page),next);
    }
    public PostView get(String owner,String id) { return view(post(owner,uuid(id))); }
    public ChatContextPage chatContext(String owner,String personaId) {
        MomentsRules.id(personaId);cipher.requireAvailable();
        if(!store.livePersonas(owner).contains(personaId))throw notFound();
        List<MomentsStore.PostRow> rows=store.chatContextRows(owner,personaId);
        Map<String,MomentsStore.Profile> identities=new HashMap<>();
        return new ChatContextPage(rows.stream().map(row->chatContextPost(row,identities))
                .sorted(java.util.Comparator.comparingLong(ChatContextPost::updatedAt)
                        .thenComparingLong(ChatContextPost::createdAt).thenComparing(ChatContextPost::id).reversed())
                .limit(5).toList());
    }
    private ChatContextPost chatContextPost(MomentsStore.PostRow row,Map<String,MomentsStore.Profile> identities) {
        PostView post=view(row,identities);
        long activity=Math.max(row.createdAt(),Math.max(row.updatedAt(),
                post.comments().stream().mapToLong(CommentView::createdAt).max().orElse(0)));
        List<ChatContextComment> comments=post.comments().stream()
                .skip(Math.max(0,post.comments().size()-20)).map(c->new ChatContextComment(c.id(),c.author(),c.content(),
                        c.createdAt(),c.replyTo(),c.personaId(),c.senderName())).toList();
        List<ChatContextLike> likes=new ArrayList<>(post.likes().stream()
                .map(l->new ChatContextLike(l.author(),l.personaId(),l.senderName())).toList());
        List<ChatContextMedia> descriptions=post.media().stream()
                .map(m->new ChatContextMedia(m.type(),m.mimeType(),m.alt())).toList();
        return new ChatContextPost(row.id(),row.personaId(),row.author(),post.senderName(),post.content(),
                row.createdAt(),activity,comments,post.commentCount(),row.liked(),likes.size(),List.copyOf(likes),descriptions);
    }
    public List<PostView> updates(String owner,String submitted){return updates(owner,submitted,null);}
    public List<PostView> updates(String owner,String submitted,String revisions){
        KnownPosts requested=knownPosts(submitted,revisions);
        return views(store.posts(owner,requested.ids()).stream().filter(row->!java.util.Objects.equals(requested.revisions().get(row.id()),row.version())).toList());
    }
    private record KnownPosts(List<String> ids,Map<String,Long> revisions) { }
    private KnownPosts knownPosts(String submitted,String revisions){
        if(submitted==null || submitted.isBlank() || submitted.length()>1900)throw MomentsRules.invalid();
        List<String> ids=java.util.Arrays.stream(submitted.split(",",-1)).map(this::uuid).toList();
        if(ids.size()>50 || new HashSet<>(ids).size()!=ids.size())throw MomentsRules.invalid();
        Map<String,Long> known=new HashMap<>();
        if(revisions!=null){
            if(revisions.length()>1100)throw MomentsRules.invalid();
            String[] values=revisions.split(",",-1);if(values.length!=ids.size())throw MomentsRules.invalid();
            for(int index=0;index<values.length;index++){
                if(!values[index].matches("0|[1-9][0-9]{0,18}"))throw MomentsRules.invalid();
                try{known.put(ids.get(index),Long.parseLong(values[index]));}catch(NumberFormatException failure){throw MomentsRules.invalid();}
            }
        }
        return new KnownPosts(ids,known);
    }
    private record FeedPosition(long createdAt,String id) { }
    private FeedPosition feedPosition(String cursor){
        if(cursor==null)return null;
        try{
            if(cursor.isEmpty() || cursor.length()>160)throw MomentsRules.invalid();
            String[] parts=new String(Base64.getUrlDecoder().decode(cursor),StandardCharsets.US_ASCII).split(":",-1);
            if(parts.length!=2 || !parts[0].matches("0|[1-9][0-9]{0,18}"))throw MomentsRules.invalid();
            return new FeedPosition(Long.parseLong(parts[0]),uuid(parts[1]));
        }catch(IllegalArgumentException failure){throw MomentsRules.invalid();}
    }
    public FeedSync syncFeed(String owner,String persona,String after,String cursor,String submitted,String revisions,Integer requestedLimit){
        return syncFeed(owner,persona,after,cursor,submitted,revisions,requestedLimit,false);
    }
    public FeedSync syncFeed(String owner,String persona,String after,String cursor,String submitted,String revisions,Integer requestedLimit,boolean updatesOnly){
        cipher.requireAvailable();
        if(persona!=null)MomentsRules.id(persona);
        int limit=requestedLimit==null?20:requestedLimit;
        if(limit<1 || limit>50)throw MomentsRules.invalid();
        FeedPosition lower=feedPosition(after),upper=feedPosition(cursor);
        KnownPosts known=submitted==null?new KnownPosts(List.of(),Map.of()):knownPosts(submitted,revisions);
        if(submitted==null && revisions!=null)throw MomentsRules.invalid();
        List<MomentsStore.PostRow> rows=updatesOnly?List.of():store.feed(owner,persona,upper==null?null:upper.createdAt(),
                upper==null?null:upper.id(),lower==null?null:lower.createdAt(),lower==null?null:lower.id(),limit+1);
        List<MomentsStore.PostRow> page=rows.subList(0,Math.min(limit,rows.size()));
        String next=null;
        if(rows.size()>limit){
            var last=page.getLast();
            next=Base64.getUrlEncoder().withoutPadding().encodeToString((last.createdAt()+":"+last.id()).getBytes(StandardCharsets.US_ASCII));
        }
        List<MomentsStore.PostRow> existing=known.ids().isEmpty()?List.of():store.posts(owner,known.ids()).stream()
                .filter(row->persona==null || persona.equals(row.personaId())).toList();
        var present=existing.stream().map(MomentsStore.PostRow::id).collect(java.util.stream.Collectors.toSet());
        return new FeedSync(views(page),next,views(existing.stream()
                .filter(row->!java.util.Objects.equals(known.revisions().get(row.id()),row.version())).toList()),
                known.ids().stream().filter(id->!present.contains(id)).toList());
    }
    public PostView createUser(String owner,PostRequest request){return createDirect(owner,"",request);}
    public PostView createPersona(String owner,String persona,PostRequest request){MomentsRules.id(persona);return createDirect(owner,persona,request);}
    private PostView createDirect(String owner,String personaId,PostRequest request){
        if(request==null)throw MomentsRules.invalid();
        String requestId=uuid(request.clientRequestId());
        List<Media> attachments=media.validateSubmitted(request.media());
        String content=directContent(request.content(),attachments);
        String author=personaId.isEmpty()?"user":"ai",operation=author.equals("user")?"create_user":"create_ai";
        String digest=digest(operation,personaId,"",0,content,attachments);
        return store.locked(owner,()->{
            PostView previous=replay(owner,requestId,operation,digest);if(previous!=null)return previous;
            checkWriteBudget(owner);
            long now=now(),start=Instant.ofEpochMilli(now).atZone(java.time.ZoneOffset.UTC).toLocalDate().atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli();
            if(store.directCount(owner,personaId,start)>=(author.equals("user")?100:60)
                    || store.lastDirect(owner)>0 && now-store.lastDirect(owner)<5000)
                throw new ApiException(HttpStatus.TOO_MANY_REQUESTS,"MOMENTS_WRITE_LIMIT","发布得有点快，请稍后再试。");
            String name,avatar;
            if(author.equals("user")){var profile=profile(owner);name=profile.name();avatar=profile.avatar();}
            else{
                if(store.vaultVersion(owner,"persona",personaId)==0)throw notFound();
                JsonNode persona=vault.readPrivateRecord(owner,"persona",personaId);
                name=persona.path("name").asText("AI 伙伴");avatar=persona.path("avatar").asText("");
            }
            String id=UUID.randomUUID().toString();
            PostPayload payload=new PostPayload(name,avatar,content,attachments,List.of(),attachments.isEmpty()?"text_only":"ready","","",List.of());
            String encrypted=encode(owner,"moments-post",id,1,payload);
            if(!store.room(owner,encrypted.length(),true))throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE,"MOMENTS_STORAGE_LIMIT","动态存储已达到容量限制。");
            String date=Instant.ofEpochMilli(now).atZone(java.time.ZoneOffset.UTC).toLocalDate().toString();
            var row=new MomentsStore.PostRow(owner,id,personaId,1,encrypted,date,store.nextSlotIndex(owner,personaId,date),now,
                    author.equals("user")?now:null,false,0,attachments.size(),false,author,author.equals("user")?"user":"chat",1,now);
            store.insert(row);rememberWrite(owner,requestId,id,operation,digest);
            enqueueReactions(row,payload,"","reaction");
            return view(row);
        });
    }
    public PostView editUser(String owner,String id,EditPostRequest request){return editDirect(owner,"",id,request);}
    public PostView editPersona(String owner,String persona,String id,EditPostRequest request){MomentsRules.id(persona);return editDirect(owner,persona,id,request);}
    private PostView editDirect(String owner,String personaId,String id,EditPostRequest request){
        uuid(id);if(request==null || request.version()==null || request.version()<1)throw MomentsRules.invalid();
        String requestId=uuid(request.clientRequestId());
        List<Media> attachments=media.validateSubmitted(request.media());
        String content=directContent(request.content(),attachments),operation=personaId.isEmpty()?"edit_user":"edit_ai";
        String digest=digest(operation,personaId,id,request.version(),content,attachments);
        return store.locked(owner,()->{
            PostView previous=replay(owner,requestId,operation,digest);if(previous!=null)return previous;
            checkWriteBudget(owner);
            var row=post(owner,id);
            if(!row.personaId().equals(personaId) || !row.author().equals(personaId.isEmpty()?"user":"ai"))throw notFound();
            if(row.bodyVersion()!=request.version() || row.bodyVersion()==Long.MAX_VALUE)throw conflict();
            if(row.version()==Long.MAX_VALUE)throw unavailable();
            PostPayload old=postPayload(row);
            PostPayload changed=new PostPayload(old.senderName(),old.avatar(),content,attachments,old.comments(),attachments.isEmpty()?"text_only":"ready","","",old.likes());
            String encrypted=encode(owner,"moments-post",id,row.version()+1,changed);
            if(!store.room(owner,Math.max(0,encrypted.length()-row.ciphertext().length()),false))throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE,"MOMENTS_STORAGE_LIMIT","动态存储已达到容量限制。");
            store.content(row,row.version()+1,encrypted,attachments.size(),now());
            rememberWrite(owner,requestId,id,operation,digest);
            return view(post(owner,id));
        });
    }
    private String directContent(String submitted,List<Media> media){
        if(submitted==null || submitted.length()>2000 || submitted.indexOf('\0')>=0)throw MomentsRules.invalid();
        String clean=submitted.strip();if(clean.isEmpty()&&media.isEmpty())throw MomentsRules.invalid();return clean;
    }
    private void checkWriteBudget(String owner){
        long start=Instant.ofEpochMilli(now()).atZone(java.time.ZoneOffset.UTC).toLocalDate().atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli();
        if(store.writeCount(owner,start)>=200)throw new ApiException(HttpStatus.TOO_MANY_REQUESTS,"MOMENTS_WRITE_LIMIT","今天操作动态较多，请稍后再试。");
    }
    private String digest(String operation,String persona,String id,long version,String content,List<Media> attachments){
        try{return java.util.HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(json(List.of(operation,persona,id,version,content,attachments)).getBytes(StandardCharsets.UTF_8)));}
        catch(java.security.NoSuchAlgorithmException impossible){throw new IllegalStateException(impossible);}
    }
    private PostView replay(String owner,String request,String operation,String digest){
        var previous=store.writeRequest(owner,request);if(previous.isEmpty())return null;
        var marker=previous.get();
        if(!operation.equals(marker.operation()) || !digest.equals(decode(owner,"moments-write",request,1,marker.ciphertext(),String.class)))throw conflict();
        return get(owner,marker.postId());
    }
    private void rememberWrite(String owner,String request,String post,String operation,String digest){
        store.writeRequest(new MomentsStore.WriteRequest(owner,request,post,operation,encode(owner,"moments-write",request,1,digest)),now());
    }
    private MomentsStore.Profile profile(String owner){
        var value=store.profile(owner);
        return new MomentsStore.Profile(value==null||value.name()==null||value.name().isBlank()?"我":value.name(),value==null||value.avatar()==null?"":value.avatar());
    }
    public Stats stats(String owner,String persona) { if(persona!=null) MomentsRules.id(persona);return store.stats(owner,persona); }
    public void delete(String owner,String id) {
        uuid(id);store.locked(owner,()->{post(owner,id);store.delete(owner,id);return null;});
    }
    public PostView like(String owner,String id,LikeRequest request) {
        uuid(id);if(request==null || request.liked()==null) throw MomentsRules.invalid();
        return store.locked(owner,()->{var row=post(owner,id);if(row.liked()!=request.liked()){
            update(row,postPayload(row));store.like(owner,id,request.liked());
        }return view(post(owner,id));});
    }
    public List<NotificationView> notifications(String owner) {
        cipher.requireAvailable();
        Map<String,MomentsStore.Profile> identities=new HashMap<>();
        return store.notifications(owner).stream().map(row->{
            PostPayload payload=postPayload(row);
            var author=identity(owner,row.personaId(),payload.senderName(),payload.avatar(),identities);
            return new NotificationView(row.id(),row.id(),row.personaId(),author.name(),author.avatar(),
                    payload.content(),row.createdAt(),row.readAt(),true);
        }).toList();
    }
    public void read(String owner,String id) {
        uuid(id);store.locked(owner,()->{post(owner,id);store.read(owner,id,now());return null;});
    }

    public PostView comment(String owner,String id,CommentRequest request) {
        uuid(id);
        if(request==null || request.content()==null || request.content().strip().isEmpty()
                || request.content().length()>1000 || request.content().indexOf('\0')>=0) throw MomentsRules.invalid();
        String requestId=uuid(request.clientRequestId());
        String replyTo=request.replyTo()==null?null:uuid(request.replyTo());
        String targetPersona=request.targetPersonaId();
        if(targetPersona!=null)MomentsRules.id(targetPersona);
        return store.locked(owner,()->{
            var row=post(owner,id);PostPayload payload=postPayload(row);
            var previous=payload.comments().stream().filter(c->requestId.equals(c.requestId())).findFirst();
            if(previous.isPresent()){
                if(!previous.get().content().equals(request.content().strip())
                        || !java.util.Objects.equals(previous.get().replyTo(),replyTo)
                        || !java.util.Objects.equals(previous.get().targetPersonaId(),targetPersona))throw conflict();
                return view(row);
            }
            if(replyTo!=null && payload.comments().stream().noneMatch(c->replyTo.equals(c.id())))throw notFound();
            if(targetPersona!=null && store.vaultVersion(owner,"persona",targetPersona)==0)throw notFound();
            if(payload.comments().size()>=78) throw new ApiException(HttpStatus.CONFLICT,"MOMENTS_COMMENT_LIMIT","该动态的评论数量已达到上限。");
            List<Comment> comments=new ArrayList<>(payload.comments());
            var profile=profile(owner);
            Comment comment=new Comment(UUID.randomUUID().toString(),"user",request.content().strip(),now(),replyTo,requestId,null,profile.name(),profile.avatar(),targetPersona);
            comments.add(comment);
            PostPayload updated=payload.comments(List.copyOf(comments),"");
            update(row,updated);
            enqueueReactions(row,updated,comment.id(),"reply");
            return view(post(owner,id));
        });
    }
    private void enqueueReactions(MomentsStore.PostRow row,PostPayload payload,String commentId,String kind){
        Comment trigger=commentId.isEmpty()?null:payload.comments().stream().filter(c->commentId.equals(c.id())).findFirst().orElse(null);
        // Explicit user replies target one owned partner; otherwise an AI post always answers as its author.
        List<String> candidates=trigger!=null && trigger.targetPersonaId()!=null?List.of(trigger.targetPersonaId())
                :kind.equals("reply") && row.author().equals("ai")?List.of(row.personaId())
                :store.livePersonas(row.owner()).stream()
                    .filter(persona->!persona.equals(row.personaId()))
                    .sorted(java.util.Comparator.comparing(persona->UUID.nameUUIDFromBytes((row.id()+"\0"+persona).getBytes(StandardCharsets.UTF_8))))
                    // Each owned partner gets an independent opportunity. Picking a random
                    // one or two first could select only broken connections and suppress
                    // every healthy partner. The post comment capacity remains the bound.
                    .limit(Math.max(0,80-payload.comments().size())).toList();
        int index=0;
        for(String persona:candidates){
            if(externalPartner(row,persona) && (partnerCommented(payload,persona)
                    || store.hasPendingInteraction(row.owner(),row.id(),persona)))continue;
            // Only post creation schedules ambient reactions. AI comments never schedule another round.
            if(kind.equals("reaction") && store.reactionCount(row.owner(),persona,now()-86400000L)>=12)continue;
            String id=UUID.nameUUIDFromBytes((row.owner()+"\0"+row.id()+"\0"+persona+"\0"+kind+"\0"+commentId).getBytes(StandardCharsets.UTF_8)).toString();
            long delay=(kind.equals("reply")?5000:15000)+index++*25000L+Math.floorMod(id.hashCode(),10000);
            long next=now()+delay;
            if(kind.equals("reaction")){
                PolicyPayload policy=store.find(row.owner(),persona).map(this::policy).orElse(null);
                if(policy!=null)next=MomentsRules.nextAwake(policy.config(),next);
            }
            store.enqueue(new MomentsInteraction(row.owner(),id,row.id(),persona,commentId,kind,row.bodyVersion(),now(),next));
        }
    }
    List<MomentsStore.InteractionDue> dueInteractions(){return store.dueInteractions(now());}
    /** Claims and completion are separate committed transactions; no HTTP request waits for provider I/O. */
    void runInteraction(String owner,String id){
        InteractionClaim claim=store.locked(owner,()->claimInteraction(owner,id));
        if(claim==null)return;
        try{
            ProactiveGenerator.MomentReaction result;
            if(claim.job.kind.equals("reply")){
                List<ContextMessage> thread=claim.payload.comments().stream().skip(Math.max(0,claim.payload.comments().size()-20))
                        .map(c->new ContextMessage(c.author().equals("ai") && claim.job.personaId.equals(c.personaId())?"assistant":"user",
                                "【动态评论 · "+(c.senderName()==null || c.senderName().isBlank()?(c.author().equals("user")?"用户":"其他AI伙伴"):c.senderName())+"】"+c.content(),c.createdAt())).toList();
                result=new ProactiveGenerator.MomentReaction(false,MomentsRules.content(generator.generateMomentReply(claim.source.persona(),claim.source.connection(),
                        claim.context,Instant.ofEpochMilli(now()),claim.timezone,claim.payload.content(),thread,claim.comment)));
            }else result=generator.generateMomentReaction(claim.source.persona(),claim.source.connection(),claim.context,Instant.ofEpochMilli(now()),
                    claim.timezone,"【动态作者："+claim.payload.senderName()+"】\n"+claim.payload.content(),claim.payload.media().stream().map(m->m.alt()==null?"图片附件":m.alt()).toList());
            if(result==null || result.comment()==null || result.comment().length()>2000)throw MomentsRules.generationFailed();
            finishInteraction(claim,result);
        }catch(RuntimeException failure){
            store.locked(owner,()->{var current=store.interaction(owner,id).orElse(null);if(current!=null&&claim.lease.equals(current.leaseId))retry(current);return null;});
        }
    }
    private record InteractionClaim(MomentsInteraction job,String lease,Source source,PostPayload payload,
            List<ContextMessage> context,String timezone,String comment){
        @Override public String toString(){return "MomentInteractionClaim[private=redacted]";}
    }
    private InteractionClaim claimInteraction(String owner,String id){
        MomentsInteraction job=store.interaction(owner,id).orElse(null);long now=now();
        if(job==null || !Set.of("pending","running").contains(job.state) || job.nextAttemptAt>now || job.leaseUntil>now)return null;
        if(job.attempts>=4){skip(job);return null;}
        var row=store.post(owner,job.postId).orElse(null);
        if(row==null || row.bodyVersion()!=job.bodyVersion || store.vaultVersion(owner,"persona",job.personaId)==0){skip(job);return null;}
        PostPayload payload=postPayload(row);
        if(externalPartner(row,job.personaId) && (partnerCommented(payload,job.personaId)
                || store.hasRunningInteraction(owner,row.id(),job.personaId,id,now))){skip(job);return null;}
        String requestId="interaction:"+id;
        if(payload.comments().stream().anyMatch(c->requestId.equals(c.requestId()))){job.state="done";store.saveInteraction(job);return null;}
        Comment target=job.kind.equals("reply")?payload.comments().stream().filter(c->c.id().equals(job.commentId)&&c.author().equals("user")).findFirst().orElse(null):null;
        if(job.kind.equals("reply")&&target==null || payload.comments().size()>=80){skip(job);return null;}
        job.attempts++;job.leaseId=UUID.randomUUID().toString();job.leaseUntil=now+5*60000L;job.state="running";
        store.saveInteraction(job);
        try{
            Source source=source(owner,job.personaId);
            PolicyPayload policy=store.find(owner,job.personaId).map(this::policy).orElse(null);
            return new InteractionClaim(job,job.leaseId,source,payload,policy==null?List.of():policy.context(),
                    policy==null?store.timezone(owner):policy.config().timezone(),target==null?"":target.content());
        }catch(RuntimeException failure){retry(job);return null;}
    }
    private void finishInteraction(InteractionClaim claim,ProactiveGenerator.MomentReaction reaction){
        store.locked(claim.job.owner,()->{
            MomentsInteraction job=store.interaction(claim.job.owner,claim.job.id).orElse(null);
            if(job==null || !"running".equals(job.state) || !claim.lease.equals(job.leaseId) || job.leaseUntil<=now())return null;
            var row=store.post(job.owner,job.postId).orElse(null);
            if(row==null || row.bodyVersion()!=job.bodyVersion){skip(job);return null;}
            PostPayload payload=postPayload(row);
            if(externalPartner(row,job.personaId) && partnerCommented(payload,job.personaId)){skip(job);return null;}
            if(job.kind.equals("reply")&&payload.comments().stream().noneMatch(c->job.commentId.equals(c.id())&&c.author().equals("user"))){skip(job);return null;}
            if(!sameSource(job.owner,job.personaId,claim.source)){retry(job);return null;}
            List<Comment> comments=new ArrayList<>(payload.comments());List<LikeView> likes=new ArrayList<>(payload.likes());
            String marker="interaction:"+job.id;
            String name=claim.source.persona().path("name").asText("AI 伙伴"),avatar=claim.source.persona().path("avatar").asText("");
            if(reaction.liked()&&likes.stream().noneMatch(l->job.personaId.equals(l.personaId())))likes.add(new LikeView("ai",job.personaId,name,avatar));
            if(!reaction.comment().isBlank() && comments.size()<80 && comments.stream().noneMatch(c->marker.equals(c.requestId())))
                comments.add(new Comment(UUID.randomUUID().toString(),"ai",MomentsRules.content(reaction.comment()),now(),job.commentId.isEmpty()?null:job.commentId,marker,job.personaId,name,avatar));
            if(!comments.equals(payload.comments())||!likes.equals(payload.likes()))update(row,payload.interaction(List.copyOf(comments),List.copyOf(likes)));
            job.state="done";job.leaseId=null;job.leaseUntil=0;store.saveInteraction(job);return null;
        });
    }
    private void retry(MomentsInteraction job){
        job.leaseId=null;job.leaseUntil=0;
        job.state=job.attempts>=4?"skipped":"pending";
        long[] delays={30000,120000,600000};
        job.nextAttemptAt=now()+delays[Math.min(2,Math.max(0,job.attempts-1))]+Math.floorMod((job.id+job.attempts).hashCode(),10000);
        store.saveInteraction(job);
    }
    private void skip(MomentsInteraction job){job.state="skipped";job.leaseId=null;job.leaseUntil=0;store.saveInteraction(job);}
    private boolean externalPartner(MomentsStore.PostRow row,String persona){
        return !row.author().equals("ai") || !persona.equals(row.personaId());
    }
    private boolean partnerCommented(PostPayload payload,String persona){
        return payload.comments().stream().anyMatch(c->c.author().equals("ai") && persona.equals(c.personaId()));
    }
    public PostView deleteComment(String owner,String id,String commentId) {
        uuid(id);uuid(commentId);
        return store.locked(owner,()->{
            var row=post(owner,id);PostPayload payload=postPayload(row);
            List<Comment> remaining=payload.comments().stream().filter(c->!commentId.equals(c.id()) && !commentId.equals(c.replyTo())).toList();
            if(remaining.size()!=payload.comments().size()) update(row,payload.comments(remaining,""));
            return view(post(owner,id));
        });
    }
    private void update(MomentsStore.PostRow row,PostPayload payload) {
        if(row.version()==Long.MAX_VALUE) throw unavailable();
        String encrypted=encode(row.owner(),"moments-post",row.id(),row.version()+1,payload);
        if(encrypted.length()>row.ciphertext().length() && !store.room(row.owner(),encrypted.length()-row.ciphertext().length(),false))
            throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE,"MOMENTS_STORAGE_LIMIT","动态存储已达到容量限制。");
        store.payload(row,row.version()+1,encrypted,payload.comments().size());
    }
    private MomentsStore.PostRow post(String owner,String id) { return store.post(owner,id).orElseThrow(this::notFound); }
    private List<PostView> views(List<MomentsStore.PostRow> rows){
        Map<String,MomentsStore.Profile> identities=new HashMap<>();
        return rows.stream().map(row->view(row,identities)).toList();
    }
    private MomentsStore.Profile identity(String owner,String persona,String name,String avatar,Map<String,MomentsStore.Profile> identities){
        var fallback=new MomentsStore.Profile(name==null?"AI 伙伴":name,avatar==null?"":avatar);
        if(persona==null || persona.isBlank())return fallback;
        return identities.computeIfAbsent(owner+"\0"+persona,key->{
            try{
                JsonNode current=vault.readPrivateRecord(owner,"persona",persona);
                return new MomentsStore.Profile(current.path("name").asText(fallback.name()),current.path("avatar").asText(fallback.avatar()));
            }catch(RuntimeException unavailable){return fallback;}
        });
    }
    private PostView view(MomentsStore.PostRow row) {return view(row,new HashMap<>());}
    private PostView view(MomentsStore.PostRow row,Map<String,MomentsStore.Profile> identities) {
        PostPayload payload=postPayload(row);
        var author=row.author().equals("ai")?identity(row.owner(),row.personaId(),payload.senderName(),payload.avatar(),identities)
                :new MomentsStore.Profile(payload.senderName(),payload.avatar());
        List<LikeView> likes=new ArrayList<>(payload.likes().stream().map(l->{
            var person=l.author().equals("ai")?identity(row.owner(),l.personaId(),l.senderName(),l.avatar(),identities)
                    :new MomentsStore.Profile(l.senderName(),l.avatar());
            return new LikeView(l.author(),l.personaId(),person.name(),person.avatar());
        }).toList());
        if(row.liked()){var profile=identities.computeIfAbsent(row.owner()+"\0user-profile",key->profile(row.owner()));likes.add(new LikeView("user",null,profile.name(),profile.avatar()));}
        List<CommentView> comments=payload.comments().stream().map(c->{
            String persona=c.personaId()==null&&c.author().equals("ai")?row.personaId():c.personaId();
            String name=c.senderName()==null||c.senderName().isBlank()?c.author().equals("ai")?payload.senderName():"我":c.senderName();
            String avatar=c.avatar()==null?"":c.avatar();
            var person=c.author().equals("ai")?identity(row.owner(),persona,name,avatar,identities):new MomentsStore.Profile(name,avatar);
            return new CommentView(c.id(),c.author(),c.content(),c.createdAt(),c.replyTo(),persona,person.name(),person.avatar(),c.targetPersonaId());
        }).toList();
        return new PostView(row.id(),row.personaId(),author.name(),author.avatar(),payload.content(),payload.media(),row.createdAt(),
                row.liked(),likes.size(),comments,payload.comments().size(),row.readAt(),
                payload.mediaStatus(),payload.mediaError(),"",row.author(),Math.max(1,row.bodyVersion()),row.updatedAt()>0?row.updatedAt():row.createdAt(),List.copyOf(likes),row.version());
    }
    private ConfigView view(MomentsState state) {
        ConfigRequest c=policy(state).config();
        return new ConfigView(state.personaId,state.enabled,c.dailyLimit(),c.timezone(),c.quietStart(),c.quietEnd(),c.mediaPolicy(),
                c.mediaServerId(),c.mediaToolName(),c.mediaArguments(),true,state.version,state.nextPublishAt,state.lastPublishedAt,
                count(state,c),state.lastOutcome,state.errorMessage,state.mediaStatus);
    }
    private MomentsState find(String owner,String id) {return store.find(owner,id).orElseThrow(this::notFound);}
    private PolicyPayload policy(MomentsState s) {return decode(s.owner,"moments-policy",s.personaId,s.version,s.ciphertext,PolicyPayload.class);}
    private PostPayload postPayload(MomentsStore.PostRow row) {return decode(row.owner(),"moments-post",row.id(),row.version(),row.ciphertext(),PostPayload.class);}
    private void persist(MomentsState s,ConfigRequest config,List<ContextMessage> context) {
        ConfigRequest saved=new ConfigRequest(s.version,s.enabled,config.dailyLimit(),config.timezone(),config.quietStart(),config.quietEnd(),
                config.mediaPolicy(),config.mediaServerId(),config.mediaToolName(),config.mediaArguments(),config.mediaPacks());
        s.ciphertext=encode(s.owner,"moments-policy",s.personaId,s.version,new PolicyPayload(saved,List.copyOf(context)));
        s.updatedAt=now();store.save(s);
    }
    private String encode(String owner,String kind,String id,long version,Object value) {return cipher.encrypt(owner,kind,id,version,json(value));}
    private String json(Object value) {try{return mapper.writeValueAsString(value);}catch(JsonProcessingException failure){throw unavailable();}}
    private <T> T decode(String owner,String kind,String id,long version,String encrypted,Class<T> type) {
        try{return mapper.readValue(cipher.decrypt(owner,kind,id,version,encrypted),type);}catch(JsonProcessingException failure){throw unavailable();}
    }
    private long latest(List<ContextMessage> values) {return values.stream().mapToLong(ContextMessage::createdAt).max().orElse(0);}
    private String uuid(String value) {
        try {if(value==null || !UUID.fromString(value).toString().equals(value)) throw MomentsRules.invalid();return value;}
        catch(IllegalArgumentException failure){throw MomentsRules.invalid();}
    }
    private long now(){return clock.millis();}
    private ApiException notFound(){return new ApiException(HttpStatus.NOT_FOUND,"NOT_FOUND","动态或伙伴不存在。");}
    private ApiException conflict(){return new ApiException(HttpStatus.CONFLICT,"MOMENTS_CONFLICT","动态设置已在其他设备更新，请刷新后重试。");}
    private ApiException unavailable(){return new ApiException(HttpStatus.SERVICE_UNAVAILABLE,"MOMENTS_UNAVAILABLE","安全动态存储暂不可用，请稍后重试。");}
}
