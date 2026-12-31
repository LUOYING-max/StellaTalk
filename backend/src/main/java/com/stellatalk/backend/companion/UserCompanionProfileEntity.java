package com.stellatalk.backend.companion;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "user_companion_profiles")
@IdClass(UserCompanionProfileId.class)
public class UserCompanionProfileEntity {
    @Id
    @Column(name = "owner_id", length = 36, nullable = false, updatable = false)
    private String ownerId;

    @Id
    @Column(name = "companion_id", length = 200, nullable = false, updatable = false)
    private String companionId;

    @Column(name = "display_name", length = 100, nullable = false)
    private String displayName;

    @Column(columnDefinition = "MEDIUMTEXT")
    private String avatar;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected UserCompanionProfileEntity() { }

    public UserCompanionProfileEntity(String ownerId, String companionId, String displayName,
            String avatar, Instant now) {
        this.ownerId = ownerId;
        this.companionId = companionId;
        this.displayName = displayName;
        this.avatar = avatar;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public String getOwnerId() { return ownerId; }
    public String getCompanionId() { return companionId; }
    public String getDisplayName() { return displayName; }
    public String getAvatar() { return avatar; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }

    public void update(String displayName, String avatar, Instant now) {
        this.displayName = displayName;
        this.avatar = avatar;
        this.updatedAt = now;
    }
}
