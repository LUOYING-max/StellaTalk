package com.stellatalk.backend.agent;

import com.stellatalk.backend.common.ApiException;
import java.net.InetAddress;
import java.net.URI;
import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

@Component
public class McpEndpointPolicy {
    @FunctionalInterface interface Resolver { InetAddress[] resolve(String host) throws Exception; }
    private final Set<String> privateHosts;
    private final Resolver resolver;

    @Autowired
    public McpEndpointPolicy(@Value("${app.agent.mcp.allowed-private-hosts:}") String hosts) {
        this(hosts, InetAddress::getAllByName);
    }

    McpEndpointPolicy(String hosts, Resolver resolver) {
        this.privateHosts = Arrays.stream(hosts.split(",")).map(String::trim)
                .filter(value -> !value.isEmpty()).map(value -> value.toLowerCase(Locale.ROOT)).collect(Collectors.toSet());
        this.resolver = resolver;
    }

    /** Rechecked for every outbound SDK HTTP request as well as when saving a connection. */
    public URI validate(String raw) {
        try {
            if (raw == null || raw.length() > 2048 || !raw.equals(raw.trim())) throw invalid();
            URI endpoint = URI.create(raw).normalize();
            String host = endpoint.getHost();
            if (!"https".equalsIgnoreCase(endpoint.getScheme()) || host == null
                    || endpoint.getUserInfo() != null || endpoint.getRawQuery() != null || endpoint.getFragment() != null
                    || endpoint.getPort() == 0 || endpoint.getPort() > 65535) throw invalid();
            // Host suffixes are never allowlisted implicitly.
            if (!privateHosts.contains(host.toLowerCase(Locale.ROOT))) {
                InetAddress[] addresses = resolver.resolve(host);
                if (addresses.length == 0 || Arrays.stream(addresses).anyMatch(address -> !publicAddress(address)))
                    throw invalid();
            }
            return endpoint;
        } catch (ApiException exception) {
            throw exception;
        } catch (Exception exception) {
            throw invalid();
        }
    }

    static boolean publicAddress(InetAddress address) {
        if (address.isAnyLocalAddress() || address.isLoopbackAddress() || address.isLinkLocalAddress()
                || address.isSiteLocalAddress() || address.isMulticastAddress()) return false;
        byte[] bytes = address.getAddress();
        int first = bytes[0] & 255, second = bytes[1] & 255;
        if (bytes.length == 4) {
            return !(first == 0 || first == 10 || first == 127 || first >= 224
                    || first == 100 && second >= 64 && second <= 127
                    || first == 169 && second == 254 || first == 172 && second >= 16 && second <= 31
                    || first == 192 && (second == 168 || second == 0 || second == 2)
                    || first == 198 && (second == 18 || second == 19 || second == 51)
                    || first == 203 && second == 0 && (bytes[2] & 255) == 113);
        }
        // Only global-unicast IPv6. Block the documentation range too.
        return bytes.length == 16 && (first & 0xe0) == 0x20
                && !(first == 0x20 && second == 0x01 && (bytes[2] & 255) == 0x0d && (bytes[3] & 255) == 0xb8);
    }

    private ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "MCP_ENDPOINT_INVALID", "请填写公网 HTTPS MCP 地址；访问内网服务需由管理员明确配置。");
    }
}
