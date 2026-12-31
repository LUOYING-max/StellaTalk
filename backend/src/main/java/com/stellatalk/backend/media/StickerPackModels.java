package com.stellatalk.backend.media;

import java.time.Instant;
import java.util.List;

public final class StickerPackModels {
    private StickerPackModels() { }
    public record Input(String name, String description, Long revision) { }
    public record Upload(String clientId, String name, List<String> tags, String dataUrl, Long revision) {
        @Override public String toString() { return "Upload[image=[REDACTED]]"; }
    }
    public record Summary(String id, String name, String description, String status, long revision,
                          int itemCount, long byteSize, String coverUrl, Instant createdAt, Instant updatedAt,
                          String source) {
        public Summary(String id, String name, String description, String status, long revision,
                       int itemCount, long byteSize, String coverUrl, Instant createdAt, Instant updatedAt) {
            this(id, name, description, status, revision, itemCount, byteSize, coverUrl, createdAt, updatedAt, "uploaded");
        }
    }
    public record Item(String id, String name, List<String> tags, String mimeType, int byteSize,
                       int width, int height, String sha256, String url) { }
    public record Detail(Summary pack, List<Item> items) { }
    public record Page(List<Summary> items, long total, int page, int size) { }
}
