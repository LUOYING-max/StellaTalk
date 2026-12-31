package com.stellatalk.app;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.Proxy;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;
import org.json.JSONObject;

/** Device-side DSH transport. Cookies and login tokens never pass through the cloud backend. */
@CapacitorPlugin(name = "DshHost")
public class DshHostPlugin extends Plugin {
    private final Object lifecycle = new Object();
    private final AtomicBoolean destroyed = new AtomicBoolean();
    private final Map<Call, PluginCall> requests = new ConcurrentHashMap<>();
    private final Map<String, SocketState> sockets = new ConcurrentHashMap<>();
    private final OkHttpClient client = new OkHttpClient.Builder().proxy(Proxy.NO_PROXY)
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .connectTimeout(15, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS).callTimeout(30, TimeUnit.SECONDS).build();

    private static final class SocketState {
        final String id;
        final AtomicBoolean pending = new AtomicBoolean(true);
        final PluginCall call;
        volatile WebSocket socket;
        SocketState(String id, PluginCall call) { this.id = id; this.call = call; }
        void fail() { if (pending.compareAndSet(true, false)) reject(call, "DSH_NETWORK"); }
    }

    private static String optional(PluginCall call, String name) {
        Object value = call.getData().opt(name);
        if (value == null || value == JSONObject.NULL) return null;
        if (!(value instanceof String)) throw new IllegalArgumentException();
        return (String) value;
    }

    private Request.Builder builder(PluginCall call, String path) throws Exception {
        URI base = DshHostPolicy.origin(optional(call, "baseUrl"));
        String cookie = DshHostPolicy.cookie(optional(call, "cookie"), DshHostPolicy.authenticationPath(path));
        Request.Builder builder = new Request.Builder().url(base.resolve(path).toString())
            .header("Host", DshHostPolicy.host(optional(call, "hostHeader"), base)).header("Accept", "application/json");
        if (cookie != null && !cookie.isEmpty()) builder.header("Cookie", cookie);
        return builder;
    }

    private static void reject(PluginCall call, String code) {
        call.reject("DSH_INVALID".equals(code) ? "DSH 连接请求无效。" : "DSH_TOO_LARGE".equals(code)
            ? "DSH 数据超过大小上限。" : "无法连接 DSH，请检查地址、电脑在线状态和证书。", code);
    }

    private void finish(Call request, String error, JSObject result) {
        synchronized (lifecycle) {
            PluginCall pending = requests.remove(request);
            if (pending == null) return;
            if (error != null || destroyed.get()) reject(pending, error == null ? "DSH_NETWORK" : error);
            else pending.resolve(result);
        }
    }

    @PluginMethod public void request(PluginCall call) {
        final Request value;
        try {
            String method = optional(call, "method"), path = optional(call, "path");
            if (!DshHostPolicy.requestPath(method, path)) throw new IllegalArgumentException();
            byte[] bytes = DshHostPolicy.body(method, path, optional(call, "body"));
            Request.Builder builder = builder(call, path);
            value = "POST".equals(method) ? builder.post(RequestBody.create(bytes, MediaType.get("application/json; charset=utf-8"))).build() : builder.get().build();
        } catch (Exception ignored) { reject(call, "DSH_INVALID"); return; }
        final Call network = client.newCall(value);
        synchronized (lifecycle) {
            if (destroyed.get() || requests.size() >= 4) { reject(call, "DSH_BUSY"); return; }
            requests.put(network, call);
        }
        network.enqueue(new Callback() {
            @Override public void onFailure(Call request, IOException failure) {
                finish(request, "DSH_NETWORK", null);
            }
            @Override public void onResponse(Call request, Response response) {
                try (Response result = response) {
                    ResponseBody body = result.body();
                    if (body != null && body.contentLength() > DshHostPolicy.MAX_RESPONSE) {
                        finish(request, "DSH_TOO_LARGE", null);
                        return;
                    }
                    ByteArrayOutputStream output = new ByteArrayOutputStream();
                    if (body != null) try (InputStream input = body.byteStream()) {
                        byte[] buffer = new byte[8192];
                        int count;
                        while ((count = input.read(buffer)) != -1) {
                            if (output.size() + count > DshHostPolicy.MAX_RESPONSE) {
                                finish(request, "DSH_TOO_LARGE", null);
                                return;
                            }
                            output.write(buffer, 0, count);
                        }
                    }
                    JSObject payload = new JSObject();
                    payload.put("status", result.code());
                    payload.put("body", new String(output.toByteArray(), StandardCharsets.UTF_8));
                    payload.put("setCookies", new JSArray(result.headers("Set-Cookie")));
                    finish(request, null, payload);
                } catch (Exception ignored) {
                    finish(request, "DSH_NETWORK", null);
                }
            }
        });
    }

    private void event(SocketState state, String type, String data) {
        synchronized (lifecycle) {
            if (destroyed.get() || sockets.get(state.id) != state) return;
            JSObject value = new JSObject();
            value.put("id", state.id); value.put("type", type);
            if (data != null) value.put("data", data);
            notifyListeners("socketEvent", value);
        }
    }

    @PluginMethod public void openSocket(PluginCall call) {
        final SocketState state;
        final Request request;
        try {
            String id = DshHostPolicy.socketId(optional(call, "id"));
            request = builder(call, "/api/remote.mux").build();
            state = new SocketState(id, call);
        } catch (Exception ignored) { reject(call, "DSH_INVALID"); return; }
        synchronized (lifecycle) {
            if (destroyed.get() || sockets.size() >= 4 || sockets.putIfAbsent(state.id, state) != null) {
                reject(call, "DSH_BUSY"); return;
            }
            state.socket = client.newWebSocket(request, new WebSocketListener() {
                @Override public void onOpen(WebSocket socket, Response response) {
                    synchronized (lifecycle) {
                        state.socket = socket;
                        if (destroyed.get() || sockets.get(state.id) != state) { state.fail(); socket.cancel(); return; }
                        if (state.pending.compareAndSet(true, false)) {
                            event(state, "open", null);
                            JSObject result = new JSObject(); result.put("id", state.id); state.call.resolve(result);
                        }
                    }
                }
                @Override public void onMessage(WebSocket socket, String text) {
                    if (text.getBytes(StandardCharsets.UTF_8).length > DshHostPolicy.MAX_RESPONSE) {
                        event(state, "error", null); socket.close(1009, null); return;
                    }
                    event(state, "message", text);
                }
                @Override public void onMessage(WebSocket socket, ByteString bytes) { socket.close(1003, null); }
                @Override public void onClosing(WebSocket socket, int code, String reason) { socket.close(code, null); }
                @Override public void onClosed(WebSocket socket, int code, String reason) {
                    synchronized (lifecycle) {
                        state.fail(); event(state, "closed", null); sockets.remove(state.id, state);
                    }
                }
                @Override public void onFailure(WebSocket socket, Throwable failure, Response response) {
                    synchronized (lifecycle) {
                        state.fail(); event(state, "error", null); sockets.remove(state.id, state);
                    }
                    if (response != null) response.close();
                }
            });
        }
    }

    @PluginMethod public void sendSocket(PluginCall call) {
        try {
            SocketState state = sockets.get(DshHostPolicy.socketId(optional(call, "id")));
            String data = optional(call, "data");
            if (data == null || data.getBytes(StandardCharsets.UTF_8).length > DshHostPolicy.MAX_REQUEST) { reject(call, "DSH_TOO_LARGE"); return; }
            if (destroyed.get() || state == null || state.pending.get() || state.socket == null
                || state.socket.queueSize() > DshHostPolicy.MAX_REQUEST || !state.socket.send(data)) { reject(call, "DSH_NETWORK"); return; }
            call.resolve();
        } catch (Exception ignored) { reject(call, "DSH_INVALID"); }
    }

    @PluginMethod public void closeSocket(PluginCall call) {
        try {
            SocketState state = sockets.remove(DshHostPolicy.socketId(optional(call, "id")));
            if (state != null) { state.fail(); if (state.socket != null) state.socket.cancel(); }
            call.resolve();
        } catch (Exception ignored) { reject(call, "DSH_INVALID"); }
    }

    /** Capacitor calls the no-argument overload on full page navigation via Bridge.reset(). */
    @Override public void removeAllListeners() {
        synchronized (lifecycle) {
            super.removeAllListeners();
            // Old page callback IDs must never be delivered into the next document.
            requests.forEach((network, call) -> { requests.remove(network, call); network.cancel(); });
            requests.clear();
            sockets.values().forEach(state -> {
                state.pending.set(false);
                if (state.socket != null) state.socket.cancel();
            });
            sockets.clear();
        }
    }

    @Override protected void handleOnDestroy() {
        synchronized (lifecycle) {
            destroyed.set(true);
            requests.forEach((network, call) -> {
                if (requests.remove(network, call)) reject(call, "DSH_NETWORK");
                network.cancel();
            });
            requests.clear();
            sockets.values().forEach(state -> { state.fail(); if (state.socket != null) state.socket.cancel(); });
            sockets.clear();
            client.dispatcher().cancelAll();
            client.connectionPool().evictAll();
            client.dispatcher().executorService().shutdown();
        }
        super.handleOnDestroy();
    }
}
