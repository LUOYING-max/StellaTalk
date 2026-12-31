package com.stellatalk.app;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;

/** Pull-based streaming for official GLM endpoints whose chat CORS policy differs from /models. */
@CapacitorPlugin(name = "GlmHttp")
public class GlmHttpPlugin extends Plugin {
    private static final int MAX_REQUESTS = 4;
    private static final int CHUNK_BYTES = 16 * 1024;
    private static final int MAX_BYTES = 8 * 1024 * 1024;
    private static final int MAX_REQUEST_BYTES = 16 * 1024 * 1024;
    private static final class BodyTooLarge extends IllegalArgumentException {}
    private static final String NETWORK_MESSAGE = "无法连接 AI 服务，请检查网络和服务设置。";
    private static final String CANCELLED_MESSAGE = "AI 请求已停止。";

    private final Object lifecycleLock = new Object();
    private final Map<String, Session> sessions = new ConcurrentHashMap<>();
    // A cancelled socket still occupies capacity until its resources have actually closed.
    private final Semaphore capacity = new Semaphore(MAX_REQUESTS);
    private final AtomicBoolean destroyed = new AtomicBoolean();
    private final ThreadPoolExecutor io = executor(4, 8, "stellatalk-glm-io");
    // Cleanup must not wait behind blocking reads, and must never block the bridge thread.
    private final ThreadPoolExecutor cleanup = executor(2, 16, "stellatalk-glm-close");

    private static ThreadPoolExecutor executor(int threads, int queue, String prefix) {
        AtomicInteger sequence = new AtomicInteger();
        ThreadFactory factory = (task) -> {
            Thread thread = new Thread(task, prefix + "-" + sequence.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        };
        return new ThreadPoolExecutor(threads, threads, 0L, TimeUnit.MILLISECONDS,
            new ArrayBlockingQueue<>(queue), factory, new ThreadPoolExecutor.AbortPolicy());
    }

    /** Each promise is completed at most once, including cancellation during network operations. */
    private static final class Pending {
        private final AtomicReference<PluginCall> call;

        Pending(PluginCall call) { this.call = new AtomicReference<>(call); }

        void resolve(JSObject value) {
            PluginCall current = call.getAndSet(null);
            if (current != null) current.resolve(value);
        }

        void reject(String message, String code) {
            PluginCall current = call.getAndSet(null);
            if (current != null) current.reject(message, code);
        }
    }

    private static final class Session {
        final String id;
        final Pending start;
        final Semaphore capacity;
        final Object resources = new Object();
        final AtomicBoolean cancelled = new AtomicBoolean();
        final AtomicBoolean cleanupScheduled = new AtomicBoolean();
        final AtomicReference<Pending> reading = new AtomicReference<>();
        volatile HttpURLConnection connection;
        volatile InputStream input;
        volatile boolean started;
        long bytesRead;

        Session(String id, Pending start, Semaphore capacity) {
            this.id = id;
            this.start = start;
            this.capacity = capacity;
        }

        boolean attach(HttpURLConnection value) {
            synchronized (resources) {
                if (cancelled.get()) return false;
                connection = value;
                return true;
            }
        }

        boolean attach(InputStream value) {
            synchronized (resources) {
                if (cancelled.get()) return false;
                input = value;
                return true;
            }
        }

        void closeResources() {
            HttpURLConnection currentConnection;
            InputStream currentInput;
            synchronized (resources) {
                currentConnection = connection;
                currentInput = input;
                connection = null;
                input = null;
            }
            // No session lock is held while a potentially blocking read is interrupted.
            if (currentConnection != null) {
                try { currentConnection.disconnect(); }
                catch (Exception ignored) {}
            }
            if (currentInput != null) {
                try { currentInput.close(); }
                catch (Exception ignored) {}
            }
            capacity.release();
        }
    }

    private static final class Request {
        final URI uri;
        final String method;
        final Map<String, String> headers;
        final byte[] body;
        final int timeout;

        Request(URI uri, String method, Map<String, String> headers, byte[] body, int timeout) {
            this.uri = uri;
            this.method = method;
            this.headers = headers;
            this.body = body;
            this.timeout = timeout;
        }
    }

    private static String requestId(PluginCall call) {
        String id = call.getString("id");
        if (id == null || !id.matches("[A-Za-z0-9_-]{1,128}"))
            throw new IllegalArgumentException();
        return id;
    }

    private static boolean headerValue(String value, int limit) {
        if (value == null || value.length() > limit) return false;
        for (int index = 0; index < value.length(); index++) {
            char character = value.charAt(index);
            if (character < 32 || character > 126) return false;
        }
        return true;
    }

    private static Request request(PluginCall call) throws Exception {
        String raw = call.getString("url");
        if (raw == null || raw.length() > 512) throw new IllegalArgumentException();
        URI uri = new URI(raw);
        String host = uri.getHost();
        if (!"https".equalsIgnoreCase(uri.getScheme()) || host == null
            || !("open.bigmodel.cn".equalsIgnoreCase(host) || "api.z.ai".equalsIgnoreCase(host))
            || uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null
            || (uri.getPort() != -1 && uri.getPort() != 443)) throw new IllegalArgumentException();
        String path = uri.getRawPath();
        String method = call.getString("method");
        boolean chat = "/api/paas/v4/chat/completions".equals(path)
            || "/api/coding/paas/v4/chat/completions".equals(path);
        boolean models = "/api/paas/v4/models".equals(path) || "/api/coding/paas/v4/models".equals(path);
        if (!(chat && "POST".equals(method)) && !(models && "GET".equals(method)))
            throw new IllegalArgumentException();

        Map<String, String> headers = new HashMap<>();
        JSObject supplied = call.getObject("headers");
        if (supplied == null || supplied.length() > 3) throw new IllegalArgumentException();
        Iterator<String> names = supplied.keys();
        while (names.hasNext()) {
            String name = names.next();
            String normalized = name.toLowerCase(Locale.ROOT);
            Object rawValue = supplied.opt(name);
            if (!("authorization".equals(normalized) || "content-type".equals(normalized)
                || "accept".equals(normalized)) || !(rawValue instanceof String)
                || !headerValue((String) rawValue, 16384) || headers.containsKey(normalized))
                throw new IllegalArgumentException();
            headers.put(normalized, (String) rawValue);
        }
        String authorization = headers.get("authorization");
        if (authorization == null || !authorization.startsWith("Bearer ") || authorization.length() <= 7)
            throw new IllegalArgumentException();
        Object rawBody = call.getData().opt("body");
        if (rawBody != null && rawBody != JSONObject.NULL && !(rawBody instanceof String))
            throw new IllegalArgumentException();
        String text = rawBody instanceof String ? (String) rawBody : "";
        if (text.length() > MAX_REQUEST_BYTES) throw new BodyTooLarge();
        if ((models && !text.isEmpty()) || (chat && text.isEmpty()))
            throw new IllegalArgumentException();
        byte[] body = text.getBytes(StandardCharsets.UTF_8);
        if (body.length > MAX_REQUEST_BYTES) throw new BodyTooLarge();
        int timeout = 120000;
        Object rawTimeout = call.getData().opt("timeoutMs");
        if (rawTimeout != null && rawTimeout != JSONObject.NULL) {
            if (!(rawTimeout instanceof Number)) throw new IllegalArgumentException();
            double milliseconds = ((Number) rawTimeout).doubleValue();
            if (Double.isNaN(milliseconds) || Double.isInfinite(milliseconds) || milliseconds <= 0)
                throw new IllegalArgumentException();
            timeout = (int) Math.max(30000, Math.min(120000, milliseconds));
        }
        return new Request(uri, method, headers, body, timeout);
    }

    private boolean active(Session session) {
        return !destroyed.get() && !session.cancelled.get() && sessions.get(session.id) == session;
    }

    private void close(Session session) {
        if (!session.cleanupScheduled.compareAndSet(false, true)) return;
        try { cleanup.execute(session::closeResources); }
        catch (RejectedExecutionException ignored) {
            // The queue can only reject after lifecycle shutdown, when all registered sessions
            // have already been scheduled for cleanup. A late worker closes unattached resources itself.
            session.closeResources();
        }
    }

    private void terminate(Session session, String message, String code) {
        session.cancelled.set(true);
        sessions.remove(session.id, session);
        session.start.reject(message, code);
        Pending pending = session.reading.getAndSet(null);
        if (pending != null) pending.reject(message, code);
        close(session);
    }

    @PluginMethod public void start(PluginCall call) {
        final String id;
        final Request request;
        try {
            id = requestId(call);
            request = request(call);
        } catch (BodyTooLarge ignored) {
            call.reject("图片过多或请求过大，请减少附件后重试。", "GLM_BODY_TOO_LARGE");
            return;
        } catch (Exception ignored) {
            call.reject("AI 请求配置无效。", "GLM_INVALID_REQUEST");
            return;
        }
        Session session = new Session(id, new Pending(call), capacity);
        synchronized (lifecycleLock) {
            if (destroyed.get()) {
                call.reject(CANCELLED_MESSAGE, "GLM_CANCELLED");
                return;
            }
            if (sessions.containsKey(id) || !capacity.tryAcquire()) {
                call.reject("同时运行的 AI 请求过多，请稍后重试。", "GLM_BUSY");
                return;
            }
            sessions.put(id, session);
        }
        // Register first so cancel can interrupt connection setup, upload, and header waits.
        try { io.execute(() -> open(session, request)); }
        catch (RejectedExecutionException ignored) { terminate(session, NETWORK_MESSAGE, "GLM_NETWORK"); }
    }

    private static void responseHeader(HttpURLConnection connection, JSObject target, String name, int limit) {
        String value = connection.getHeaderField(name);
        if (headerValue(value, limit)) target.put(name, value);
    }

    private void open(Session session, Request request) {
        HttpURLConnection connection = null;
        InputStream input = null;
        boolean attachedConnection = false;
        boolean attachedInput = false;
        try {
            if (!active(session)) throw new IOException();
            connection = (HttpURLConnection) request.uri.toURL().openConnection();
            attachedConnection = session.attach(connection);
            if (!attachedConnection || !active(session)) throw new IOException();
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(request.timeout);
            connection.setReadTimeout(request.timeout);
            connection.setRequestMethod(request.method);
            connection.setRequestProperty("Accept-Encoding", "identity");
            for (Map.Entry<String, String> header : request.headers.entrySet())
                connection.setRequestProperty(header.getKey(), header.getValue());
            if ("POST".equals(request.method)) {
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(request.body.length);
                if (!active(session)) throw new IOException();
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(request.body);
                }
            }
            int status = connection.getResponseCode();
            if (status < 200 || status > 599 || (status >= 300 && status < 400)) throw new IOException();
            if (!active(session)) throw new IOException();
            input = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            if (input == null) input = new ByteArrayInputStream(new byte[0]);
            attachedInput = session.attach(input);
            if (!attachedInput || !active(session)) throw new IOException();
            JSObject headers = new JSObject();
            responseHeader(connection, headers, "Content-Type", 512);
            responseHeader(connection, headers, "Retry-After", 100);
            JSObject result = new JSObject();
            result.put("status", status);
            result.put("headers", headers);
            session.started = true;
            session.start.resolve(result);
        } catch (Exception ignored) {
            terminate(session, NETWORK_MESSAGE, "GLM_NETWORK");
        } finally {
            // A cancellation can race between the last state check and a platform I/O call.
            // Close local handles again so a late platform connection cannot escape cleanup.
            boolean cancelled = session.cancelled.get() || destroyed.get();
            if ((!attachedInput || cancelled) && input != null) {
                try { input.close(); }
                catch (Exception ignored) {}
            }
            if ((!attachedConnection || cancelled) && connection != null) {
                try { connection.disconnect(); }
                catch (Exception ignored) {}
            }
        }
    }

    @PluginMethod public void read(PluginCall call) {
        final String id;
        try { id = requestId(call); }
        catch (Exception ignored) { call.reject("AI 请求配置无效。", "GLM_INVALID_REQUEST"); return; }
        Session session = sessions.get(id);
        if (session == null || !active(session) || !session.started) {
            call.reject(CANCELLED_MESSAGE, "GLM_CANCELLED");
            return;
        }
        Pending pending = new Pending(call);
        if (!session.reading.compareAndSet(null, pending)) {
            call.reject("AI 响应正在读取。", "GLM_BUSY");
            return;
        }
        if (!active(session)) {
            pending.reject(CANCELLED_MESSAGE, "GLM_CANCELLED");
            session.reading.compareAndSet(pending, null);
            return;
        }
        try { io.execute(() -> readPart(session, pending)); }
        catch (RejectedExecutionException ignored) { terminate(session, NETWORK_MESSAGE, "GLM_NETWORK"); }
    }

    private void readPart(Session session, Pending pending) {
        try {
            if (!active(session)) throw new IOException();
            InputStream input = session.input;
            if (input == null) throw new IOException();
            byte[] buffer = new byte[CHUNK_BYTES];
            int count = input.read(buffer);
            if (!active(session)) throw new IOException();
            JSObject result = new JSObject();
            result.put("done", count == -1);
            if (count > 0) {
                session.bytesRead += count;
                if (session.bytesRead > MAX_BYTES) {
                    terminate(session, "AI 响应超过大小上限。", "GLM_RESPONSE_TOO_LARGE");
                    return;
                }
                result.put("data", Base64.encodeToString(buffer, 0, count, Base64.NO_WRAP));
            } else result.put("data", "");
            if (count == -1) {
                session.cancelled.set(true);
                sessions.remove(session.id, session);
                close(session);
            }
            // Release the single-reader guard before publishing the reply: the next read may
            // arrive immediately from JavaScript while this worker is still unwinding.
            session.reading.compareAndSet(pending, null);
            pending.resolve(result);
        } catch (Exception ignored) {
            terminate(session, NETWORK_MESSAGE, "GLM_NETWORK");
        } finally {
            session.reading.compareAndSet(pending, null);
        }
    }

    @PluginMethod public void cancel(PluginCall call) {
        final String id;
        try { id = requestId(call); }
        catch (Exception ignored) { call.reject("AI 请求配置无效。", "GLM_INVALID_REQUEST"); return; }
        Session session = sessions.get(id);
        if (session != null) terminate(session, CANCELLED_MESSAGE, "GLM_CANCELLED");
        call.resolve();
    }

    @Override protected void handleOnDestroy() {
        List<Session> closing;
        synchronized (lifecycleLock) {
            destroyed.set(true);
            closing = new ArrayList<>(sessions.values());
            sessions.clear();
        }
        for (Session session : closing) terminate(session, CANCELLED_MESSAGE, "GLM_CANCELLED");
        io.shutdownNow();
        // Already queued cleanup remains runnable; no bridge thread waits for network shutdown.
        cleanup.shutdown();
        super.handleOnDestroy();
    }
}
