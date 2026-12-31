package com.stellatalk.backend.vault;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "user_vault_entries")
@IdClass(VaultEntryId.class)
public class VaultEntryEntity {
    @Id @Column(name = "owner_id", length = 36, nullable = false, updatable = false)
    private String ownerId;
    @Id @Column(length = 16, nullable = false, updatable = false)
    private String kind;
    @Id @Column(name = "entry_id", length = 200, nullable = false, updatable = false)
    private String entryId;
    @Column(nullable = false) private long version;
    @Column(nullable = false) private boolean deleted;
    @Column(columnDefinition = "LONGTEXT") private String ciphertext;
    @Column(name = "updated_at", nullable = false) private Instant updatedAt;

    protected VaultEntryEntity() { }
    public VaultEntryEntity(String ownerId, String kind, String entryId) {
        this.ownerId = ownerId;
        this.kind = kind;
        this.entryId = entryId;
    }
    public String getOwnerId() { return ownerId; }
    public String getKind() { return kind; }
    public String getEntryId() { return entryId; }
    public long getVersion() { return version; }
    public boolean isDeleted() { return deleted; }
    public String getCiphertext() { return ciphertext; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void update(String ciphertext, boolean deleted, Instant now) {
        this.version++;
        this.ciphertext = ciphertext;
        this.deleted = deleted;
        this.updatedAt = now;
    }
}
