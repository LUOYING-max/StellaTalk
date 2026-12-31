package com.stellatalk.app;

import android.util.JsonReader;
import android.util.JsonToken;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Reads the existing API envelope without retaining a second copy of the inbox. */
public final class ProactiveInboxResponseReader {
    private static final long MAX_RESPONSE_BYTES = 32L * 1024 * 1024;
    private static final int MAX_ENTRIES = 100;
    private static final int MAX_DEPTH = 12;
    private static final int MAX_VALUES = 1024;
    private static final int MAX_LITERAL_CHARACTERS = 128;
    private static final int MAX_FIELD_CHARACTERS = 256 * 1024;
    private static final int MAX_ENTRY_CHARACTERS = 512 * 1024;
    // JsonReader may have read ahead into its fixed-size character buffer.
    private static final int READ_AHEAD = 1024;

    public interface Cancellation { boolean isCancelled(); }
    public interface Retain { boolean test(JSONObject value); }

    private ProactiveInboxResponseReader() { }

    public static JSONArray read(InputStream input, Cancellation cancellation) throws IOException {
        return read(input, MAX_ENTRIES, null, cancellation);
    }

    /** The caller owns the input stream. A failure never returns a partial result. */
    public static JSONArray read(InputStream input, int maxEntries, Retain retain,
            Cancellation cancellation) throws IOException {
        if (input == null || maxEntries < 1 || maxEntries > MAX_ENTRIES)
            throw new IllegalArgumentException("Invalid response reader arguments");
        BoundedReader source = new BoundedReader(new InputStreamReader(
                new BoundedInput(input, cancellation), StandardCharsets.UTF_8), cancellation);
        JsonReader reader = new JsonReader(source);
        reader.setLenient(false);
        JSONArray result = null;
        try {
            source.beginEntry();
            try { reader.beginObject(); }
            finally { source.endEntry(); }
            int fields = 0;
            while (reader.hasNext()) {
                checkCancelled(cancellation);
                if (++fields > MAX_VALUES) throw invalid();
                String name = readString(reader, true);
                if (!"data".equals(name)) {
                    // JsonReader skips scalar text without building a String. The
                    // underlying reader still enforces byte, token and depth limits.
                    reader.skipValue();
                    continue;
                }
                if (result != null) throw invalid();
                result = new JSONArray();
                source.beginEntry();
                try { reader.beginArray(); }
                finally { source.endEntry(); }
                int entries = 0;
                while (reader.hasNext()) {
                    checkCancelled(cancellation);
                    if (++entries > maxEntries) throw invalid();
                    source.beginEntry();
                    Object value;
                    try { value = value(reader, source, 0, new ValueBudget(), cancellation); }
                    finally { source.endEntry(); }
                    if (!(value instanceof JSONObject)) throw invalid();
                    JSONObject entry = (JSONObject) value;
                    if (retain == null || retain.test(entry)) result.put(entry);
                }
                reader.endArray();
            }
            reader.endObject();
            if (result == null || reader.peek() != JsonToken.END_DOCUMENT) throw invalid();
            checkCancelled(cancellation);
            return result;
        } catch (JSONException | IllegalStateException | NumberFormatException error) {
            throw new IOException("Invalid proactive response", error);
        }
    }

    private static Object value(JsonReader reader, BoundedReader source, int depth,
            ValueBudget budget, Cancellation cancellation) throws IOException, JSONException {
        checkCancelled(cancellation);
        budget.take(depth);
        switch (reader.peek()) {
            case BEGIN_OBJECT:
                JSONObject object = new JSONObject();
                reader.beginObject();
                while (reader.hasNext()) {
                    String name = readString(reader, true);
                    object.put(name, value(reader, source, depth + 1, budget, cancellation));
                }
                reader.endObject();
                return object;
            case BEGIN_ARRAY:
                JSONArray array = new JSONArray();
                reader.beginArray();
                while (reader.hasNext()) array.put(value(reader, source, depth + 1, budget, cancellation));
                reader.endArray();
                return array;
            case STRING:
                return readString(reader, false);
            case NUMBER:
                String number = readString(reader, false);
                if (number.length() > MAX_LITERAL_CHARACTERS) throw invalid();
                // Keep epoch milliseconds exact, while allowing policy decimal values.
                return new BigDecimal(number);
            case BOOLEAN:
                return reader.nextBoolean();
            case NULL:
                reader.nextNull();
                return JSONObject.NULL;
            default:
                throw invalid();
        }
    }

    private static String readString(JsonReader reader, boolean name) throws IOException {
        int limit = name ? 1024 : MAX_FIELD_CHARACTERS;
        String result = name ? reader.nextName() : reader.nextString();
        if (result.length() > limit) throw invalid();
        return result;
    }

    private static final class ValueBudget {
        private int values;
        void take(int depth) throws IOException {
            if (depth > MAX_DEPTH || ++values > MAX_VALUES) throw invalid();
        }
    }

    private static void checkCancelled(Cancellation cancellation) throws IOException {
        if (Thread.currentThread().isInterrupted() || (cancellation != null && cancellation.isCancelled()))
            throw new IOException("Proactive response cancelled");
    }

    private static IOException invalid() { return new IOException("Invalid proactive response"); }

    private static final class BoundedInput extends FilterInputStream {
        private final Cancellation cancellation;
        private long count;
        BoundedInput(InputStream input, Cancellation cancellation) { super(input); this.cancellation = cancellation; }
        @Override public int read() throws IOException {
            checkCancelled(cancellation);
            int value = in.read();
            if (value >= 0 && ++count > MAX_RESPONSE_BYTES) throw invalid();
            return value;
        }
        @Override public int read(byte[] buffer, int offset, int length) throws IOException {
            checkCancelled(cancellation);
            int allowed = (int) Math.min(length, MAX_RESPONSE_BYTES - count + 1);
            int read = in.read(buffer, offset, allowed);
            if (read > 0 && (count += read) > MAX_RESPONSE_BYTES) throw invalid();
            return read;
        }
    }

    /** Bounds allocations inside nextString(), including malformed unterminated strings. */
    private static final class BoundedReader extends Reader {
        private final Reader input;
        private final Cancellation cancellation;
        private long count, entryLimit = Long.MAX_VALUE;
        private int depth, tokenCharacters, literalCharacters;
        private boolean quoted, escaped;
        BoundedReader(Reader input, Cancellation cancellation) { this.input = input; this.cancellation = cancellation; }
        void beginEntry() { entryLimit = count + MAX_ENTRY_CHARACTERS + READ_AHEAD; }
        void endEntry() { entryLimit = Long.MAX_VALUE; }
        @Override public int read(char[] buffer, int offset, int length) throws IOException {
            checkCancelled(cancellation);
            long remaining = entryLimit - count;
            if (remaining <= 0) throw invalid();
            int read = input.read(buffer, offset, (int) Math.min(length, remaining));
            if (read > 0) {
                count += read;
                for (int index = offset; index < offset + read; index++) {
                    char character = buffer[index];
                    if (quoted) {
                        if (!escaped && character == '"') {
                            quoted = false;
                            continue;
                        }
                        if (++tokenCharacters > MAX_FIELD_CHARACTERS) throw invalid();
                        if (escaped) escaped = false;
                        else if (character == '\\') escaped = true;
                    } else if (character == '"') {
                        quoted = true;
                        tokenCharacters = 0;
                        literalCharacters = 0;
                    } else if (character == '{' || character == '[') {
                        literalCharacters = 0;
                        // Include the API envelope and data array above the entry.
                        if (++depth > MAX_DEPTH + 3) throw invalid();
                    } else if (character == '}' || character == ']') {
                        literalCharacters = 0;
                        if (--depth < 0) throw invalid();
                    } else if (character == ',' || character == ':' || character == ' '
                            || character == '\n' || character == '\r' || character == '\t') {
                        literalCharacters = 0;
                    } else if (++literalCharacters > MAX_LITERAL_CHARACTERS) {
                        throw invalid();
                    }
                }
            }
            return read;
        }
        @Override public void close() throws IOException { input.close(); }
    }
}
