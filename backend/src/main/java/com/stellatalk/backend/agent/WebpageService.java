package com.stellatalk.backend.agent;

import com.stellatalk.backend.common.ApiException;
import java.time.Clock;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Semaphore;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

@Service
public class WebpageService {
    public record Result(String url, String title, String content, boolean truncated) { }
    private static final class Window {
        final long expires;
        int requests, active;
        Window(long expires) { this.expires = expires; }
    }
    private final WebpageFetcher fetcher;
    private final Clock clock;
    private final Semaphore concurrent = new Semaphore(8);
    private final Map<String, Window> owners = new HashMap<>();

    public WebpageService(WebpageFetcher fetcher, Clock clock) {
        this.fetcher = fetcher;
        this.clock = clock;
    }

    public Result read(String owner, String url) {
        WebpageEndpointPolicy.validate(url);
        if (!concurrent.tryAcquire()) throw busy();
        Window window = null;
        try {
            synchronized (owners) {
                long now = clock.millis();
                owners.values().removeIf(value -> value.expires <= now && value.active == 0);
                window = owners.get(owner);
                if (window == null) {
                    if (owners.size() >= 10000) throw busy();
                    window = new Window(now + 60_000);
                    owners.put(owner, window);
                }
                if (window.requests >= 12 || window.active >= 2) {
                    window = null;
                    throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "WEBPAGE_RATE_LIMIT", "网页读取过于频繁，请稍后再试。");
                }
                window.requests++;
                window.active++;
            }
            WebpageFetcher.Page page = fetcher.fetch(url);
            WebpageTextExtractor.Text text = WebpageTextExtractor.extract(page.body(), page.contentType());
            return new Result(page.url().toASCIIString(), text.title(), text.content(), page.truncated() || text.truncated());
        } finally {
            if (window != null) synchronized (owners) { window.active--; }
            concurrent.release();
        }
    }

    private static ApiException busy() {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "WEBPAGE_BUSY", "网页读取服务正忙，请稍后再试。");
    }
}
