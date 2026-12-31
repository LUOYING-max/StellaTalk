package com.stellatalk.backend.proactive;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Provider calls cannot block the application's shared scheduling thread. Database leases dedupe replicas. */
@Component
public class ProactiveWorker {
    private final ProactiveService service;
    private final ThreadPoolExecutor executor = new ThreadPoolExecutor(2, 2, 30, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(40), runnable -> {
                Thread thread = new Thread(runnable, "proactive-generation");
                thread.setDaemon(true);
                return thread;
            }, new ThreadPoolExecutor.AbortPolicy());

    public ProactiveWorker(ProactiveService service) { this.service = service; }

    @Scheduled(fixedDelayString = "${app.proactive.scan-delay-ms:30000}", initialDelay = 10000)
    public void scan() {
        if (executor.isShutdown()) return;
        try {
            for (ProactiveStore.Due due : service.due()) {
                try {
                    executor.execute(() -> {
                        try { service.run(due.owner(), due.conversationId(), false); }
                        catch (RuntimeException ignored) { /* A later scan may retry an unclaimed row. */ }
                    });
                } catch (java.util.concurrent.RejectedExecutionException ignored) {
                    break; // Leave unclaimed work due for the next scan instead of growing an unbounded queue.
                }
            }
        } catch (RuntimeException ignored) {
            // Startup/migration or transient database failures must not stop future scans or leak private data.
        }
    }

    @PreDestroy public void stop() { executor.shutdownNow(); }
}
