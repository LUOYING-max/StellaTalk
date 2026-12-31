package com.stellatalk.backend.moments;

import com.stellatalk.backend.proactive.ProactiveModels.ContextMessage;
import java.util.List;
import java.util.Map;

/** Private payloads deliberately omit text and media from diagnostic string representations. */
public final class MomentsModels {
    private MomentsModels() { }
    public record ConfigRequest(Long version, Boolean enabled, Integer dailyLimit, String timezone,
            String quietStart, String quietEnd, String mediaPolicy, String mediaServerId,
            String mediaToolName, Map<String, Object> mediaArguments, MediaPacks mediaPacks) {
        public ConfigRequest(Long version, Boolean enabled, Integer dailyLimit, String timezone,
                String quietStart, String quietEnd, String mediaPolicy, String mediaServerId,
                String mediaToolName, Map<String, Object> mediaArguments) {
            this(version,enabled,dailyLimit,timezone,quietStart,quietEnd,mediaPolicy,mediaServerId,mediaToolName,mediaArguments,null);
        }
        ConfigRequest withMediaPacks(MediaPacks value) {
            return new ConfigRequest(version,enabled,dailyLimit,timezone,quietStart,quietEnd,mediaPolicy,mediaServerId,
                    mediaToolName,mediaArguments,value);
        }
        @Override public String toString() { return "MomentsConfig[version=" + version + ", private=redacted]"; }
    }
    public record ConfigView(String personaId, boolean enabled, int dailyLimit, String timezone,
            String quietStart, String quietEnd, String mediaPolicy, String mediaServerId, String mediaToolName,
            Map<String, Object> mediaArguments, boolean notificationsEnabled, long version, long nextPublishAt,
            long lastPublishedAt, int publishedToday, String lastOutcome, String errorMessage, String mediaStatus) {
        @Override public String toString() { return "MomentsConfigView[version=" + version + ", private=redacted]"; }
    }
    public record MediaPacks(String image, String sticker) { }
    public record PersonaContext(String personaId, List<ContextMessage> context, MediaPacks mediaPacks) {
        public PersonaContext(String personaId, List<ContextMessage> context) {this(personaId,context,null);}
        @Override public String toString() { return "PersonaContext[private=redacted]"; }
    }
    public record SyncRequest(String timezone, List<PersonaContext> personas) {
        @Override public String toString() { return "MomentsSync[private=redacted]"; }
    }
    public record Media(String type, String url, String mimeType, String alt) {
        @Override public String toString() { return "MomentMedia[type=" + type + ", resource=redacted]"; }
    }
    public record LikeView(String author,String personaId,String senderName,String avatar) { }
    public record CommentView(String id, String author, String content, long createdAt, String replyTo,
            String personaId,String senderName,String avatar,String targetPersonaId) {
        public CommentView(String id,String author,String content,long createdAt,String replyTo,String personaId,String senderName,String avatar){this(id,author,content,createdAt,replyTo,personaId,senderName,avatar,null);}
        public CommentView(String id,String author,String content,long createdAt,String replyTo){this(id,author,content,createdAt,replyTo,null,"","");}
        @Override public String toString() { return "MomentComment[id=" + id + ", private=redacted]"; }
    }
    public record PostView(String id, String personaId, String senderName, String avatar, String content,
            List<Media> media, long createdAt, boolean liked, int likeCount, List<CommentView> comments,
            int commentCount, Long readAt, String mediaStatus, String mediaError, String replyError,
            String author,long version,long updatedAt,List<LikeView> likes,long revision) {
        public PostView(String id,String personaId,String senderName,String avatar,String content,List<Media> media,long createdAt,
                boolean liked,int likeCount,List<CommentView> comments,int commentCount,Long readAt,String mediaStatus,String mediaError,String replyError){
            this(id,personaId,senderName,avatar,content,media,createdAt,liked,likeCount,comments,commentCount,readAt,mediaStatus,mediaError,replyError,
                    "ai",1,createdAt,List.of(),1);
        }
        @Override public String toString() { return "MomentPost[id=" + id + ", private=redacted]"; }
    }
    public record Page(List<PostView> items, String nextCursor) { }
    public record FeedSync(List<PostView> items,String nextCursor,List<PostView> updated,List<String> deletedIds) { }
    public record ChatContextMedia(String type,String mimeType,String alt) {
        @Override public String toString(){return "MomentChatMedia[private=redacted]";}
    }
    public record ChatContextLike(String author,String personaId,String senderName) {
        @Override public String toString(){return "MomentChatLike[private=redacted]";}
    }
    public record ChatContextComment(String id,String author,String content,long createdAt,String replyTo,
            String personaId,String senderName) {
        @Override public String toString(){return "MomentChatComment[private=redacted]";}
    }
    public record ChatContextPost(String id,String personaId,String author,String senderName,String content,
            long createdAt,long updatedAt,List<ChatContextComment> comments,int commentCount,boolean liked,
            int likeCount,List<ChatContextLike> likes,List<ChatContextMedia> media) {
        @Override public String toString(){return "MomentChatPost[id="+id+", private=redacted]";}
    }
    public record ChatContextPage(List<ChatContextPost> items) { }
    public record Stats(long postCount, long imageCount, long commentCount) { }
    public record PublishResult(ConfigView config, PostView post) { }
    public record LikeRequest(Boolean liked) { }
    public record CommentRequest(String content, String clientRequestId, String replyTo, String targetPersonaId) {
        public CommentRequest(String content,String clientRequestId){this(content,clientRequestId,null,null);}
        @Override public String toString() { return "MomentCommentRequest[private=redacted]"; }
    }
    public record PostRequest(String content,List<Media> media,String clientRequestId) {
        @Override public String toString(){return "MomentPostRequest[private=redacted]";}
    }
    public record EditPostRequest(String content,List<Media> media,Long version,String clientRequestId) {
        @Override public String toString(){return "MomentEditRequest[private=redacted]";}
    }
    public record NotificationView(String id, String postId, String personaId, String senderName, String avatar,
            String content, long createdAt, Long readAt, boolean notificationsEnabled) {
        @Override public String toString() { return "MomentNotification[id=" + id + ", private=redacted]"; }
    }
    record PolicyPayload(ConfigRequest config, List<ContextMessage> context) {
        @Override public String toString() { return "MomentPolicyPayload[private=redacted]"; }
    }
    record Comment(String id, String author, String content, long createdAt, String replyTo, String requestId,
            String personaId,String senderName,String avatar,String targetPersonaId) {
        Comment(String id,String author,String content,long createdAt,String replyTo,String requestId,String personaId,String senderName,String avatar){this(id,author,content,createdAt,replyTo,requestId,personaId,senderName,avatar,null);}
        Comment(String id,String author,String content,long createdAt,String replyTo,String requestId){this(id,author,content,createdAt,replyTo,requestId,null,"","");}
        CommentView view() { return new CommentView(id, author, content, createdAt, replyTo,personaId,senderName,avatar,targetPersonaId); }
        @Override public String toString() { return "StoredMomentComment[private=redacted]"; }
    }
    record PostPayload(String senderName, String avatar, String content, List<Media> media,
            List<Comment> comments, String mediaStatus, String mediaError, String replyError,List<LikeView> likes) {
        PostPayload(String senderName,String avatar,String content,List<Media> media,List<Comment> comments,String mediaStatus,String mediaError,String replyError){
            this(senderName,avatar,content,media,comments,mediaStatus,mediaError,replyError,List.of());
        }
        PostPayload { likes=likes==null?List.of():List.copyOf(likes); }
        @Override public String toString() { return "MomentPostPayload[private=redacted]"; }
        PostPayload comments(List<Comment> values, String error) {
            return new PostPayload(senderName, avatar, content, media, values, mediaStatus, mediaError, error,likes);
        }
        PostPayload interaction(List<Comment> values,List<LikeView> reactions){return new PostPayload(senderName,avatar,content,media,values,mediaStatus,mediaError,"",reactions);}
    }
}
