package com.stellatalk.backend.feedback;

import java.time.Instant;
import java.util.List;

public final class FeedbackModels {
    private FeedbackModels() { }

    public record MessageRequest(String clientRequestId, String body) { }
    public record ReadRequest(Long throughSequence) { }
    public record FeedbackMessage(String id, long sequence, String senderRole, String body, Instant createdAt) { }
    public record FeedbackThread(String id, String userId, String username, String displayName, String preview,
            Instant createdAt, Instant updatedAt, String lastSenderRole, long messageCount, long unreadCount,
            boolean needsReply) { }
    public record FeedbackPage(List<FeedbackThread> items, long total, int page, int size, int totalPages,
            long unreadCount) { }
    public record FeedbackDetail(FeedbackThread thread, List<FeedbackMessage> messages, long total,
            int page, int size, int totalPages) { }
}
