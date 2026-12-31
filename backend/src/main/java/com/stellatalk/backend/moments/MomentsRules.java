package com.stellatalk.backend.moments;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.proactive.ProactiveModels.ContextMessage;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;

final class MomentsRules {
    private MomentsRules() { }
    static void id(String value) {
        if (value == null || value.isBlank() || value.length() > 200 || value.equals(".") || value.equals("..")
                || value.codePoints().anyMatch(c -> Character.isWhitespace(c) || Character.isSpaceChar(c)
                    || Character.isISOControl(c) || Character.getType(c) == Character.FORMAT
                    || Character.getType(c) == Character.SURROGATE || "/\\%?#".indexOf(c) >= 0)) throw invalid();
    }
    static String timezone(String value) {
        try {
            if (value == null || value.length() > 100) throw invalid();
            return ZoneId.of(value).getId();
        } catch (java.time.DateTimeException exception) { throw invalid(); }
    }
    static void mediaPacks(MomentsModels.MediaPacks value) {
        if (value == null) return;
        for (String id : new String[]{value.image(),value.sticker()})
            if (id != null && !id.matches("character-[a-z0-9-]{1,64}")) throw invalid();
    }
    static MomentsModels.ConfigRequest validate(MomentsModels.ConfigRequest value) {
        if (value == null || value.version() == null || value.version() < 0 || value.version() == Long.MAX_VALUE
                || value.enabled() == null || value.dailyLimit() == null || value.dailyLimit() < 1 || value.dailyLimit() > 3
                || value.mediaPolicy() == null || !Set.of("text", "mixed", "image", "sticker").contains(value.mediaPolicy())) throw invalid();
        timezone(value.timezone());
        try {
            if (value.quietStart() == null || !value.quietStart().matches("[0-2][0-9]:[0-5][0-9]")
                    || value.quietEnd() == null || !value.quietEnd().matches("[0-2][0-9]:[0-5][0-9]")) throw invalid();
            LocalTime.parse(value.quietStart()); LocalTime.parse(value.quietEnd());
        } catch (java.time.DateTimeException exception) { throw invalid(); }
        String server = value.mediaServerId() == null ? "" : value.mediaServerId();
        String tool = value.mediaToolName() == null ? "" : value.mediaToolName();
        if (!server.isEmpty() && !server.matches("[A-Za-z0-9_-]{1,100}")) throw invalid();
        if (tool.length() > 200 || tool.codePoints().anyMatch(Character::isISOControl)) throw invalid();
        if (server.isEmpty() && !tool.isEmpty()) throw invalid();
        return new MomentsModels.ConfigRequest(value.version(), value.enabled(), value.dailyLimit(), value.timezone(),
                value.quietStart(), value.quietEnd(), value.mediaPolicy(), server, tool,
                value.mediaArguments() == null ? Map.of() : value.mediaArguments());
    }
    static MomentsModels.ConfigRequest defaults(String timezone) {
        return new MomentsModels.ConfigRequest(0L, true, 1, timezone, "23:00", "08:00", "mixed", "", "", Map.of());
    }
    static List<ContextMessage> context(List<ContextMessage> values, long now) {
        if (values == null || values.size() > 12) throw invalid();
        int length = 0;
        List<ContextMessage> clean = new ArrayList<>();
        for (ContextMessage value : values) {
            if (value == null || value.role() == null || !Set.of("user", "assistant").contains(value.role()) || value.content() == null
                    || value.content().length() > 4000 || value.content().indexOf('\0') >= 0 || value.createdAt() < 0) throw invalid();
            length += value.content().length();
            clean.add(new ContextMessage(value.role(), value.content(), Math.min(now, value.createdAt())));
        }
        if (length > 16000) throw invalid();
        return List.copyOf(clean);
    }
    static boolean quiet(MomentsModels.ConfigRequest config, long now) {
        LocalTime current = Instant.ofEpochMilli(now).atZone(ZoneId.of(config.timezone())).toLocalTime();
        return quiet(config, current);
    }
    private static boolean quiet(MomentsModels.ConfigRequest config, LocalTime time) {
        LocalTime start = LocalTime.parse(config.quietStart()), end = LocalTime.parse(config.quietEnd());
        if (start.equals(end)) return false;
        return start.isBefore(end) ? !time.isBefore(start) && time.isBefore(end) : !time.isBefore(start) || time.isBefore(end);
    }
    static String localDate(MomentsModels.ConfigRequest config, long now) {
        return Instant.ofEpochMilli(now).atZone(ZoneId.of(config.timezone())).toLocalDate().toString();
    }
    static long dayStart(MomentsModels.ConfigRequest config, long now) {
        return Instant.ofEpochMilli(now).atZone(ZoneId.of(config.timezone())).toLocalDate()
                .atStartOfDay(ZoneId.of(config.timezone())).toInstant().toEpochMilli();
    }
    static long dayEnd(MomentsModels.ConfigRequest config, long now) {
        return Instant.ofEpochMilli(now).atZone(ZoneId.of(config.timezone())).toLocalDate().plusDays(1)
                .atStartOfDay(ZoneId.of(config.timezone())).toInstant().toEpochMilli();
    }
    /** Stable per-owner/persona/day jitter spreads posts, including across independent replicas. */
    static List<Long> slots(String owner, String persona, MomentsModels.ConfigRequest config, LocalDate date) {
        List<Integer> awake = new ArrayList<>();
        for (int minute = 0; minute < 1440; minute++) if (!quiet(config, LocalTime.of(minute / 60, minute % 60))) awake.add(minute);
        List<Long> result = new ArrayList<>();
        for (int slot = 0; slot < config.dailyLimit(); slot++) {
            int lower = slot * awake.size() / config.dailyLimit();
            int upper = (slot + 1) * awake.size() / config.dailyLimit();
            long hash = hash(owner + "\0" + persona + "\0" + date + "\0" + slot);
            int minute = awake.get(lower + (int) Math.floorMod(hash, Math.max(1, upper - lower)));
            result.add(date.atTime(minute / 60, minute % 60).atZone(ZoneId.of(config.timezone())).toInstant().toEpochMilli());
        }
        return result.stream().sorted().toList();
    }
    static long nextSlot(String owner, String persona, MomentsModels.ConfigRequest config, long after) {
        LocalDate date = Instant.ofEpochMilli(after).atZone(ZoneId.of(config.timezone())).toLocalDate();
        for (int day = 0; day < 3; day++) for (long slot : slots(owner, persona, config, date.plusDays(day)))
            if (slot > after) return slot;
        return date.plusDays(3).atStartOfDay(ZoneId.of(config.timezone())).toInstant().toEpochMilli();
    }
    static long nextAwake(MomentsModels.ConfigRequest config, long at) {
        for (int minutes = 0; minutes <= 1440; minutes++) {
            long candidate = at + minutes * 60000L;
            if (!quiet(config, candidate)) return candidate;
        }
        return at + 86400000L;
    }
    static String content(String raw) {
        if (raw == null) throw generationFailed();
        String value = raw.replaceAll("[\\p{Cc}&&[^\\n\\t]]|[\\u202A-\\u202E\\u2066-\\u2069]", "").strip();
        if (value.isBlank() || value.length() > 2000 || value.startsWith("```") || value.startsWith("{\"")
                || value.matches("(?is).*https?://.*")) throw generationFailed();
        return value;
    }
    static boolean duplicate(String candidate, List<String> recent) {
        String normalized = normalize(candidate);
        if (normalized.isEmpty()) return true;
        for (String old : recent) {
            String other = normalize(old);
            if (normalized.equals(other)) return true;
            if (normalized.length() < 20 || other.length() < 20) continue;
            Set<String> a = bigrams(normalized), b = bigrams(other), intersection = new HashSet<>(a);
            intersection.retainAll(b);
            if ((double) intersection.size() / Math.max(1, Math.max(a.size(), b.size())) >= 0.88) return true;
        }
        return false;
    }
    private static String normalize(String value) { return value.replaceAll("[\\p{P}\\p{Z}\\s]", "").toLowerCase(java.util.Locale.ROOT); }
    private static Set<String> bigrams(String value) {
        Set<String> result = new HashSet<>();
        int[] points = value.codePoints().toArray();
        for (int i = 0; i + 1 < points.length; i++) result.add(new String(points, i, 2));
        return result;
    }
    private static long hash(String value) {
        try { return ByteBuffer.wrap(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))).getLong(); }
        catch (java.security.NoSuchAlgorithmException exception) { throw new IllegalStateException(exception); }
    }
    static ApiException invalid() { return new ApiException(HttpStatus.BAD_REQUEST, "MOMENTS_VALIDATION", "动态设置或内容无效，请检查频率、时区与字数。"); }
    static ApiException generationFailed() { return new ApiException(HttpStatus.BAD_GATEWAY, "MOMENTS_GENERATION_FAILED", "本次动态未生成有效内容，稍后会重试。"); }
}
