package com.stellatalk.backend.agent;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.stellatalk.backend.common.ApiException;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketAddress;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.zip.GZIPOutputStream;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class WebpageFetcherTest {
    final List<WebpageFetcher> readers = new ArrayList<>();
    @AfterEach void close() { readers.forEach(WebpageFetcher::close); }
    static final class FixtureSocket extends Socket {
        final ByteArrayInputStream input;
        final ByteArrayOutputStream output = new ByteArrayOutputStream();
        InetSocketAddress target;
        boolean closed;
        FixtureSocket(byte[] response) { input = new ByteArrayInputStream(response); }
        @Override public void connect(SocketAddress address, int timeout) { target = (InetSocketAddress) address; assertTrue(timeout > 0 && timeout <= 3000); }
        @Override public void setSoTimeout(int timeout) { assertTrue(timeout > 0 && timeout <= 3000); }
        @Override public InputStream getInputStream() { return input; }
        @Override public OutputStream getOutputStream() { return output; }
        @Override public void close() { closed = true; }
    }
    WebpageFetcher reader(WebpageFetcher.Resolver resolver, WebpageFetcher.Sockets sockets) {
        return reader(resolver, sockets, (socket, host, port) -> { throw new AssertionError("unexpected TLS"); });
    }
    WebpageFetcher reader(WebpageFetcher.Resolver resolver, WebpageFetcher.Sockets sockets, WebpageFetcher.Tls tls) {
        WebpageFetcher reader = new WebpageFetcher(resolver, sockets, tls); readers.add(reader); return reader;
    }
    static InetAddress[] address(String value) throws Exception { return new InetAddress[] { InetAddress.getByName(value) }; }
    static byte[] response(String headers, byte[] body) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        bytes.write(("HTTP/1.1 " + headers + "\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1)); bytes.write(body); return bytes.toByteArray();
    }
    static byte[] ok(String text) throws IOException { return response("200 OK\r\nContent-Type: text/html; charset=UTF-8", text.getBytes(StandardCharsets.UTF_8)); }

    @Test void connectsToValidatedIpWithoutSecondDnsAndPreservesEscapedPathWithoutForwardingCredentials() throws Exception {
        AtomicInteger lookups = new AtomicInteger();
        FixtureSocket socket = new FixtureSocket(ok("<p>公开正文</p>"));
        WebpageFetcher fetcher = reader(host -> address(lookups.getAndIncrement() == 0 ? "93.184.216.34" : "127.0.0.1"), () -> socket);
        WebpageFetcher.Page page = fetcher.fetch("http://articles.example/a%2Fb?q=x%26y#part");
        assertEquals(1, lookups.get()); assertFalse(socket.target.isUnresolved());
        assertEquals("93.184.216.34", socket.target.getAddress().getHostAddress()); assertEquals(80, socket.target.getPort());
        String request = socket.output.toString(StandardCharsets.US_ASCII);
        assertTrue(request.startsWith("GET /a%2Fb?q=x%26y HTTP/1.1\r\nHost: articles.example\r\n"));
        assertTrue(request.contains("User-Agent: StellaTalk-WebReader/1.0"));
        assertFalse(request.toLowerCase().contains("cookie:")); assertFalse(request.toLowerCase().contains("authorization:"));
        assertEquals("http://articles.example/a%2Fb?q=x%26y", page.url().toString()); assertTrue(socket.closed);
    }

    @ParameterizedTest @ValueSource(strings = {"127.0.0.1", "0.0.0.0", "10.0.0.1", "172.16.0.1", "192.168.0.1", "169.254.169.254", "100.100.100.200", "198.18.0.1", "192.88.99.1", "::1", "::ffff:127.0.0.1", "fc00::1", "fe80::1", "64:ff9b::a00:1", "2002:7f00:1::", "2001::1", "2001:db8::1", "3ffe::1", "3fff::1"})
    void rejectsPrivateMetadataAndTransitionAddressesBeforeConnecting(String ip) {
        WebpageFetcher fetcher = reader(host -> address(ip), () -> { fail("unsafe address reached socket"); return null; });
        assertEquals("WEBPAGE_URL_INVALID", assertThrows(ApiException.class, () -> fetcher.fetch("http://articles.example/")).getCode());
    }

    @ParameterizedTest @ValueSource(strings = {"file:///etc/passwd", "ftp://articles.example", "http://localhost", "https://a.localhost/", "http://metadata.google.internal/", "http://a.local/", "http://articles.example:8080/", "https://articles.example:80/", "http://user:secret@articles.example/", " http://articles.example/", "http://articles.example/%0d%0a"})
    void rejectsNonWebPrivateOrCredentialBearingUrls(String url) {
        if (url.endsWith("%0d%0a")) { assertDoesNotThrow(() -> WebpageEndpointPolicy.validate(url)); return; }
        assertThrows(ApiException.class, () -> WebpageEndpointPolicy.validate(url));
    }

    @Test void everyDnsAnswerMustBePublic() {
        WebpageFetcher fetcher = reader(host -> new InetAddress[] { InetAddress.getByName("93.184.216.34"), InetAddress.getByName("10.0.0.1") }, () -> { fail(); return null; });
        assertThrows(ApiException.class, () -> fetcher.fetch("http://articles.example/"));
    }

    @Test void redirectRechecksEvenSameHostnameAndRejectsRebinding() throws Exception {
        AtomicInteger lookups = new AtomicInteger(), connections = new AtomicInteger();
        WebpageFetcher fetcher = reader(host -> address(lookups.getAndIncrement() == 0 ? "93.184.216.34" : "169.254.169.254"), () -> {
            connections.incrementAndGet(); return new FixtureSocket(response("302 Found\r\nLocation: /next", new byte[0]));
        });
        assertEquals("WEBPAGE_URL_INVALID", assertThrows(ApiException.class, () -> fetcher.fetch("http://articles.example/")).getCode());
        assertEquals(2, lookups.get()); assertEquals(1, connections.get());
    }

    @Test void rejectsRedirectsToPrivateHostsAndLimitsLoops() throws Exception {
        WebpageFetcher blocked = reader(host -> host.equals("articles.example") ? address("93.184.216.34") : address("127.0.0.1"), () -> new FixtureSocket(response("302 Found\r\nLocation: http://127.0.0.1/admin", new byte[0])));
        assertEquals("WEBPAGE_URL_INVALID", assertThrows(ApiException.class, () -> blocked.fetch("http://articles.example/")).getCode());
        AtomicInteger connections = new AtomicInteger();
        WebpageFetcher loop = reader(host -> address("93.184.216.34"), () -> { connections.incrementAndGet(); return new FixtureSocket(response("302 Found\r\nLocation: /loop", new byte[0])); });
        assertEquals("WEBPAGE_REDIRECT_ERROR", assertThrows(ApiException.class, () -> loop.fetch("http://articles.example/")).getCode());
        assertEquals(4, connections.get());
    }

    @Test void supportsBoundedChunkedGzipAndMarksOversizedBodiesTruncated() throws Exception {
        byte[] body = "<p>真实网页正文</p>".getBytes(StandardCharsets.UTF_8);
        ByteArrayOutputStream compressed = new ByteArrayOutputStream();
        try (GZIPOutputStream gzip = new GZIPOutputStream(compressed)) { gzip.write(body); }
        ByteArrayOutputStream chunks = new ByteArrayOutputStream();
        chunks.write((Integer.toHexString(compressed.size()) + ";fixture=true\r\n").getBytes(StandardCharsets.US_ASCII));
        chunks.write(compressed.toByteArray()); chunks.write("\r\n0\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
        WebpageFetcher fetcher = reader(host -> address("93.184.216.34"), () -> new FixtureSocket(response("200 OK\r\nContent-Type: text/html\r\nTransfer-Encoding: chunked\r\nContent-Encoding: gzip", chunks.toByteArray())));
        assertArrayEquals(body, fetcher.fetch("http://articles.example/").body());
        byte[] large = "x".repeat(WebpageFetcher.MAX_BODY + 100).getBytes(StandardCharsets.US_ASCII);
        WebpageFetcher bounded = reader(host -> address("93.184.216.34"), () -> new FixtureSocket(response("200 OK\r\nContent-Type: text/plain\r\nContent-Length: " + large.length, large)));
        WebpageFetcher.Page result = bounded.fetch("http://articles.example/");
        assertTrue(result.truncated()); assertEquals(WebpageFetcher.MAX_BODY, result.body().length);
    }

    @ParameterizedTest @ValueSource(strings = {"403 Forbidden\r\nContent-Type: text/html", "404 Not Found\r\nContent-Type: text/html", "200 OK\r\nContent-Type: application/pdf", "200 OK\r\nContent-Type: text/html\r\nContent-Length: 99", "200 OK\r\nContent-Type: text/html\r\nContent-Length: 1\r\nContent-Length: 1", "200 OK\r\nContent-Type: text/html\r\nTransfer-Encoding: chunked\r\nContent-Length: 1"})
    void reportsUpstreamFailuresUnsupportedMediaAndInvalidFraming(String header) {
        WebpageFetcher fetcher = reader(host -> address("93.184.216.34"), () -> new FixtureSocket(response(header, new byte[] { 'x' })));
        assertThrows(ApiException.class, () -> fetcher.fetch("http://articles.example/"));
    }

    @ParameterizedTest @ValueSource(ints = {401, 403})
    void accessVerificationFailuresNeverReturnChallengeHtmlAsArticle(int status) {
        WebpageFetcher fetcher = reader(host -> address("93.184.216.34"), () -> new FixtureSocket(response(
                status + " Restricted\r\nContent-Type: text/html; charset=UTF-8",
                "<title>百度安全验证</title><p>请完成验证后继续访问</p>".getBytes(StandardCharsets.UTF_8))));
        ApiException error = assertThrows(ApiException.class, () -> fetcher.fetch("http://baike.example/item/%E8%83%8C%E5%BD%B1/2663983"));
        assertEquals("WEBPAGE_ACCESS_DENIED", error.getCode());
        assertTrue(error.getSafeMessage().contains("HTTP " + status));
        assertTrue(error.getSafeMessage().contains("尚未获取正文"));
        assertTrue(error.getSafeMessage().contains("粘贴网页正文"));
    }

    @Test void tlsUsesOriginalHostnameVerificationAndSniWhileTcpUsesPinnedIp() throws Exception {
        FixtureSocket raw = new FixtureSocket(new byte[0]);
        SSLSocket secure = mock(SSLSocket.class);
        SSLParameters parameters = new SSLParameters();
        when(secure.getSSLParameters()).thenReturn(parameters);
        when(secure.getInputStream()).thenReturn(new ByteArrayInputStream(ok("<p>HTTPS</p>")));
        when(secure.getOutputStream()).thenReturn(new ByteArrayOutputStream());
        WebpageFetcher fetcher = reader(host -> address("93.184.216.34"), () -> raw, (socket, host, port) -> {
            assertSame(raw, socket); assertEquals("articles.example", host); assertEquals(443, port); return secure;
        });
        assertDoesNotThrow(() -> fetcher.fetch("https://articles.example/"));
        assertEquals("HTTPS", parameters.getEndpointIdentificationAlgorithm());
        assertEquals("articles.example", ((javax.net.ssl.SNIHostName) parameters.getServerNames().getFirst()).getAsciiName());
        verify(secure).startHandshake(); assertFalse(raw.target.isUnresolved());
        doThrow(new SSLHandshakeException("untrusted test certificate")).when(secure).startHandshake();
        assertEquals("WEBPAGE_TLS_ERROR", assertThrows(ApiException.class, () -> fetcher.fetch("https://articles.example/")).getCode());
    }

    @Test void socketTimeoutIsReportedWithoutLeakingNetworkDetails() {
        WebpageFetcher fetcher = reader(host -> address("93.184.216.34"), () -> { throw new SocketTimeoutException("private diagnostic"); });
        ApiException error = assertThrows(ApiException.class, () -> fetcher.fetch("http://articles.example/"));
        assertEquals("WEBPAGE_TIMEOUT", error.getCode()); assertFalse(error.getSafeMessage().contains("private diagnostic"));
    }
    private WebpageFetcher imageReader(byte[] response,AtomicInteger lookups,FixtureSocket raw,ByteArrayOutputStream output)throws Exception{
        SSLSocket secure=mock(SSLSocket.class);when(secure.getSSLParameters()).thenReturn(new SSLParameters());
        when(secure.getInputStream()).thenReturn(new ByteArrayInputStream(response));when(secure.getOutputStream()).thenReturn(output);
        return reader(host->{lookups.incrementAndGet();return address("93.184.216.34");},()->raw,(socket,host,port)->secure);
    }
    @Test void mediaFetchPinsHttpsDnsAndNeverForwardsCredentialsOrFollowsRedirects()throws Exception{
        AtomicInteger lookups=new AtomicInteger();FixtureSocket raw=new FixtureSocket(new byte[0]);ByteArrayOutputStream output=new ByteArrayOutputStream();
        WebpageFetcher fetcher=imageReader(response("200 OK\r\nContent-Type: image/png",new byte[]{1,2,3}),lookups,raw,output);
        assertArrayEquals(new byte[]{1,2,3},fetcher.fetchMedia("https://images.example/picture.png?key=public").body());
        assertEquals(1,lookups.get());assertEquals("93.184.216.34",raw.target.getAddress().getHostAddress());assertEquals(443,raw.target.getPort());
        String sent=output.toString(StandardCharsets.US_ASCII).toLowerCase();assertFalse(sent.contains("cookie:"));assertFalse(sent.contains("authorization:"));assertTrue(sent.contains("accept: image/png"));
        AtomicInteger redirectedLookups=new AtomicInteger();
        WebpageFetcher redirect=imageReader(response("302 Found\r\nLocation: https://169.254.169.254/secret",new byte[0]),redirectedLookups,new FixtureSocket(new byte[0]),new ByteArrayOutputStream());
        assertThrows(ApiException.class,()->redirect.fetchMedia("https://images.example/picture.png"));assertEquals(1,redirectedLookups.get());
    }
    @Test void mediaFetchRejectsNonHttpsAndAnyPrivateDnsBeforeOpeningASocket(){
        WebpageFetcher fetcher=reader(host->address("169.254.169.254"),()->{fail("unsafe socket opened");return null;});
        for(String url:List.of("http://images.example/x.png","https://images.example/x.png","https://user:secret@images.example/x.png","https://images.example/x.png#secret"))
            assertThrows(ApiException.class,()->fetcher.fetchMedia(url));
    }
    @Test void mediaFetchRejectsOversizeContentLengthAndStreamsWithoutTruncatingAttachments()throws Exception{
        WebpageFetcher announced=imageReader(response("200 OK\r\nContent-Type: image/png\r\nContent-Length: 2097153",new byte[0]),new AtomicInteger(),new FixtureSocket(new byte[0]),new ByteArrayOutputStream());
        assertEquals("MCP_MEDIA_TOO_LARGE",assertThrows(ApiException.class,()->announced.fetchMedia("https://images.example/x.png")).getCode());
        WebpageFetcher streamed=imageReader(response("200 OK\r\nContent-Type: image/png",new byte[2*1024*1024+1]),new AtomicInteger(),new FixtureSocket(new byte[0]),new ByteArrayOutputStream());
        assertEquals("MCP_MEDIA_TOO_LARGE",assertThrows(ApiException.class,()->streamed.fetchMedia("https://images.example/x.png")).getCode());
        WebpageFetcher gif=imageReader(response("200 OK\r\nContent-Type: image/gif",new byte[2*1024*1024+1]),new AtomicInteger(),new FixtureSocket(new byte[0]),new ByteArrayOutputStream());
        assertEquals(2*1024*1024+1,gif.fetchMedia("https://images.example/x.gif").body().length);
    }
    @Test void mediaFetchRejectsHtmlAndCompressedPayloads()throws Exception{
        for(String headers:List.of("200 OK\r\nContent-Type: text/html","200 OK\r\nContent-Type: image/png\r\nContent-Encoding: gzip")){
            WebpageFetcher fetcher=imageReader(response(headers,new byte[0]),new AtomicInteger(),new FixtureSocket(new byte[0]),new ByteArrayOutputStream());
            assertThrows(ApiException.class,()->fetcher.fetchMedia("https://images.example/x.png"));
        }
    }
}
