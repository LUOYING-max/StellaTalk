package com.stellatalk.backend.proactive;

final class ProactiveState {
    String owner;
    String conversationId;
    long version;
    long activityRevision;
    boolean enabled;
    String ciphertext;
    long nextCheckAt;
    long lastUserMessageAt;
    long busyUntil;
    long lastSentAt;
    Integer lastRoll;
    String lastOutcome = "disabled";
    long lastCheckedAt;
    String errorMessage = "";
    String sentLocalDate = "";
    int sentToday;
    long lastManualAt;
    String leaseId;
    long leaseUntil;
    long updatedAt;
    // These counters are serialized only inside ciphertext, not separate database columns.
    int consecutiveMisses;
    int lastProbabilityPercent;

    ProactiveState(String owner, String conversationId) {
        this.owner = owner;
        this.conversationId = conversationId;
    }
}
