package com.stellatalk.backend.vault;

import java.io.Serializable;
import java.util.Objects;

public class VaultEntryId implements Serializable {
    private String ownerId;
    private String kind;
    private String entryId;

    public VaultEntryId() { }
    public VaultEntryId(String ownerId, String kind, String entryId) {
        this.ownerId = ownerId;
        this.kind = kind;
        this.entryId = entryId;
    }
    @Override public boolean equals(Object other) {
        if (!(other instanceof VaultEntryId id)) return false;
        return Objects.equals(ownerId, id.ownerId) && Objects.equals(kind, id.kind) && Objects.equals(entryId, id.entryId);
    }
    @Override public int hashCode() { return Objects.hash(ownerId, kind, entryId); }
}
