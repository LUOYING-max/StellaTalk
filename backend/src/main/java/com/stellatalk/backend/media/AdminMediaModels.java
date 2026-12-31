package com.stellatalk.backend.media;

import java.time.Instant;
import java.util.List;

public final class AdminMediaModels {
    private AdminMediaModels() { }
    public record SaveRequest(String packId, String kind, String name, String category, List<String> tags,
                              String dataUrl, Long revision) {
        @Override public String toString() { return "SaveRequest[packId=" + packId + ", media=[REDACTED]]"; }
    }
    public record RevisionRequest(Long revision) { }
    public record Item(String id, String packId, String kind, String name, String category, List<String> tags,
                       String status, long revision, String mimeType, int byteSize, int width, int height,
                       String sha256, Instant createdAt, Instant updatedAt, String url) { }
    public record Page(List<Item> items, long total, int page, int size) { }
    public record Content(byte[] bytes, String mimeType, String sha256) { }
}
