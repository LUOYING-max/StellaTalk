package com.stellatalk.backend.companion;

import java.io.Serializable;
import java.util.Objects;

public class UserCompanionProfileId implements Serializable {
    private String ownerId;
    private String companionId;

    public UserCompanionProfileId() { }

    public UserCompanionProfileId(String ownerId, String companionId) {
        this.ownerId = ownerId;
        this.companionId = companionId;
    }

    @Override
    public boolean equals(Object other) {
        if (this == other) return true;
        if (!(other instanceof UserCompanionProfileId id)) return false;
        return Objects.equals(ownerId, id.ownerId) && Objects.equals(companionId, id.companionId);
    }

    @Override
    public int hashCode() { return Objects.hash(ownerId, companionId); }
}
