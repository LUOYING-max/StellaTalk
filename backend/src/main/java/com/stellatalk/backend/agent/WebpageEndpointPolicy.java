package com.stellatalk.backend.agent;

import com.stellatalk.backend.common.ApiException;
import java.net.InetAddress;
import java.net.URI;
import java.util.Locale;
import org.springframework.http.HttpStatus;

/** No private-host override: this reader only accesses ordinary public web pages. */
final class WebpageEndpointPolicy {
    private WebpageEndpointPolicy() { }

    static URI validate(String raw) {
        try {
            if (raw == null || raw.isBlank() || raw.length() > 2048 || !raw.equals(raw.trim())
                    || raw.codePoints().anyMatch(Character::isISOControl)) throw invalid();
            URI uri = URI.create(raw).normalize();
            String host = uri.getHost();
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (host == null || uri.getUserInfo() != null || !(scheme.equals("http") || scheme.equals("https"))
                    || uri.getPort() != -1 && uri.getPort() != (scheme.equals("https") ? 443 : 80)) throw invalid();
            host = host.toLowerCase(Locale.ROOT);
            if (host.endsWith(".")) host = host.substring(0, host.length() - 1);
            if (host.equals("localhost") || host.endsWith(".localhost") || host.endsWith(".local")
                    || host.endsWith(".internal") || host.contains("%")) throw invalid();
            return URI.create(scheme + "://" + host + (uri.getPort() < 0 ? "" : ":" + uri.getPort())
                    + (uri.getRawPath().isEmpty() ? "/" : uri.getRawPath())
                    + (uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery()));
        } catch (ApiException exception) {
            throw exception;
        } catch (Exception exception) {
            throw invalid();
        }
    }

    static boolean publicAddress(InetAddress address) {
        if (!McpEndpointPolicy.publicAddress(address)) return false;
        byte[] bytes = address.getAddress();
        if (bytes.length == 4) return !((bytes[0] & 255) == 192 && (bytes[1] & 255) == 88 && (bytes[2] & 255) == 99);
        // Reject transition/tunnel and retired/documentation ranges as well as private IPv6.
        int first = bytes[0] & 255, second = bytes[1] & 255;
        return !(first == 0x20 && second == 0x02
                || first == 0x20 && second == 0x01 && (bytes[2] & 0xfe) == 0
                || first == 0x3f && (second == 0xfe || second == 0xff));
    }

    static ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "WEBPAGE_URL_INVALID", "只能读取使用标准端口的公网 HTTP 或 HTTPS 网页，不能访问本机、内网或带登录凭据的地址。");
    }
}
