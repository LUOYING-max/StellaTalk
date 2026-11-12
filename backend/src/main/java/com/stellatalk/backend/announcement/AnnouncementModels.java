package com.stellatalk.backend.announcement;

import java.time.Instant;
import java.util.List;

public final class AnnouncementModels {
    private AnnouncementModels() { }

    public record SaveRequest(String title, String content, String level, String actionLabel, String actionUrl) { }
    public record ReadRequest(Long publicationVersion) { }
    public record Announcement(String id, String title, String content, String level, String actionLabel,
            String actionUrl, Instant publishedAt, Instant readAt, long publicationVersion) { }
    public record AnnouncementPage(List<Announcement> items, long total, int page, int size, int totalPages,
            long unreadCount) { }
    public record AdminAnnouncement(String id, String title, String content, String level, String actionLabel,
            String actionUrl, boolean published, Instant publishedAt, Instant createdAt, Instant updatedAt) { }
    public record AdminPage(List<AdminAnnouncement> items, long total, int page, int size, int totalPages) { }
}
