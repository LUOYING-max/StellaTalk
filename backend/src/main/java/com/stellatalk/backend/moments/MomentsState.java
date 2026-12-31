package com.stellatalk.backend.moments;

final class MomentsState {
    final String owner;
    final String personaId;
    long version;
    long contextRevision;
    boolean enabled = true;
    boolean customTimezone;
    String ciphertext;
    long nextPublishAt;
    long lastPublishedAt;
    long lastManualAt;
    String leaseId;
    long leaseUntil;
    int attempts;
    String attemptDate = "";
    String lastOutcome = "scheduled";
    String errorMessage = "";
    String mediaStatus = "text_only";
    long updatedAt;
    MomentsState(String owner, String personaId) { this.owner = owner; this.personaId = personaId; }
}
