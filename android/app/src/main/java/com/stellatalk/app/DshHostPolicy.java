package com.stellatalk.app;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Set;
import org.json.JSONObject;

/** Common request boundaries; no caller-supplied arbitrary headers or paths. */
final class DshHostPolicy {
    static final int MAX_REQUEST = 128 * 1024;
    static final int MAX_AUTH_REQUEST = 16 * 1024;
    static final int MAX_RESPONSE = 4 * 1024 * 1024;
    private static final Set<String> RPC = Set.of("$events/result", "session/list", "session/create", "session/rename",
        "session/projections", "session/prompt", "session/cancel", "session/modelCatalog", "session/page", "commands/execute");

    static URI origin(String raw) throws Exception {
        if (raw == null || raw.length() > 2048 || !raw.equals(raw.trim()) || raw.matches("(?s).*[\\s\\x00-\\x1f\\x7f].*")) throw new IllegalArgumentException();
        URI uri = new URI(raw);
        if (!("http".equalsIgnoreCase(uri.getScheme()) || "https".equalsIgnoreCase(uri.getScheme())) || uri.getHost() == null
            || uri.getUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null
            || !(uri.getRawPath().isEmpty() || uri.getRawPath().equals("/"))
            || uri.getPort() == 0 || uri.getPort() > 65535) throw new IllegalArgumentException();
        return uri;
    }

    static String host(String value, URI origin) throws Exception {
        String host = value == null ? origin.getRawAuthority() : value;
        if (!host.matches("(?:[a-zA-Z0-9.-]+|\\[[0-9a-fA-F:]+\\])(?::[1-9][0-9]{0,4})?")) throw new IllegalArgumentException();
        URI parsed = new URI("http://" + host);
        if (parsed.getHost() == null || parsed.getPort() > 65535) throw new IllegalArgumentException();
        return host;
    }

    static boolean authenticationPath(String path) {
        return "/__verify".equals(path) || "/__verify/status".equals(path);
    }

    static String cookie(String value, boolean authentication) {
        if (value == null || value.isEmpty()) return value;
        if (value.length() > 16384) throw new IllegalArgumentException();
        String device = "dsh-device=[A-Za-z0-9_-]{6,128}";
        String gateway = "dsh-gw=[A-Za-z0-9_.~\\-]{1,8192}";
        boolean direct = value.matches("dsh-auth-[A-Za-z0-9_-]{1,128}=[A-Za-z0-9_.~%+/=\\-]{1,8192}");
        boolean paired = value.matches(gateway + "; ?" + device) || value.matches(device + "; ?" + gateway);
        // A new device has no gateway session while waiting for desktop approval.
        if (!(direct || paired || authentication && value.matches(device))) throw new IllegalArgumentException();
        return value;
    }

    static boolean requestPath(String method, String path) {
        return path != null && path.length() <= 8192 && ("GET".equals(method) && path.matches("/\\?token=[a-zA-Z0-9_.~%\\-]{1,8000}")
            || "POST".equals(method) && (authenticationPath(path) || path.startsWith("/api/") && RPC.contains(path.substring(5))));
    }

    static byte[] body(String method, String path, String value) throws Exception {
        if (!"POST".equals(method) && value != null) throw new IllegalArgumentException();
        byte[] bytes = value == null ? new byte[0] : value.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_REQUEST) throw new IllegalArgumentException();
        if (authenticationPath(path)) {
            if (value == null || bytes.length > MAX_AUTH_REQUEST) throw new IllegalArgumentException();
            JSONObject body = new JSONObject(value);
            boolean status = "/__verify/status".equals(path), nonempty = false;
            Iterator<String> keys = body.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                if (!(status ? "requestId".equals(key) : "ticket".equals(key) || "password".equals(key))) throw new IllegalArgumentException();
                Object field = body.opt(key);
                if (!(field instanceof String)) throw new IllegalArgumentException();
                String text = (String) field;
                if (text.length() > ("password".equals(key) ? 4096 : 1024)
                    || !"password".equals(key) && !text.isEmpty() && !text.matches("[A-Za-z0-9_.~\\-]+")) throw new IllegalArgumentException();
                nonempty |= !text.isEmpty();
            }
            if (!nonempty) throw new IllegalArgumentException();
            // Only the validated string fields go over the wire; Android's JSON
            // parser may accept legacy syntax that the gateway JSON parser does not.
            byte[] encoded = body.toString().getBytes(StandardCharsets.UTF_8);
            if (encoded.length > MAX_AUTH_REQUEST) throw new IllegalArgumentException();
            return encoded;
        }
        return bytes;
    }

    static String socketId(String id) {
        if (id == null || !id.matches("[a-zA-Z0-9_-]{1,100}")) throw new IllegalArgumentException();
        return id;
    }
}
