package com.stellatalk.backend.feedback;

import java.time.Instant;
import java.util.List;

public final class FeedbackModels {
    private FeedbackModels() { }

    public record AttachmentRequest(String dataUrl) { }
    public record MessageRequest(String clientRequestId, String body, List<AttachmentRequest> attachments) {
        public MessageRequest(String clientRequestId, String body) { this(clientRequestId, body, null); }
    }
    public record ReadRequest(Long throughSequence) { }
    public record FeedbackAttachment(String id, String kind, String mimeType, int byteSize, int width,
            int height, String sha256) { }
    public record FeedbackMessage(String id, long sequence, String senderRole, String body,
            List<FeedbackAttachment> attachments, Instant createdAt) {
        public FeedbackMessage(String id, long sequence, String senderRole, String body, Instant createdAt) {
            this(id, sequence, senderRole, body, List.of(), createdAt);
        }
        FeedbackMessage withAttachments(List<FeedbackAttachment> values) {
            return new FeedbackMessage(id, sequence, senderRole, body, values, createdAt);
        }
    }
    public record FeedbackConversationMessage(String id, long sequence, String threadId, String senderRole,
            String body, List<FeedbackAttachment> attachments, Instant createdAt) { }
    public record FeedbackConversation(List<FeedbackConversationMessage> items, long total, int page, int size,
            int totalPages, String latestThreadId, long unreadCount) { }
    public record FeedbackThread(String id, String userId, String username, String displayName, String preview,
            Instant createdAt, Instant updatedAt, String lastSenderRole, long messageCount, long unreadCount,
            boolean needsReply) { }
    public record FeedbackPage(List<FeedbackThread> items, long total, int page, int size, int totalPages,
            long unreadCount) { }
    public record FeedbackDetail(FeedbackThread thread, List<FeedbackMessage> messages, long total,
            int page, int size, int totalPages) { }
}
