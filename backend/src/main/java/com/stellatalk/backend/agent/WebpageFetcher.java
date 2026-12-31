package com.stellatalk.backend.agent;

import com.stellatalk.backend.common.ApiException;
import jakarta.annotation.PreDestroy;
import java.io.ByteArrayOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.zip.GZIPInputStream;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/** HTTP/1.1 GET to an already-validated IP; no proxy, cookie jar or second DNS lookup. */
@Component
public class WebpageFetcher {
    static final int MAX_BODY = 1024 * 1024;
    private static final long TIMEOUT_NANOS = TimeUnit.SECONDS.toNanos(10);
    public record Page(URI url, String contentType, byte[] body, boolean truncated) { }
    @FunctionalInterface interface Resolver { InetAddress[] resolve(String host) throws Exception; }
    @FunctionalInterface interface Sockets { Socket create() throws IOException; }
    @FunctionalInterface interface Tls { SSLSocket wrap(Socket socket, String host, int port) throws IOException; }
    private record Response(int status, Map<String, String> headers) { }
    private final Resolver resolver;
    private final Sockets sockets;
    private final Tls tls;
    private final ThreadPoolExecutor dns = new ThreadPoolExecutor(2, 2, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(8), task -> { Thread thread = new Thread(task, "webpage-dns"); thread.setDaemon(true); return thread; });
    private final ScheduledThreadPoolExecutor deadlines = new ScheduledThreadPoolExecutor(1,
            task -> { Thread thread = new Thread(task, "webpage-deadline"); thread.setDaemon(true); return thread; });

    public WebpageFetcher() {
        this(InetAddress::getAllByName, Socket::new,
                (socket, host, port) -> (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(socket, host, port, true));
    }

    WebpageFetcher(Resolver resolver, Sockets sockets, Tls tls) {
        this.resolver = resolver;
        this.sockets = sockets;
        this.tls = tls;
        deadlines.setRemoveOnCancelPolicy(true);
    }

    public Page fetch(String raw) {
        return fetch(raw,false);
    }
    /** The media path shares IP binding and TLS validation, with HTTPS only and no redirects. */
    public Page fetchMedia(String raw){return fetch(raw,true);}
    private Page fetch(String raw,boolean imageOnly) {
        long deadline = System.nanoTime() + (imageOnly?TimeUnit.SECONDS.toNanos(20):TIMEOUT_NANOS);
        URI url = WebpageEndpointPolicy.validate(raw);
        if(imageOnly && (!"https".equals(url.getScheme()) || URI.create(raw).getRawFragment()!=null))throw WebpageEndpointPolicy.invalid();
        try {
            for (int hop = 0; hop <= 3; hop++) {
                String host = url.getHost();
                if (host.startsWith("[")) host = host.substring(1, host.length() - 1);
                InetAddress address = resolve(host, deadline);
                boolean secure = url.getScheme().equalsIgnoreCase("https");
                int port = secure ? 443 : 80;
                try (Socket rawSocket = sockets.create()) {
                    Future<?> expiry = deadlines.schedule(() -> close(rawSocket), remaining(deadline), TimeUnit.MILLISECONDS);
                    try {
                        // InetSocketAddress(InetAddress, ...) is resolved already; never hand a hostname to connect().
                        rawSocket.connect(new InetSocketAddress(address, port), Math.min(3000, remaining(deadline)));
                        rawSocket.setSoTimeout(Math.min(3000, remaining(deadline)));
                        Socket connection = rawSocket;
                        if (secure) {
                            SSLSocket socket = tls.wrap(rawSocket, host, port);
                            SSLParameters parameters = socket.getSSLParameters();
                            parameters.setEndpointIdentificationAlgorithm("HTTPS");
                            if (!host.contains(":") && !host.matches("[0-9.]+"))
                                parameters.setServerNames(List.of(new SNIHostName(host)));
                            parameters.setApplicationProtocols(new String[] { "http/1.1" });
                            socket.setSSLParameters(parameters);
                            socket.setSoTimeout(Math.min(3000, remaining(deadline)));
                            socket.startHandshake();
                            connection = socket;
                        }
                        try (Socket connected = connection) {
                            String path = url.getRawPath().isEmpty() ? "/" : url.getRawPath();
                            if (url.getRawQuery() != null) path += "?" + url.getRawQuery();
                            String request = "GET " + URI.create(path).toASCIIString() + " HTTP/1.1\r\nHost: " + url.getHost()
                                    + (imageOnly?"\r\nUser-Agent: StellaTalk-MediaReader/1.0\r\nAccept: image/png,image/jpeg,image/webp,image/gif":"\r\nUser-Agent: StellaTalk-WebReader/1.0\r\nAccept: text/html, application/xhtml+xml, text/plain;q=0.9")
                                    + "\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n";
                            connected.getOutputStream().write(request.getBytes(StandardCharsets.US_ASCII));
                            connected.getOutputStream().flush();
                            InputStream input = connected.getInputStream();
                            Response response = headers(input);
                            if (List.of(301, 302, 303, 307, 308).contains(response.status())) {
                                if(imageOnly)throw redirectFailure();
                                if (hop == 3 || !response.headers().containsKey("location")) throw redirectFailure();
                                try { url = WebpageEndpointPolicy.validate(url.resolve(response.headers().get("location")).toASCIIString()); }
                                catch (IllegalArgumentException exception) { throw redirectFailure(); }
                                continue;
                            }
                            if (response.status() != 200) throw statusFailure(response.status());
                            String type = response.headers().getOrDefault("content-type", "");
                            String media = type.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
                            if (!(imageOnly?List.of("image/png","image/jpeg","image/webp","image/gif"):List.of("text/html", "application/xhtml+xml", "text/plain")).contains(media))
                                throw new ApiException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "WEBPAGE_UNSUPPORTED_TYPE", "该链接不是可读取的 HTML 或纯文本网页。");
                            int maximum=imageOnly?(media.equals("image/gif")?5:2)*1024*1024:MAX_BODY;
                            InputStream body = new WireLimit(input,imageOnly?maximum+65536:2*MAX_BODY);
                            String transfer = response.headers().get("transfer-encoding");
                            String length = response.headers().get("content-length");
                            if (transfer != null) {
                                if (!transfer.equalsIgnoreCase("chunked") || length != null) throw malformed();
                                body = new Chunks(body);
                            } else if (length != null) {
                                if (!length.matches("[0-9]{1,18}")) throw malformed();
                                if(imageOnly && Long.parseLong(length)>maximum)throw mediaTooLarge();
                                body = new FixedLength(body, Long.parseLong(length));
                            }
                            String encoding = response.headers().getOrDefault("content-encoding", "identity");
                            if (!imageOnly && encoding.equalsIgnoreCase("gzip")) body = new GZIPInputStream(body);
                            else if (!encoding.equalsIgnoreCase("identity"))
                                throw new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_UNSUPPORTED_ENCODING", "网页使用了当前不支持的压缩格式。");
                            byte[] bytes = body.readNBytes(maximum + 1);
                            remaining(deadline);
                            boolean truncated = bytes.length > maximum;
                            if (truncated && imageOnly)throw mediaTooLarge();
                            if (truncated) bytes = java.util.Arrays.copyOf(bytes, maximum);
                            return new Page(url, type, bytes, truncated);
                        }
                    } finally { expiry.cancel(false); }
                }
            }
            throw redirectFailure();
        } catch (ApiException exception) {
            throw exception;
        } catch (SSLException exception) {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_TLS_ERROR", "网页的 HTTPS 证书或安全连接验证失败。");
        } catch (SocketTimeoutException exception) {
            throw timeout();
        } catch (IOException exception) {
            if (System.nanoTime() >= deadline) throw timeout();
            throw new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_NETWORK_ERROR", "无法连接网页，或网页传输被中断。请检查链接是否可公开访问。");
        }
    }

    private InetAddress resolve(String host, long deadline) {
        Future<InetAddress[]> result;
        try { result = dns.submit(() -> resolver.resolve(host)); }
        catch (RejectedExecutionException exception) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "WEBPAGE_BUSY", "网页地址解析繁忙，请稍后再试。");
        }
        try {
            InetAddress[] addresses = result.get(Math.min(2000, remaining(deadline)), TimeUnit.MILLISECONDS);
            if (addresses == null || addresses.length == 0) throw dnsFailure();
            for (InetAddress address : addresses) if (address == null || !WebpageEndpointPolicy.publicAddress(address)) throw WebpageEndpointPolicy.invalid();
            return addresses[0];
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw timeout();
        } catch (TimeoutException exception) { throw timeout(); }
        catch (ExecutionException exception) { throw dnsFailure(); }
        finally { result.cancel(true); }
    }

    private static Response headers(InputStream input) throws IOException {
        String status = line(input, 2048);
        if (!status.matches("HTTP/1\\.[01] [1-5][0-9]{2}( .*|)")) throw malformed();
        Map<String, String> values = new HashMap<>();
        int bytes = status.length(), count = 0;
        while (true) {
            String header = line(input, 8192);
            bytes += header.length() + 2;
            if (bytes > 32768 || count++ > 80) throw malformed();
            if (header.isEmpty()) break;
            int colon = header.indexOf(':');
            if (colon < 1 || !header.substring(0, colon).matches("[!#$%&'*+.^_`|~0-9A-Za-z-]+")) throw malformed();
            String key = header.substring(0, colon).toLowerCase(Locale.ROOT);
            String value = header.substring(colon + 1).trim();
            if (value.chars().anyMatch(character -> character < 32 && character != 9 || character == 127)) throw malformed();
            if (values.putIfAbsent(key, value) != null && List.of("content-length", "transfer-encoding", "content-type", "content-encoding", "location").contains(key)) throw malformed();
        }
        return new Response(Integer.parseInt(status.substring(9, 12)), values);
    }

    private static String line(InputStream input, int limit) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        int value;
        while ((value = input.read()) != -1) {
            if (value == '\n') {
                byte[] raw = bytes.toByteArray();
                int length = raw.length > 0 && raw[raw.length - 1] == '\r' ? raw.length - 1 : raw.length;
                for (int index = 0; index < length; index++) if (raw[index] == '\r') throw malformed();
                return new String(raw, 0, length, StandardCharsets.ISO_8859_1);
            }
            if (bytes.size() >= limit) throw malformed();
            bytes.write(value);
        }
        throw malformed();
    }

    private static final class WireLimit extends FilterInputStream {
        int count;
        final int maximum;
        WireLimit(InputStream input,int maximum) { super(input);this.maximum=maximum; }
        private void add(int length) {
            if (length > 0 && (count += length) > maximum)
                throw new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_TOO_LARGE", "网页传输数据过大，请选择正文页面。");
        }
        @Override public int read() throws IOException { int value = in.read(); if (value >= 0) add(1); return value; }
        @Override public int read(byte[] bytes, int offset, int length) throws IOException {
            int read = in.read(bytes, offset, Math.min(length, maximum - count + 1)); add(read); return read;
        }
    }

    private static final class FixedLength extends FilterInputStream {
        long remaining;
        FixedLength(InputStream input, long length) { super(input); remaining = length; }
        @Override public int read() throws IOException { byte[] bytes = new byte[1]; return read(bytes, 0, 1) < 0 ? -1 : bytes[0] & 255; }
        @Override public int read(byte[] bytes, int offset, int length) throws IOException {
            if (remaining == 0) return -1;
            int read = in.read(bytes, offset, (int) Math.min(length, remaining));
            if (read < 0) throw malformed();
            remaining -= read; return read;
        }
    }

    private static final class Chunks extends FilterInputStream {
        long remaining;
        boolean completed, afterChunk;
        Chunks(InputStream input) { super(input); }
        @Override public int read() throws IOException { byte[] bytes = new byte[1]; return read(bytes, 0, 1) < 0 ? -1 : bytes[0] & 255; }
        @Override public int read(byte[] bytes, int offset, int length) throws IOException {
            if (completed) return -1;
            if (remaining == 0) {
                if (afterChunk && !line(in, 2).isEmpty()) throw malformed();
                String header = line(in, 128).split(";", 2)[0].trim();
                if (!header.matches("[0-9a-fA-F]{1,12}")) throw malformed();
                remaining = Long.parseLong(header, 16);
                if (remaining == 0) {
                    int trailers = 0;
                    String trailer;
                    do { trailer = line(in, 4096); trailers += trailer.length() + 2; if (trailers > 8192) throw malformed(); } while (!trailer.isEmpty());
                    completed = true; return -1;
                }
                afterChunk = true;
            }
            int read = in.read(bytes, offset, (int) Math.min(length, remaining));
            if (read < 0) throw malformed();
            remaining -= read; return read;
        }
    }

    private static int remaining(long deadline) {
        long millis = TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime());
        if (millis <= 0) throw timeout();
        return (int) millis;
    }
    private static void close(Socket socket) { try { socket.close(); } catch (IOException ignored) { } }
    private static ApiException timeout() { return new ApiException(HttpStatus.GATEWAY_TIMEOUT, "WEBPAGE_TIMEOUT", "网页读取超时，请稍后重试或选择其他链接。"); }
    private static ApiException dnsFailure() { return new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_DNS_FAILED", "无法解析网页域名，请检查链接。"); }
    private static ApiException redirectFailure() { return new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_REDIRECT_ERROR", "网页重定向无效或次数过多。"); }
    private static ApiException malformed() { return new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_INVALID_RESPONSE", "网页服务器返回了无法读取的 HTTP 响应。"); }
    private static ApiException mediaTooLarge(){return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE,"MCP_MEDIA_TOO_LARGE","图片超过大小限制，请选择较小的图片。");}
    private static ApiException statusFailure(int status) {
        if (status == 401 || status == 403) return new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_ACCESS_DENIED",
                "目标网站拒绝公开读取（HTTP " + status + "），可能要求登录或人机验证，尚未获取正文。可以粘贴网页正文继续。");
        if (status == 404 || status == 410) return new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_NOT_FOUND", "网页不存在或已被移除。");
        if (status == 429) return new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_UPSTREAM_RATE_LIMIT", "目标网站暂时限制访问，请稍后重试。");
        return new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_UPSTREAM_ERROR", "目标网站返回 HTTP " + status + "，暂时无法读取。");
    }

    @PreDestroy public void close() { dns.shutdownNow(); deadlines.shutdownNow(); }
}
