package com.stellatalk.backend.agent;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;
import com.stellatalk.backend.common.ApiException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

class WebpageServiceTest {
    WebpageFetcher.Page page() { return new WebpageFetcher.Page(URI.create("https://articles.example/final"), "text/html", "<title>标题</title><article><p>真实正文</p></article>".getBytes(StandardCharsets.UTF_8), false); }
    WebpageService service(WebpageFetcher fetcher) { return new WebpageService(fetcher, Clock.fixed(Instant.parse("2026-11-10T00:00:00Z"), ZoneOffset.UTC)); }

    @Test void quotaIsAccountScopedAndFailuresDoNotLeakConcurrentSlots() {
        WebpageFetcher fetcher = mock(WebpageFetcher.class);
        when(fetcher.fetch(anyString())).thenReturn(page());
        WebpageService service = service(fetcher);
        for (int index = 0; index < 12; index++) assertEquals("真实正文", service.read("owner-a", "https://articles.example/").content());
        assertEquals("WEBPAGE_RATE_LIMIT", assertThrows(ApiException.class, () -> service.read("owner-a", "https://articles.example/")).getCode());
        assertDoesNotThrow(() -> service.read("owner-b", "https://articles.example/"));
        verify(fetcher, times(13)).fetch(anyString());
    }

    @Test void globalConcurrentReadsAreBoundedAndReleased() throws Exception {
        WebpageFetcher fetcher = mock(WebpageFetcher.class);
        CountDownLatch entered = new CountDownLatch(8), finish = new CountDownLatch(1);
        when(fetcher.fetch(anyString())).thenAnswer(call -> { entered.countDown(); assertTrue(finish.await(5, TimeUnit.SECONDS)); return page(); });
        WebpageService service = service(fetcher);
        try (var workers = Executors.newFixedThreadPool(8)) {
            List<Future<WebpageService.Result>> pending = new ArrayList<>();
            for (int index = 0; index < 8; index++) { String owner = "owner-" + index; pending.add(workers.submit(() -> service.read(owner, "https://articles.example/"))); }
            try {
                assertTrue(entered.await(3, TimeUnit.SECONDS));
                assertEquals("WEBPAGE_BUSY", assertThrows(ApiException.class, () -> service.read("next-owner", "https://articles.example/")).getCode());
            } finally { finish.countDown(); }
            for (var result : pending) assertEquals("真实正文", result.get(3, TimeUnit.SECONDS).content());
        }
        assertDoesNotThrow(() -> service.read("next-owner", "https://articles.example/"));
    }

    @Test void oneAccountCannotOccupyAllReaderSlots() throws Exception {
        WebpageFetcher fetcher = mock(WebpageFetcher.class);
        CountDownLatch entered = new CountDownLatch(2), finish = new CountDownLatch(1);
        when(fetcher.fetch(anyString())).thenAnswer(call -> { if (call.getArgument(0).equals("https://articles.example/slow")) { entered.countDown(); assertTrue(finish.await(5, TimeUnit.SECONDS)); } return page(); });
        WebpageService service = service(fetcher);
        try (var workers = Executors.newFixedThreadPool(2)) {
            Future<?> first = workers.submit(() -> service.read("owner-a", "https://articles.example/slow"));
            Future<?> second = workers.submit(() -> service.read("owner-a", "https://articles.example/slow"));
            try {
                assertTrue(entered.await(3, TimeUnit.SECONDS));
                assertEquals("WEBPAGE_RATE_LIMIT", assertThrows(ApiException.class, () -> service.read("owner-a", "https://articles.example/")).getCode());
                assertDoesNotThrow(() -> service.read("owner-b", "https://articles.example/"));
            } finally { finish.countDown(); }
            first.get(3, TimeUnit.SECONDS); second.get(3, TimeUnit.SECONDS);
        }
    }
}
