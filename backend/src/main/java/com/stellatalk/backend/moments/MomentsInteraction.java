package com.stellatalk.backend.moments;

/** Contains identifiers and retry state only; private content remains in encrypted posts/vault records. */
final class MomentsInteraction {
    final String owner, id, postId, personaId, commentId, kind;
    final long bodyVersion, createdAt;
    String state = "pending", leaseId;
    int attempts;
    long nextAttemptAt, leaseUntil;
    MomentsInteraction(String owner,String id,String postId,String personaId,String commentId,String kind,
            long bodyVersion,long createdAt,long nextAttemptAt) {
        this.owner=owner;this.id=id;this.postId=postId;this.personaId=personaId;this.commentId=commentId;
        this.kind=kind;this.bodyVersion=bodyVersion;this.createdAt=createdAt;this.nextAttemptAt=nextAttemptAt;
    }
    @Override public String toString(){return "MomentInteraction[id="+id+", state="+state+", private=redacted]";}
}
