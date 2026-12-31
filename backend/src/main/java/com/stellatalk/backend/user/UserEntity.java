package com.stellatalk.backend.user;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "users")
public class UserEntity {
    @Id
    @Column(length = 36)
    private String id;

    @Column(nullable = false, length = 32)
    private String username;

    @Column(name = "username_normalized", nullable = false, length = 32)
    private String usernameNormalized;

    @Column(nullable = false, length = 254)
    private String email;

    @Column(name = "email_normalized", nullable = false, length = 254)
    private String emailNormalized;

    @Column(name = "password_hash", nullable = false, length = 100)
    private String passwordHash;

    @Column(name = "email_verified_at")
    private Instant emailVerifiedAt;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected UserEntity() {
    }

    public UserEntity(String id, String username, String usernameNormalized, String email,
            String emailNormalized, String passwordHash, Instant now) {
        this.id = id;
        this.username = username;
        this.usernameNormalized = usernameNormalized;
        this.email = email;
        this.emailNormalized = emailNormalized;
        this.passwordHash = passwordHash;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public String getId() { return id; }
    public String getUsername() { return username; }
    public String getEmail() { return email; }
    public String getEmailNormalized() { return emailNormalized; }
    public String getPasswordHash() { return passwordHash; }
    public Instant getEmailVerifiedAt() { return emailVerifiedAt; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public boolean isEmailVerified() { return emailVerifiedAt != null; }

    public void verifyEmail(Instant now) {
        if (emailVerifiedAt == null) emailVerifiedAt = now;
        updatedAt = now;
    }

    /**
     * A successful email reset proves control of the mailbox, so it also completes
     * verification for accounts that registered but had not verified yet.
     */
    public void resetPassword(String passwordHash, Instant now) {
        this.passwordHash = passwordHash;
        verifyEmail(now);
    }
}
