package com.stellatalk.backend.announcement;

import java.time.Instant;
import java.util.List;

public final class AnnouncementModels {
    private AnnouncementModels() { }

    public record SaveRequest(String title, String content, String level, String actionLabel, String actionUrl,
            boolean dailyReminder, boolean sponsorship) {
        public SaveRequest(String title, String content, String level, String actionLabel, String actionUrl) {
            this(title, content, level, actionLabel, actionUrl, false, false);
        }
    }
    public record ReadRequest(Long publicationVersion) { }
    public record Announcement(String id, String title, String content, String level, String actionLabel,
            String actionUrl, Instant publishedAt, Instant readAt, long publicationVersion,
            boolean dailyReminder, boolean sponsorship) {
        public Announcement(String id, String title, String content, String level, String actionLabel,
                String actionUrl, Instant publishedAt, Instant readAt, long publicationVersion) {
            this(id, title, content, level, actionLabel, actionUrl, publishedAt, readAt, publicationVersion, false, false);
        }
    }
    public record AnnouncementPage(List<Announcement> items, long total, int page, int size, int totalPages,
            long unreadCount, Announcement dailyAnnouncement) {
        public AnnouncementPage(List<Announcement> items, long total, int page, int size, int totalPages,
                long unreadCount) {
            this(items, total, page, size, totalPages, unreadCount, null);
        }
    }
    public record AdminAnnouncement(String id, String title, String content, String level, String actionLabel,
            String actionUrl, boolean published, Instant publishedAt, Instant createdAt, Instant updatedAt,
            boolean dailyReminder, boolean sponsorship) {
        public AdminAnnouncement(String id, String title, String content, String level, String actionLabel,
                String actionUrl, boolean published, Instant publishedAt, Instant createdAt, Instant updatedAt) {
            this(id, title, content, level, actionLabel, actionUrl, published, publishedAt, createdAt, updatedAt, false, false);
        }
    }
    public record AdminPage(List<AdminAnnouncement> items, long total, int page, int size, int totalPages) { }
}
