package com.stellatalk.backend.user;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "user_profiles")
public class UserProfileEntity {
    @Id
    @Column(name = "user_id", length = 36)
    private String userId;

    @Column(name = "display_name", nullable = false, length = 40)
    private String displayName;

    @Column(columnDefinition = "MEDIUMTEXT")
    private String avatar;

    @Column(columnDefinition = "MEDIUMTEXT")
    private String cover;

    @Column(nullable = false, length = 500)
    private String bio;

    @Column(nullable = false, length = 35)
    private String locale;

    @Column(name = "time_zone", nullable = false, length = 64)
    private String timeZone;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected UserProfileEntity() {
    }

    public UserProfileEntity(String userId, String displayName, Instant now) {
        this.userId = userId;
        this.displayName = displayName;
        this.bio = "";
        this.locale = "zh-CN";
        this.timeZone = "Asia/Shanghai";
        this.createdAt = now;
        this.updatedAt = now;
    }

    public String getUserId() { return userId; }
    public String getDisplayName() { return displayName; }
    public String getAvatar() { return avatar; }
    public String getCover() { return cover; }
    public String getBio() { return bio; }
    public String getLocale() { return locale; }
    public String getTimeZone() { return timeZone; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }

    public void update(String displayName, String avatar, String cover, String bio, String locale,
            String timeZone, Instant now) {
        this.displayName = displayName;
        this.avatar = avatar;
        this.cover = cover;
        this.bio = bio;
        this.locale = locale;
        this.timeZone = timeZone;
        this.updatedAt = now;
    }
}
