package com.stellatalk.backend.profile;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;

/** Bounded container metadata parsing; repeat counts never multiply one animation loop. */
final class BackgroundDuration {
    private static final double MAX_SECONDS = 10;

    private BackgroundDuration() { }

    static boolean isAllowed(byte[] bytes, String mime) {
        try {
            Double duration = switch (mime) {
                case "image/gif" -> gif(bytes);
                case "image/png" -> png(bytes);
                case "image/webp" -> webp(bytes);
                case "video/mp4" -> mp4(bytes, 0, bytes.length, 0);
                case "video/webm" -> webm(bytes, 0, bytes.length, 0);
                default -> null;
            };
            if (duration == null) return !mime.startsWith("video/");
            return Double.isFinite(duration) && duration > 0 && duration <= MAX_SECONDS;
        } catch (IllegalArgumentException failure) {
            return false;
        }
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Unrecognized background duration");
    }

    private static void range(byte[] bytes, int offset, int length) {
        if (offset < 0 || length < 0 || offset > bytes.length - length) throw invalid();
    }

    private static long unsigned(byte[] bytes, int offset, int length, boolean littleEndian) {
        range(bytes, offset, length);
        if (length > 8) throw invalid();
        long value = 0;
        for (int index = 0; index < length; index++) {
            int next = bytes[offset + (littleEndian ? length - index - 1 : index)] & 0xff;
            if (value > (Long.MAX_VALUE - next) / 256) throw invalid();
            value = value * 256 + next;
        }
        return value;
    }

    private static String text(byte[] bytes, int offset, int length) {
        range(bytes, offset, length);
        return new String(bytes, offset, length, StandardCharsets.ISO_8859_1);
    }

    private static int end(int start, long length, int limit) {
        if (start < 0 || length < 0 || start > limit || length > limit - start) throw invalid();
        return start + (int) length;
    }

    private static int skipGifBlocks(byte[] bytes, int offset) {
        while (true) {
            int size = (int) unsigned(bytes, offset++, 1, false);
            if (size == 0) return offset;
            offset = end(offset, size, bytes.length);
        }
    }

    private static double gif(byte[] bytes) {
        int offset = 13;
        int packed = (int) unsigned(bytes, 10, 1, false);
        if ((packed & 128) != 0) offset = end(offset, 3L << ((packed & 7) + 1), bytes.length);
        int frames = 0;
        long delay = 0;
        long total = 0;
        while (offset < bytes.length) {
            int type = bytes[offset++] & 0xff;
            if (type == 0x3b) {
                if (frames == 0) throw invalid();
                return total / 100.0;
            }
            if (type == 0x21) {
                int label = (int) unsigned(bytes, offset++, 1, false);
                if (label == 0xf9) {
                    if (unsigned(bytes, offset, 1, false) != 4 || unsigned(bytes, offset + 5, 1, false) != 0)
                        throw invalid();
                    delay = unsigned(bytes, offset + 2, 2, true);
                    if (delay < 2) delay = 10;
                    offset += 6;
                } else offset = skipGifBlocks(bytes, offset);
            } else if (type == 0x2c) {
                int local = (int) unsigned(bytes, offset + 8, 1, false);
                offset = end(offset, 9, bytes.length);
                if ((local & 128) != 0) offset = end(offset, 3L << ((local & 7) + 1), bytes.length);
                unsigned(bytes, offset++, 1, false);
                offset = skipGifBlocks(bytes, offset);
                total += delay > 0 ? delay : 10;
                delay = 0;
                frames++;
            } else throw invalid();
        }
        throw invalid();
    }

    private static Double png(byte[] bytes) {
        int offset = 8;
        boolean animated = false;
        boolean ended = false;
        int frames = 0;
        long expected = 0;
        double total = 0;
        double correction = 0;
        while (offset <= bytes.length - 12) {
            long size = unsigned(bytes, offset, 4, false);
            String type = text(bytes, offset + 4, 4);
            int data = offset + 8;
            offset = end(data, size + 4, bytes.length);
            if (type.equals("acTL")) {
                if (size != 8 || animated) throw invalid();
                animated = true;
                expected = unsigned(bytes, data, 4, false);
            } else if (type.equals("fcTL")) {
                if (!animated || size != 26) throw invalid();
                long denominator = unsigned(bytes, data + 22, 2, false);
                double frame = Math.max(0.01, unsigned(bytes, data + 20, 2, false) / (double) (denominator == 0 ? 100 : denominator));
                double adjusted = frame - correction;
                double sum = total + adjusted;
                correction = (sum - total) - adjusted;
                total = sum;
                frames++;
            } else if (type.equals("IEND")) {
                if (size != 0) throw invalid();
                ended = true;
                break;
            }
        }
        if (!animated) return null;
        if (!ended || frames == 0 || frames != expected) throw invalid();
        return total;
    }

    private static Double webp(byte[] bytes) {
        // Preserve the original static image signature contract and old saved covers.
        if (bytes.length == 12) return null;
        int limit = end(8, unsigned(bytes, 4, 4, true), bytes.length);
        if (limit < 12) throw invalid();
        int offset = 12;
        boolean animated = false;
        boolean animationFlag = false;
        int frames = 0;
        long total = 0;
        while (offset <= limit - 8) {
            String type = text(bytes, offset, 4);
            long size = unsigned(bytes, offset + 4, 4, true);
            int data = offset + 8;
            offset = end(data, size + size % 2, limit);
            if (type.equals("ANIM")) {
                if (size != 6 || animated) throw invalid();
                animated = true;
            } else if (type.equals("ANMF")) {
                if (size < 16) throw invalid();
                long milliseconds = unsigned(bytes, data + 12, 3, true);
                total += milliseconds <= 10 ? 100 : milliseconds;
                frames++;
            } else if (type.equals("VP8X")) {
                if (size != 10) throw invalid();
                animationFlag = (unsigned(bytes, data, 1, false) & 2) != 0;
            }
        }
        if (offset != limit) throw invalid();
        if (!animated && !animationFlag && frames == 0) return null;
        if (!animated || frames == 0) throw invalid();
        return total / 1000.0;
    }

    private static Double mp4(byte[] bytes, int start, int limit, int depth) {
        if (depth > 1) throw invalid();
        int offset = start;
        while (offset <= limit - 8) {
            long size = unsigned(bytes, offset, 4, false);
            String type = text(bytes, offset + 4, 4);
            int header = size == 1 ? 16 : 8;
            if (size == 1) size = unsigned(bytes, offset + 8, 8, false);
            if (size == 0) size = limit - offset;
            if (size < header) throw invalid();
            int next = end(offset, size, limit);
            int data = offset + header;
            if (type.equals("moov")) return mp4(bytes, data, next, depth + 1);
            if (type.equals("mvhd") && depth == 1) {
                int version = (int) unsigned(bytes, data, 1, false);
                if (version != 0 && version != 1) throw invalid();
                int time = data + (version == 1 ? 20 : 12);
                if (time > next - (version == 1 ? 12 : 8)) throw invalid();
                long scale = unsigned(bytes, time, 4, false);
                long duration = unsigned(bytes, time + 4, version == 1 ? 8 : 4, false);
                if (scale == 0 || (version == 0 && duration == 0xffffffffL)) throw invalid();
                return duration / (double) scale;
            }
            offset = next;
        }
        return null;
    }

    private record Vint(long value, int length, boolean unknown) { }

    private static Vint vint(byte[] bytes, int offset, boolean id) {
        int first = (int) unsigned(bytes, offset, 1, false);
        int mask = 128;
        int length = 1;
        while (mask != 0 && (first & mask) == 0) { length++; mask >>= 1; }
        if (mask == 0 || length > (id ? 4 : 8)) throw invalid();
        long value = id ? first : first & (mask - 1);
        boolean unknown = !id && value == mask - 1;
        for (int index = 1; index < length; index++) {
            int next = (int) unsigned(bytes, offset + index, 1, false);
            value = value * 256 + next;
            unknown &= next == 255;
        }
        return new Vint(value, length, unknown);
    }

    private static Double webm(byte[] bytes, int start, int limit, int depth) {
        if (depth > 2) throw invalid();
        int offset = start;
        long scale = 1_000_000;
        Double duration = null;
        boolean scaleSeen = false;
        while (offset < limit) {
            Vint id = vint(bytes, offset, true);
            Vint size = vint(bytes, offset + id.length(), false);
            int data = offset + id.length() + size.length();
            if (size.unknown() && id.value() != 0x18538067) throw invalid();
            int next = size.unknown() ? limit : end(data, size.value(), limit);
            if (id.value() == 0x18538067 || id.value() == 0x1549a966) {
                if ((id.value() == 0x18538067 && depth != 0) || (id.value() == 0x1549a966 && depth != 1)) throw invalid();
                Double found = webm(bytes, data, next, depth + 1);
                if (found != null) return found;
            } else if (depth == 2 && id.value() == 0x2ad7b1) {
                if (scaleSeen || next - data < 1 || next - data > 8) throw invalid();
                scale = unsigned(bytes, data, next - data, false);
                if (scale == 0) throw invalid();
                scaleSeen = true;
            } else if (depth == 2 && id.value() == 0x4489) {
                int length = next - data;
                if (duration != null || (length != 4 && length != 8)) throw invalid();
                ByteBuffer value = ByteBuffer.wrap(bytes, data, length).order(ByteOrder.BIG_ENDIAN);
                duration = length == 4 ? (double) value.getFloat() : value.getDouble();
            }
            offset = next;
        }
        return duration == null ? null : duration * scale / 1e9;
    }
}
