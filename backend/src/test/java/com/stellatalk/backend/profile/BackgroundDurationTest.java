package com.stellatalk.backend.profile;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

class BackgroundDurationTest {
    @ParameterizedTest(name = "{0}: exactly ten seconds accepted, longer rejected")
    @MethodSource("boundaryMedia")
    void validatesSingleLoopAtTenSeconds(String mime, byte[] boundary, byte[] overLimit) {
        assertTrue(valid(mime, boundary));
        assertFalse(valid(mime, overLimit));
    }

    static Stream<Arguments> boundaryMedia() {
        return Stream.of(
                Arguments.of("image/gif", gif(1000, 1), gif(1001, 1)),
                Arguments.of("image/png", apng(1000, 100, 1, 1), apng(1001, 100, 1, 1)),
                Arguments.of("image/webp", webp(10_000, 1), webp(10_001, 1)),
                Arguments.of("video/mp4", mp4(0, 1000, 10_000), mp4(0, 1000, 10_001)),
                Arguments.of("video/mp4", mp4(1, 1000, 10_000), mp4(1, 1000, 10_001)),
                Arguments.of("video/webm", webm(10_000, 1_000_000, false, false), webm(10_001, 1_000_000, false, false)),
                Arguments.of("video/webm", webm(5000, 2_000_000, true, true), webm(5001, 2_000_000, true, true)));
    }

    @Test void countsOneLoopRatherThanInfiniteRepeatCountAndClampsShortFrames() {
        assertTrue(valid("image/gif", gif(0, 100)));
        assertFalse(valid("image/gif", gif(1, 101)));
        assertTrue(valid("image/webp", webp(1, 100)));
        assertFalse(valid("image/webp", webp(1, 101)));
        assertTrue(valid("image/png", apng(0, 100, 1000, 1000)));
        assertFalse(valid("image/png", apng(0, 100, 1001, 1001)));
        assertTrue(valid("image/png", apng(1000, 0, 1, 1)));
        assertTrue(valid("image/gif", gif(40, 25)));
        assertTrue(valid("image/webp", webp(400, 25)));
        assertTrue(valid("image/png", apng(2, 5, 25, 25)));
    }

    @Test void rejectsDynamicHeadersWithoutReadableDurationAndTruncatedContainers() {
        assertFalse(valid("image/gif", ascii("GIF89a0000000000")));
        assertFalse(valid("video/mp4", box("ftyp", ascii("isom0000"))));
        assertFalse(valid("video/webm", concat(webmHeader(), element("18538067", element("1549a966", new byte[0])))));
        assertFalse(valid("image/png", apng(100, 100, 0, 1)));
        assertFalse(valid("image/png", apng(100, 100, 1, 2)));
        assertFalse(valid("image/webp", webp(100, 0)));
        for (Arguments sample : boundaryMedia().toList()) {
            Object[] values = sample.get();
            byte[] bytes = (byte[]) values[1];
            assertFalse(valid((String) values[0], Arrays.copyOf(bytes, bytes.length - 5)));
        }
    }

    @Test void rejectsNonFiniteNonPositiveAndUnknownVideoDurations() {
        for (double duration : new double[] {Double.NaN, Double.POSITIVE_INFINITY, -1, 0})
            assertFalse(valid("video/webm", webm(duration, 1_000_000, false, false)));
        assertFalse(valid("video/webm", webm(1, 0, true, false)));
        assertFalse(valid("video/mp4", mp4(0, 0, 1000)));
        assertFalse(valid("video/mp4", mp4(0, 0xffffffffL, 0xffffffffL)));
        assertFalse(valid("video/mp4", mp4(1, 1000, -1)));
        assertFalse(valid("video/mp4", mp4(0, 1000, 0)));
    }

    @Test void rejectsNestedContainersAndMalformedSizesWithoutRecursingIndefinitely() {
        byte[] nested = box("mvhd", new byte[24]);
        for (int index = 0; index < 100; index++) nested = box("moov", nested);
        assertFalse(valid("video/mp4", concat(box("ftyp", ascii("isom0000")), nested)));
        nested = element("1549a966", new byte[0]);
        for (int index = 0; index < 100; index++) nested = element("18538067", nested);
        assertFalse(valid("video/webm", concat(webmHeader(), nested)));
        byte[] malformed = mp4(0, 1000, 1000);
        ByteBuffer.wrap(malformed).putInt(Integer.MAX_VALUE);
        assertFalse(valid("video/mp4", malformed));
        byte[] missingAnimation = riff(concat(chunk("VP8X", new byte[] {2, 0, 0, 0, 0, 0, 0, 0, 0, 0}), chunk("JUNK", new byte[0])));
        assertFalse(valid("image/webp", missingAnimation));
    }

    @Test void acceptsAnUnknownSizedWebmSegmentWithFiniteInfoDuration() {
        byte[] info = element("1549a966", element("4489", ByteBuffer.allocate(8).putDouble(10_000).array()));
        assertTrue(valid("video/webm", concat(webmHeader(), hex("18538067ff"), info)));
    }

    private static boolean valid(String mime, byte[] bytes) {
        return CoverValidator.isValid("data:" + mime + ";base64," + Base64.getEncoder().encodeToString(bytes));
    }

    private static byte[] gif(int delay, int frames) {
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        data.writeBytes(ascii("GIF89a"));
        data.writeBytes(hex("01000100800000000000ffffff"));
        // Infinite animation repeat count is independent of its single-loop duration.
        data.writeBytes(hex("21ff0b4e45545343415045322e300301000000"));
        for (int index = 0; index < frames; index++) {
            data.writeBytes(new byte[] {0x21, (byte) 0xf9, 4, 0, (byte) delay, (byte) (delay >> 8), 0, 0});
            data.writeBytes(hex("2c0000000001000100000202440100"));
        }
        data.write(0x3b);
        return data.toByteArray();
    }

    private static byte[] apng(int numerator, int denominator, int frames, int expectedFrames) {
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        data.writeBytes(hex("89504e470d0a1a0a"));
        data.writeBytes(pngChunk("IHDR", ByteBuffer.allocate(13).putInt(1).putInt(1).put((byte) 8).putInt(0).array()));
        data.writeBytes(pngChunk("acTL", ByteBuffer.allocate(8).putInt(expectedFrames).putInt(0).array()));
        for (int index = 0; index < frames; index++) {
            byte[] control = ByteBuffer.allocate(26).putInt(index).putInt(1).putInt(1).putInt(0).putInt(0)
                    .putShort((short) numerator).putShort((short) denominator).putShort((short) 0).array();
            data.writeBytes(pngChunk("fcTL", control));
            data.writeBytes(pngChunk(index == 0 ? "IDAT" : "fdAT", new byte[4]));
        }
        data.writeBytes(pngChunk("IEND", new byte[0]));
        return data.toByteArray();
    }

    private static byte[] webp(int milliseconds, int frames) {
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        data.writeBytes(chunk("VP8X", new byte[] {2, 0, 0, 0, 0, 0, 0, 0, 0, 0}));
        data.writeBytes(chunk("ANIM", new byte[6]));
        for (int index = 0; index < frames; index++) {
            byte[] frame = new byte[16];
            frame[12] = (byte) milliseconds;
            frame[13] = (byte) (milliseconds >> 8);
            frame[14] = (byte) (milliseconds >> 16);
            data.writeBytes(chunk("ANMF", frame));
        }
        return riff(data.toByteArray());
    }

    private static byte[] riff(byte[] chunks) {
        return concat(ascii("RIFF"), ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(chunks.length + 4).array(), ascii("WEBP"), chunks);
    }

    private static byte[] mp4(int version, long scale, long duration) {
        ByteBuffer data = ByteBuffer.allocate(version == 1 ? 32 : 24);
        data.put((byte) version).put(new byte[version == 1 ? 19 : 11]).putInt((int) scale);
        if (version == 1) data.putLong(duration); else data.putInt((int) duration);
        return concat(box("ftyp", ascii("isom0000")), box("moov", box("mvhd", data.array())));
    }

    private static byte[] webm(double duration, int scale, boolean scaleAfter, boolean float32) {
        byte[] timeScale = element("2ad7b1", ByteBuffer.allocate(4).putInt(scale).array());
        byte[] time = element("4489", float32 ? ByteBuffer.allocate(4).putFloat((float) duration).array() : ByteBuffer.allocate(8).putDouble(duration).array());
        return concat(webmHeader(), element("18538067", element("1549a966", scaleAfter ? concat(time, timeScale) : concat(timeScale, time))));
    }

    private static byte[] webmHeader() {
        return element("1a45dfa3", element("4282", ascii("webm")));
    }

    private static byte[] box(String type, byte[] data) {
        return concat(ByteBuffer.allocate(4).putInt(data.length + 8).array(), ascii(type), data);
    }

    private static byte[] pngChunk(String type, byte[] data) {
        return concat(ByteBuffer.allocate(4).putInt(data.length).array(), ascii(type), data, new byte[4]);
    }

    private static byte[] chunk(String type, byte[] data) {
        return concat(ascii(type), ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(data.length).array(), data, new byte[data.length % 2]);
    }

    private static byte[] element(String id, byte[] data) {
        int length = data.length < 127 ? 1 : data.length < 16_383 ? 2 : 3;
        int size = data.length | 1 << (7 * length);
        byte[] encoded = new byte[length];
        for (int index = 0; index < length; index++) encoded[index] = (byte) (size >> (8 * (length - index - 1)));
        return concat(hex(id), encoded, data);
    }

    private static byte[] ascii(String text) { return text.getBytes(StandardCharsets.ISO_8859_1); }
    private static byte[] hex(String text) { return HexFormat.of().parseHex(text); }
    private static byte[] concat(byte[]... arrays) {
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        for (byte[] array : arrays) data.writeBytes(array);
        return data.toByteArray();
    }
}
