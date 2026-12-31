package com.stellatalk.app;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/** Imports only explicitly shared content URIs; no gallery or other-app storage permission. */
@CapacitorPlugin(name = "SharedImages")
public class SharedImagesPlugin extends Plugin {
    static final int MAX_IMAGES = 9;
    static final int MAX_IMAGE_BYTES = 10 * 1024 * 1024;
    static final int MAX_BATCH_BYTES = 30 * 1024 * 1024;
    private static final String HANDLED = "com.stellatalk.sharedImagesHandled";
    // Process-local queue survives Activity recreation, and is consumed atomically once.
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor();
    private static final AtomicInteger IN_FLIGHT = new AtomicInteger();
    private static final List<JSObject> IMAGES = new ArrayList<>();
    private static final List<String> ERRORS = new ArrayList<>();
    private static int queuedBytes;

    @Override
    public void load() {
        if (getActivity() != null) receiveSafely(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        receiveSafely(intent);
    }

    private void receiveSafely(Intent intent) {
        try {
            receive(intent);
        } catch (RuntimeException invalid) {
            // Even reading our handled flag can unparcel a malformed foreign Bundle.
            // Drop it without inspecting its contents so sharing cannot break app startup.
            if (intent != null) {
                intent.replaceExtras((android.os.Bundle) null);
                intent.setClipData(null);
            }
            WORKER.execute(() -> {
                report("无法读取共享图片，请在原应用保存图片后重新导入。");
                announce();
            });
        }
    }

    private void report(String message) {
        if (ERRORS.size() < 20) ERRORS.add(message);
    }

    private void receive(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
        String type = intent.getType();
        if (type == null || !type.startsWith("image/")) return;
        if (intent.getBooleanExtra(HANDLED, false)) return;
        intent.putExtra(HANDLED, true);
        LinkedHashSet<Uri> sources = new LinkedHashSet<>();
        try {
            if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
                ArrayList<Uri> streams = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (streams != null) for (int i = 0; i < Math.min(streams.size(), MAX_IMAGES + 1); i++) {
                    Object item = streams.get(i);
                    if (item instanceof Uri) sources.add((Uri) item);
                }
            } else {
                Object stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (stream instanceof Uri) sources.add((Uri) stream);
            }
            ClipData clip = intent.getClipData();
            if (clip != null) for (int i = 0; i < Math.min(clip.getItemCount(), MAX_IMAGES + 1); i++) {
                Uri uri = clip.getItemAt(i).getUri();
                if (uri != null) sources.add(uri);
            }
        } catch (RuntimeException invalid) {
            // Malformed external parcelables never prevent the app from opening.
        }
        // The Activity no longer keeps foreign URIs; no persistable grant is requested.
        intent.removeExtra(Intent.EXTRA_STREAM);
        intent.setClipData(null);
        List<Uri> uris = new ArrayList<>(sources);
        if (IN_FLIGHT.incrementAndGet() > 3) {
            IN_FLIGHT.decrementAndGet();
            WORKER.execute(() -> {
                report("图片分享过于频繁，请稍后重试。");
                for (Uri uri : uris) release(uri);
                announce();
            });
            return;
        }
        WORKER.execute(() -> {
            try {
                if (uris.isEmpty()) report("未收到图片文件，请先在原应用保存图片，再从相册导入。");
                if (uris.size() > MAX_IMAGES) report("一次最多导入 9 张图片，超出的图片已跳过。");
                for (int i = 0; i < Math.min(uris.size(), MAX_IMAGES); i++) {
                    Uri uri = uris.get(i);
                    try {
                        if (!"content".equals(uri.getScheme())) throw new IllegalArgumentException("unsupported URI");
                        if (IMAGES.size() >= MAX_IMAGES) {
                            report("待导入图片最多保留 9 张，请处理后重新分享。");
                            continue;
                        }
                        readImage(uri, i + 1);
                    } catch (Exception invalid) {
                        report("第 " + (i + 1) + " 张图片无法读取，或格式/大小不支持（单张最多 10 MB）。");
                    } finally {
                        release(uri);
                    }
                }
                // Discarded URIs are not retained either.
                for (int i = MAX_IMAGES; i < uris.size(); i++) release(uris.get(i));
            } finally {
                IN_FLIGHT.decrementAndGet();
                announce();
            }
        });
    }

    private void readImage(Uri uri, int index) throws Exception {
        ContentResolver resolver = getContext().getContentResolver();
        String name = "共享图片-" + index;
        long declaredSize = -1;
        try (Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int sizeColumn = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (sizeColumn >= 0 && !cursor.isNull(sizeColumn)) declaredSize = cursor.getLong(sizeColumn);
                int nameColumn = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (nameColumn >= 0 && !cursor.isNull(nameColumn)) name = cursor.getString(nameColumn);
            }
        } catch (RuntimeException unavailableMetadata) {
            // Some share providers expose a readable stream without OpenableColumns metadata.
        }
        if (declaredSize > MAX_IMAGE_BYTES) throw new IllegalArgumentException("oversize");
        byte[] bytes;
        try (InputStream input = resolver.openInputStream(uri)) {
            if (input == null) throw new IllegalArgumentException("missing stream");
            bytes = readLimited(input, MAX_IMAGE_BYTES);
        }
        String mime = imageMime(bytes);
        if (mime == null) throw new IllegalArgumentException("unsupported image");
        if (queuedBytes + bytes.length > MAX_BATCH_BYTES) {
            report("共享图片合计不能超过 30 MB，部分图片已跳过。");
            return;
        }
        name = name == null ? "共享图片-" + index : name.replaceAll("[\\\\/\\p{Cntrl}]", "_");
        if (name.length() > 255) name = name.substring(0, 255);
        if (name.trim().isEmpty()) name = "共享图片-" + index;
        IMAGES.add(new JSObject().put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
            .put("mimeType", mime).put("name", name));
        queuedBytes += bytes.length;
    }

    static byte[] readLimited(InputStream input, int limit) throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[16384];
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (Thread.currentThread().isInterrupted() || output.size() + count > limit)
                throw new IllegalArgumentException("oversize");
            output.write(buffer, 0, count);
        }
        return output.toByteArray();
    }

    /** Trust the file header, rather than a foreign app's declared MIME type. */
    static String imageMime(byte[] bytes) {
        if (bytes.length >= 8 && bytes[0] == (byte) 137 && bytes[1] == 80 && bytes[2] == 78 && bytes[3] == 71
            && bytes[4] == 13 && bytes[5] == 10 && bytes[6] == 26 && bytes[7] == 10) return "image/png";
        if (bytes.length >= 3 && bytes[0] == (byte) 255 && bytes[1] == (byte) 216 && bytes[2] == (byte) 255) return "image/jpeg";
        if (bytes.length >= 6 && bytes[0] == 'G' && bytes[1] == 'I' && bytes[2] == 'F'
            && bytes[3] == '8' && (bytes[4] == '7' || bytes[4] == '9') && bytes[5] == 'a') return "image/gif";
        if (bytes.length >= 12 && bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
            && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P') return "image/webp";
        return null;
    }

    private void release(Uri uri) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                getContext().revokeUriPermission(getContext().getPackageName(), uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            else getContext().revokeUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (RuntimeException ignored) {
            // The sender may own the temporary grant. Streams are already closed and no URI is saved.
        }
    }

    private void announce() {
        if (getActivity() != null) getActivity().runOnUiThread(() ->
            notifyListeners("sharedImagesReceived", new JSObject(), false));
    }

    @PluginMethod
    public void consumeSharedImages(PluginCall call) {
        // Runs after any URI reads already queued, including the cold-start Intent.
        WORKER.execute(() -> {
            JSArray images = new JSArray();
            JSArray errors = new JSArray();
            for (JSObject image : IMAGES) images.put(image);
            for (String error : ERRORS) errors.put(error);
            IMAGES.clear();
            ERRORS.clear();
            queuedBytes = 0;
            call.resolve(new JSObject().put("images", images).put("errors", errors));
        });
    }
}
