package com.stellatalk.backend.moments;

import com.stellatalk.backend.common.ApiException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.function.Supplier;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Account row locks serialize quota, lease and encrypted payload mutations across application replicas. */
@Repository
public class MomentsStore {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;
    private static final String LIVE = """
            FROM moments_posts p JOIN users u ON u.id COLLATE utf8mb4_unicode_ci=p.owner_id
            LEFT JOIN user_vault_entries v ON v.owner_id=p.owner_id AND v.kind='persona'
                AND v.entry_id=p.persona_id AND v.deleted=FALSE
            WHERE p.owner_id=? AND p.deleted=FALSE AND (p.author='user' OR v.entry_id IS NOT NULL)
            """;

    public MomentsStore(JdbcTemplate jdbc, PlatformTransactionManager manager) {
        this.jdbc = jdbc;
        this.transactions = new TransactionTemplate(manager);
    }
    <T> T locked(String owner, Supplier<T> operation) {
        return transactions.execute(status -> {
            if (jdbc.queryForList("SELECT id FROM users WHERE id=? FOR UPDATE", String.class, owner).isEmpty())
                throw new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "账号不存在。");
            return operation.get();
        });
    }
    List<MomentsState> list(String owner) {
        return jdbc.query("SELECT * FROM moments_policies WHERE owner_id=? ORDER BY persona_id", this::policy, owner);
    }
    Optional<MomentsState> find(String owner, String personaId) {
        return jdbc.query("SELECT * FROM moments_policies WHERE owner_id=? AND persona_id=?", this::policy, owner, personaId)
                .stream().findFirst();
    }
    List<String> livePersonas(String owner) {
        return jdbc.queryForList("SELECT entry_id FROM user_vault_entries WHERE owner_id=? AND kind='persona' AND deleted=FALSE ORDER BY entry_id",
                String.class, owner);
    }
    long vaultVersion(String owner, String kind, String id) {
        return jdbc.query("SELECT version FROM user_vault_entries WHERE owner_id=? AND kind=? AND entry_id=? AND deleted=FALSE",
                (row, index) -> row.getLong(1), owner, kind, id).stream().findFirst().orElse(0L);
    }
    String timezone(String owner) {
        return jdbc.query("SELECT timezone FROM moments_account_settings WHERE owner_id=?", (row, index) -> row.getString(1), owner)
                .stream().findFirst().orElse("UTC");
    }
    void timezone(String owner, String timezone, long now) {
        jdbc.update("INSERT INTO moments_account_settings(owner_id,timezone,updated_at) VALUES(?,?,?) ON DUPLICATE KEY UPDATE timezone=VALUES(timezone),updated_at=VALUES(updated_at)",
                owner, timezone, now);
    }
    record Due(String owner, String personaId) { }
    List<Due> missing() {
        return jdbc.query("""
                SELECT v.owner_id,v.entry_id FROM user_vault_entries v JOIN users u ON u.id COLLATE utf8mb4_unicode_ci=v.owner_id
                LEFT JOIN moments_policies p ON p.owner_id=v.owner_id AND p.persona_id=v.entry_id
                WHERE v.kind='persona' AND v.deleted=FALSE AND p.persona_id IS NULL
                ORDER BY v.owner_id,v.entry_id LIMIT 100
                """, (row, index) -> new Due(row.getString(1), row.getString(2)));
    }
    List<Due> due(long now) {
        return jdbc.query("""
                SELECT p.owner_id,p.persona_id FROM moments_policies p JOIN users u ON u.id COLLATE utf8mb4_unicode_ci=p.owner_id
                JOIN user_vault_entries v ON v.owner_id=p.owner_id AND v.kind='persona' AND v.entry_id=p.persona_id AND v.deleted=FALSE
                WHERE p.enabled=TRUE AND p.next_publish_at<=? AND p.lease_until<=?
                ORDER BY p.next_publish_at LIMIT 40
                """, (row, index) -> new Due(row.getString(1), row.getString(2)), now, now);
    }
    void save(MomentsState s) {
        jdbc.update("""
                INSERT INTO moments_policies(owner_id,persona_id,config_version,context_revision,enabled,timezone_custom,ciphertext,
                    next_publish_at,last_published_at,last_manual_at,lease_id,lease_until,attempts,attempt_date,
                    last_outcome,error_message,media_status,updated_at)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE
                    config_version=VALUES(config_version),context_revision=VALUES(context_revision),enabled=VALUES(enabled),timezone_custom=VALUES(timezone_custom),
                    ciphertext=VALUES(ciphertext),next_publish_at=VALUES(next_publish_at),last_published_at=VALUES(last_published_at),
                    last_manual_at=VALUES(last_manual_at),lease_id=VALUES(lease_id),lease_until=VALUES(lease_until),
                    attempts=VALUES(attempts),attempt_date=VALUES(attempt_date),last_outcome=VALUES(last_outcome),
                    error_message=VALUES(error_message),media_status=VALUES(media_status),updated_at=VALUES(updated_at)
                """, s.owner,s.personaId,s.version,s.contextRevision,s.enabled,s.customTimezone,s.ciphertext,s.nextPublishAt,
                s.lastPublishedAt,s.lastManualAt,s.leaseId,s.leaseUntil,s.attempts,s.attemptDate,s.lastOutcome,
                s.errorMessage,s.mediaStatus,s.updatedAt);
    }
    void retire(String owner, String persona) {
        jdbc.update("UPDATE moments_interactions SET state='skipped',lease_id=NULL,lease_until=0 WHERE owner_id=? AND persona_id=? AND state IN ('pending','running')",owner,persona);
        jdbc.update("UPDATE moments_policies SET enabled=FALSE,lease_id=NULL,lease_until=0,last_outcome='removed' WHERE owner_id=? AND persona_id=?", owner,persona);
        jdbc.update("UPDATE moments_posts SET deleted=TRUE,ciphertext='',comment_count=0,media_count=0 WHERE owner_id=? AND persona_id=? AND deleted=FALSE",owner,persona);
    }
    /** Orphan cleanup is bounded; publication and every read separately check live ownership. */
    List<Due> removed() {
        return jdbc.query("""
                SELECT p.owner_id,p.persona_id FROM moments_policies p JOIN users u ON u.id COLLATE utf8mb4_unicode_ci=p.owner_id
                LEFT JOIN user_vault_entries v ON v.owner_id=p.owner_id AND v.kind='persona' AND v.entry_id=p.persona_id AND v.deleted=FALSE
                WHERE v.entry_id IS NULL AND p.last_outcome<>'removed' LIMIT 100
                """, (row,index) -> new Due(row.getString(1),row.getString(2)));
    }
    void cleanDeletedAccounts() {
        List<String> owners = jdbc.queryForList("""
                SELECT p.owner_id FROM (SELECT owner_id FROM moments_policies UNION SELECT owner_id FROM moments_account_settings UNION SELECT owner_id FROM moments_posts UNION SELECT owner_id FROM moments_write_requests UNION SELECT owner_id FROM moments_interactions) p
                LEFT JOIN users u ON u.id COLLATE utf8mb4_unicode_ci=p.owner_id WHERE u.id IS NULL LIMIT 40
                """,String.class);
        for (String owner : owners) {
            jdbc.update("DELETE FROM moments_interactions WHERE owner_id=?",owner);
            jdbc.update("DELETE FROM moments_write_requests WHERE owner_id=?",owner);
            jdbc.update("DELETE FROM moments_posts WHERE owner_id=?",owner);
            jdbc.update("DELETE FROM moments_policies WHERE owner_id=?",owner);
            jdbc.update("DELETE FROM moments_account_settings WHERE owner_id=?",owner);
        }
    }
    void purgeTombstones(long cutoff) {
        // Request markers remain durable, so a repeated explicit write cannot recreate a deleted post.
        jdbc.update("DELETE FROM moments_posts WHERE deleted=TRUE AND created_at<? LIMIT 1000",cutoff);
        jdbc.update("DELETE FROM moments_interactions WHERE state IN ('done','skipped') AND created_at<? LIMIT 1000",cutoff);
    }
    record PostRow(String owner,String id,String personaId,long version,String ciphertext,String localDate,
            int slotIndex,long createdAt,Long readAt,boolean liked,int commentCount,int mediaCount,boolean deleted,
            String author,String origin,long bodyVersion,long updatedAt) {
        PostRow(String owner,String id,String personaId,long version,String ciphertext,String localDate,int slotIndex,
                long createdAt,Long readAt,boolean liked,int commentCount,int mediaCount,boolean deleted){
            this(owner,id,personaId,version,ciphertext,localDate,slotIndex,createdAt,readAt,liked,commentCount,mediaCount,deleted,"ai","automatic",1,createdAt);
        }
        @Override public String toString() { return "MomentRow[id="+id+", private=redacted]"; }
    }
    Optional<PostRow> post(String owner,String id) {
        return jdbc.query("SELECT p.* "+LIVE+" AND p.id=?",this::post,owner,id).stream().findFirst();
    }
    List<PostRow> posts(String owner,List<String> ids){
        if(ids.isEmpty())return List.of();
        List<Object> args=new ArrayList<>();args.add(owner);args.addAll(ids);
        return jdbc.query("SELECT p.* "+LIVE+" AND p.id IN ("+String.join(",",java.util.Collections.nCopies(ids.size(),"?"))+")",this::post,args.toArray());
    }
    List<PostRow> feed(String owner,String persona,Long before,String beforeId,int limit) {
        return feed(owner,persona,before,beforeId,null,null,limit);
    }
    List<PostRow> feed(String owner,String persona,Long before,String beforeId,Long after,String afterId,int limit) {
        StringBuilder sql = new StringBuilder("SELECT p.* ").append(LIVE);
        List<Object> args = new ArrayList<>(); args.add(owner);
        if (persona != null) { sql.append(" AND p.persona_id=?"); args.add(persona); }
        if (before != null) { sql.append(" AND (p.created_at<? OR (p.created_at=? AND p.id<?))"); args.add(before);args.add(before);args.add(beforeId); }
        if (after != null) { sql.append(" AND (p.created_at>? OR (p.created_at=? AND p.id>?))"); args.add(after);args.add(after);args.add(afterId); }
        sql.append(" ORDER BY p.created_at DESC,p.id DESC LIMIT ?");args.add(limit);
        return jdbc.query(sql.toString(),this::post,args.toArray());
    }
    List<PostRow> recent(String owner,String persona) { return feed(owner,persona,null,null,20); }
    List<PostRow> chatContextRows(String owner,String persona) {
        // Comment timestamps are encrypted. Scan only this persona within the existing 3000-post/32MiB account quota.
        return jdbc.query("SELECT p.* "+LIVE+" AND p.author='ai' AND p.persona_id=? ORDER BY p.created_at DESC,p.id DESC LIMIT 3000",
                this::post,owner,persona);
    }
    List<PostRow> notifications(String owner) {
        return jdbc.query("SELECT p.* "+LIVE+" AND p.author='ai' ORDER BY p.created_at DESC,p.id DESC LIMIT 100",this::post,owner);
    }
    int countBetween(String owner,String persona,long start,long end) {
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM moments_posts WHERE owner_id=? AND persona_id=? AND origin='automatic' AND created_at>=? AND created_at<?",
                Integer.class,owner,persona,start,end);
        return count == null ? 0 : count;
    }
    int nextSlotIndex(String owner,String persona,String date) {
        Integer maximum = jdbc.queryForObject("SELECT COALESCE(MAX(slot_index),-1)+1 FROM moments_posts WHERE owner_id=? AND persona_id=? AND local_date=?",
                Integer.class,owner,persona,date);
        return maximum == null ? 0 : maximum;
    }
    boolean room(String owner,int additionalBytes,boolean newPost) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT COUNT(CASE WHEN deleted=FALSE THEN 1 END) + ? <= 3000 AND COALESCE(SUM(LENGTH(ciphertext)),0) + ? <= 33554432
                FROM moments_posts WHERE owner_id=?
                """,Boolean.class,newPost?1:0,Math.max(0,additionalBytes),owner));
    }
    void insert(PostRow p) {
        jdbc.update("""
                INSERT INTO moments_posts(owner_id,id,persona_id,payload_version,ciphertext,local_date,slot_index,
                    created_at,read_at,liked,comment_count,media_count,deleted,author,origin,body_version,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,p.owner(),p.id(),p.personaId(),p.version(),p.ciphertext(),p.localDate(),p.slotIndex(),p.createdAt(),
                p.readAt(),p.liked(),p.commentCount(),p.mediaCount(),p.deleted(),p.author(),p.origin(),p.bodyVersion(),p.updatedAt());
    }
    void payload(PostRow old,long version,String encrypted,int comments) {
        jdbc.update("UPDATE moments_posts SET payload_version=?,ciphertext=?,comment_count=? WHERE owner_id=? AND id=? AND deleted=FALSE",
                version,encrypted,comments,old.owner(),old.id());
    }
    void delete(String owner,String id) {
        jdbc.update("UPDATE moments_posts SET deleted=TRUE,ciphertext='',comment_count=0,media_count=0 WHERE owner_id=? AND id=?",owner,id);
        cancelInteractions(owner,id);
    }
    void content(PostRow old,long version,String encrypted,int media,long updatedAt){
        jdbc.update("UPDATE moments_posts SET payload_version=?,ciphertext=?,media_count=?,body_version=body_version+1,updated_at=? WHERE owner_id=? AND id=? AND deleted=FALSE AND body_version=?",
                version,encrypted,media,updatedAt,old.owner(),old.id(),old.bodyVersion());
        cancelInteractions(old.owner(),old.id());
    }
    record Profile(String name,String avatar) { }
    Profile profile(String owner){
        try{return jdbc.query("SELECT display_name,avatar FROM user_profiles WHERE user_id=?",(r,i)->new Profile(r.getString(1),r.getString(2)),owner)
                .stream().findFirst().orElse(new Profile("我",""));}
        catch(org.springframework.dao.DataAccessException failure){return new Profile("我","");}
    }
    int directCount(String owner,String persona,long start){
        return jdbc.queryForObject("SELECT COUNT(*) FROM moments_posts WHERE owner_id=? AND persona_id=? AND origin<>'automatic' AND created_at>=?",Integer.class,owner,persona,start);
    }
    long lastDirect(String owner){
        return jdbc.queryForObject("SELECT COALESCE(MAX(created_at),0) FROM moments_posts WHERE owner_id=? AND origin<>'automatic'",Long.class,owner);
    }
    int writeCount(String owner,long start){return jdbc.queryForObject("SELECT COUNT(*) FROM moments_write_requests WHERE owner_id=? AND created_at>=?",Integer.class,owner,start);}
    record WriteRequest(String owner,String id,String postId,String operation,String ciphertext) { }
    Optional<WriteRequest> writeRequest(String owner,String id){
        return jdbc.query("SELECT * FROM moments_write_requests WHERE owner_id=? AND request_id=?",(r,i)->new WriteRequest(owner,id,r.getString("post_id"),r.getString("operation"),r.getString("ciphertext")),owner,id).stream().findFirst();
    }
    void writeRequest(WriteRequest request,long now){
        jdbc.update("INSERT INTO moments_write_requests(owner_id,request_id,post_id,operation,ciphertext,created_at) VALUES(?,?,?,?,?,?)",request.owner(),request.id(),request.postId(),request.operation(),request.ciphertext(),now);
    }
    void enqueue(MomentsInteraction job){
        jdbc.update("INSERT IGNORE INTO moments_interactions(owner_id,id,post_id,persona_id,comment_id,kind,body_version,state,attempts,next_attempt_at,lease_id,lease_until,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                job.owner,job.id,job.postId,job.personaId,job.commentId,job.kind,job.bodyVersion,job.state,job.attempts,job.nextAttemptAt,job.leaseId,job.leaseUntil,job.createdAt);
    }
    int reactionCount(String owner,String persona,long since){
        return jdbc.queryForObject("SELECT COUNT(*) FROM moments_interactions WHERE owner_id=? AND persona_id=? AND kind='reaction' AND created_at>=?",Integer.class,owner,persona,since);
    }
    boolean hasPendingInteraction(String owner,String post,String persona){
        return jdbc.queryForObject("SELECT COUNT(*) FROM moments_interactions WHERE owner_id=? AND post_id=? AND persona_id=? AND state IN ('pending','running')",Integer.class,owner,post,persona)>0;
    }
    boolean hasRunningInteraction(String owner,String post,String persona,String except,long now){
        return jdbc.queryForObject("SELECT COUNT(*) FROM moments_interactions WHERE owner_id=? AND post_id=? AND persona_id=? AND id<>? AND state='running' AND lease_until>?",Integer.class,owner,post,persona,except,now)>0;
    }
    Optional<MomentsInteraction> interaction(String owner,String id){
        return jdbc.query("SELECT * FROM moments_interactions WHERE owner_id=? AND id=?",this::interaction,owner,id).stream().findFirst();
    }
    record InteractionDue(String owner,String id) { }
    List<InteractionDue> dueInteractions(long now){
        return jdbc.query("SELECT owner_id,id FROM moments_interactions WHERE state IN ('pending','running') AND next_attempt_at<=? AND lease_until<=? ORDER BY next_attempt_at LIMIT 40",
                (r,i)->new InteractionDue(r.getString(1),r.getString(2)),now,now);
    }
    void saveInteraction(MomentsInteraction job){
        jdbc.update("UPDATE moments_interactions SET state=?,attempts=?,next_attempt_at=?,lease_id=?,lease_until=? WHERE owner_id=? AND id=?",job.state,job.attempts,job.nextAttemptAt,job.leaseId,job.leaseUntil,job.owner,job.id);
    }
    void cancelInteractions(String owner,String post){
        jdbc.update("UPDATE moments_interactions SET state='skipped',lease_id=NULL,lease_until=0 WHERE owner_id=? AND post_id=? AND state IN ('pending','running')",owner,post);
    }
    void like(String owner,String id,boolean liked) { jdbc.update("UPDATE moments_posts SET liked=? WHERE owner_id=? AND id=? AND deleted=FALSE",liked,owner,id); }
    void read(String owner,String id,long now) { jdbc.update("UPDATE moments_posts SET read_at=? WHERE owner_id=? AND id=? AND deleted=FALSE AND read_at IS NULL",now,owner,id); }
    MomentsModels.Stats stats(String owner,String persona) {
        String filter = persona == null ? "" : " AND p.persona_id=?";
        return jdbc.queryForObject("SELECT COUNT(*),COALESCE(SUM(p.media_count),0),COALESCE(SUM(p.comment_count),0) "+LIVE+filter,
                (row,index)->new MomentsModels.Stats(row.getLong(1),row.getLong(2),row.getLong(3)),persona==null?new Object[]{owner}:new Object[]{owner,persona});
    }
    private PostRow post(ResultSet r,int index) throws SQLException {
        return new PostRow(r.getString("owner_id"),r.getString("id"),r.getString("persona_id"),r.getLong("payload_version"),
                r.getString("ciphertext"),r.getString("local_date"),r.getInt("slot_index"),r.getLong("created_at"),
                r.getObject("read_at",Long.class),r.getBoolean("liked"),r.getInt("comment_count"),r.getInt("media_count"),r.getBoolean("deleted"),
                r.getString("author"),r.getString("origin"),r.getLong("body_version"),r.getLong("updated_at"));
    }
    private MomentsInteraction interaction(ResultSet r,int index)throws SQLException{
        MomentsInteraction job=new MomentsInteraction(r.getString("owner_id"),r.getString("id"),r.getString("post_id"),r.getString("persona_id"),r.getString("comment_id"),r.getString("kind"),r.getLong("body_version"),r.getLong("created_at"),r.getLong("next_attempt_at"));
        job.state=r.getString("state");job.attempts=r.getInt("attempts");job.leaseId=r.getString("lease_id");job.leaseUntil=r.getLong("lease_until");return job;
    }
    private MomentsState policy(ResultSet r,int index) throws SQLException {
        MomentsState s=new MomentsState(r.getString("owner_id"),r.getString("persona_id"));
        s.version=r.getLong("config_version");s.contextRevision=r.getLong("context_revision");s.enabled=r.getBoolean("enabled");
        s.customTimezone=r.getBoolean("timezone_custom");
        s.ciphertext=r.getString("ciphertext");s.nextPublishAt=r.getLong("next_publish_at");s.lastPublishedAt=r.getLong("last_published_at");
        s.lastManualAt=r.getLong("last_manual_at");s.leaseId=r.getString("lease_id");s.leaseUntil=r.getLong("lease_until");
        s.attempts=r.getInt("attempts");s.attemptDate=r.getString("attempt_date");s.lastOutcome=r.getString("last_outcome");
        s.errorMessage=r.getString("error_message");s.mediaStatus=r.getString("media_status");s.updatedAt=r.getLong("updated_at");return s;
    }
}
