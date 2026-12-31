import { reactive, watch } from "vue";
import { authState, authenticatedAccountRequest } from "../auth/session";
import { createRequestSignal } from "../network/request-signal";
import type {
  FeedbackConversation,
  FeedbackDetail,
  FeedbackInput,
  FeedbackMessage,
  FeedbackPage,
} from "./types";

export * from "./types";

export const feedbackState = reactive({
  accountId: "",
  result: null as FeedbackPage | null,
  selectedId: "",
  detail: null as FeedbackDetail | null,
  conversation: null as FeedbackConversation | null,
  loading: false,
  detailLoading: false,
  conversationLoading: false,
  sending: false,
  error: "",
  detailError: "",
  conversationError: "",
  readError: "",
});

let epoch = 0;
let scopeToken: string | null = null;
let listRequest: AbortController | undefined;
let detailRequest: AbortController | undefined;
let conversationRequest: AbortController | undefined;
let sendRequest: AbortController | undefined;
const readRequests = new Map<string, Promise<void>>();
const readThrough = new Map<string, number>();

export function feedbackErrorMessage(cause: unknown, fallback: string) {
  if (
    cause instanceof Error &&
    "code" in cause &&
    cause.code === "SERVICE_UNAVAILABLE"
  )
    return "暂时无法连接官方服务，请检查网络后重试。";
  return cause instanceof Error ? cause.message : fallback;
}

function accountId() {
  return authState.status === "authenticated" && authState.accessToken
    ? authState.user?.id || ""
    : "";
}

export function resetFeedback() {
  epoch++;
  listRequest?.abort();
  detailRequest?.abort();
  conversationRequest?.abort();
  sendRequest?.abort();
  listRequest = detailRequest = conversationRequest = sendRequest = undefined;
  readRequests.clear();
  readThrough.clear();
  scopeToken = authState.accessToken;
  Object.assign(feedbackState, {
    accountId: accountId(),
    result: null,
    selectedId: "",
    detail: null,
    conversation: null,
    loading: false,
    detailLoading: false,
    conversationLoading: false,
    sending: false,
    error: "",
    detailError: "",
    conversationError: "",
    readError: "",
  });
}

function captureScope() {
  if (
    feedbackState.accountId !== accountId() ||
    scopeToken !== authState.accessToken
  )
    resetFeedback();
  const user = accountId(),
    token = authState.accessToken,
    currentEpoch = epoch;
  return {
    authenticated: !!user,
    current: () =>
      currentEpoch === epoch &&
      user === accountId() &&
      token === authState.accessToken,
  };
}

export async function refreshFeedback(
  page = feedbackState.result?.page ?? 0,
  silent = false,
) {
  const scope = captureScope();
  if (!scope.authenticated || (silent && feedbackState.loading)) return;
  listRequest?.abort();
  const request = new AbortController();
  listRequest = request;
  feedbackState.loading = true;
  const timedRequest = createRequestSignal(15000, request.signal);
  try {
    const { data } = await authenticatedAccountRequest<FeedbackPage>(
      `/me/feedback?page=${Math.max(0, page)}&size=20`,
      { signal: timedRequest.signal },
    );
    if (!scope.current() || request.signal.aborted || listRequest !== request)
      return;
    if (!data || !Array.isArray(data.items))
      throw new Error("反馈记录暂时无法读取。");
    feedbackState.result = data;
    feedbackState.error = "";
  } catch (cause) {
    if (
      scope.current() &&
      !request.signal.aborted &&
      listRequest === request &&
      !silent
    )
      feedbackState.error = feedbackErrorMessage(
        cause,
        "反馈记录加载失败，请重试。",
      );
  } finally {
    timedRequest.dispose();
    if (scope.current() && listRequest === request) {
      feedbackState.loading = false;
      listRequest = undefined;
    }
  }
}

export async function refreshConversation(page = 0, silent = false) {
  const scope = captureScope();
  if (!scope.authenticated || (silent && feedbackState.conversationLoading))
    return;
  conversationRequest?.abort();
  const request = new AbortController();
  conversationRequest = request;
  feedbackState.conversationLoading = true;
  const timedRequest = createRequestSignal(15000, request.signal);
  try {
    const { data } = await authenticatedAccountRequest<FeedbackConversation>(
      `/me/feedback/conversation?page=${Math.max(0, page)}&size=50`,
      { signal: timedRequest.signal },
    );
    if (
      !scope.current() ||
      request.signal.aborted ||
      conversationRequest !== request
    )
      return;
    if (!data || !Array.isArray(data.items))
      throw new Error("官方会话暂时无法读取。");
    feedbackState.conversation = data;
    feedbackState.conversationError = "";
    return data;
  } catch (cause) {
    if (
      scope.current() &&
      !request.signal.aborted &&
      conversationRequest === request &&
      !silent
    )
      feedbackState.conversationError = feedbackErrorMessage(
        cause,
        "官方会话加载失败，请重试。",
      );
  } finally {
    timedRequest.dispose();
    if (scope.current() && conversationRequest === request) {
      feedbackState.conversationLoading = false;
      conversationRequest = undefined;
    }
  }
}

export async function feedbackAttachment(id: string): Promise<string> {
  const { data } = await authenticatedAccountRequest<{
    dataUrl?: string;
    mimeType?: string;
  }>(`/me/feedback/attachments/${encodeURIComponent(id)}`);
  if (!data?.dataUrl?.startsWith("data:image/"))
    throw new Error("图片暂时无法读取。");
  return data.dataUrl;
}

export function closeFeedbackThread() {
  detailRequest?.abort();
  detailRequest = undefined;
  feedbackState.selectedId = "";
  feedbackState.detail = null;
  feedbackState.detailLoading = false;
  feedbackState.detailError = "";
  feedbackState.readError = "";
}

export async function openFeedbackThread(id: string, page = 0, silent = false) {
  const scope = captureScope();
  if (!scope.authenticated || (silent && feedbackState.detailLoading)) return;
  if (feedbackState.selectedId !== id) {
    closeFeedbackThread();
    feedbackState.selectedId = id;
  }
  detailRequest?.abort();
  const request = new AbortController();
  detailRequest = request;
  feedbackState.detailLoading = true;
  const timedRequest = createRequestSignal(15000, request.signal);
  try {
    const { data } = await authenticatedAccountRequest<FeedbackDetail>(
      `/me/feedback/${encodeURIComponent(id)}?page=${Math.max(0, page)}&size=50`,
      { signal: timedRequest.signal },
    );
    if (
      !scope.current() ||
      request.signal.aborted ||
      detailRequest !== request ||
      feedbackState.selectedId !== id
    )
      return;
    if (!data || data.thread.id !== id || !Array.isArray(data.messages))
      throw new Error("反馈详情暂时无法读取。");
    feedbackState.detail = data;
    feedbackState.detailError = "";
  } catch (cause) {
    if (
      scope.current() &&
      !request.signal.aborted &&
      detailRequest === request &&
      !silent
    )
      feedbackState.detailError = feedbackErrorMessage(
        cause,
        "反馈详情加载失败，请重试。",
      );
  } finally {
    timedRequest.dispose();
    if (scope.current() && detailRequest === request) {
      feedbackState.detailLoading = false;
      detailRequest = undefined;
    }
  }
}

/** Draft owners clear text only when a current-account response is accepted. */
export async function sendFeedback(input: FeedbackInput, threadId = "") {
  const scope = captureScope();
  if (!scope.authenticated || feedbackState.sending) return;
  const request = new AbortController();
  sendRequest = request;
  feedbackState.sending = true;
  const timedRequest = createRequestSignal(15000, request.signal);
  try {
    const { data } = await authenticatedAccountRequest<
      FeedbackDetail | FeedbackMessage
    >(
      threadId
        ? `/me/feedback/${encodeURIComponent(threadId)}/messages`
        : "/me/feedback",
      {
        method: "POST",
        body: JSON.stringify(input),
        signal: timedRequest.signal,
      },
    );
    if (!scope.current() || request.signal.aborted) return;
    if (
      !data ||
      (threadId
        ? !("id" in data) ||
          !data.id ||
          !("sequence" in data) ||
          !Number.isInteger(data.sequence) ||
          data.sequence < 1
        : !("thread" in data) ||
          !data.thread?.id ||
          !Array.isArray(data.messages))
    )
      throw new Error("发送结果暂时无法确认，请重试。");
    return data;
  } finally {
    timedRequest.dispose();
    if (scope.current() && sendRequest === request) {
      feedbackState.sending = false;
      sendRequest = undefined;
    }
  }
}

/** Only acknowledge the highest message that has actually been displayed. */
export function markFeedbackRead(
  id: string,
  throughSequence: number,
): Promise<void> {
  const scope = captureScope();
  if (!scope.authenticated || throughSequence <= (readThrough.get(id) ?? 0))
    return Promise.resolve();
  const key = `${id}:${throughSequence}`;
  const existing = readRequests.get(key);
  if (existing) return existing;
  const pending = (async () => {
    try {
      await authenticatedAccountRequest<void>(
        `/me/feedback/${encodeURIComponent(id)}/read`,
        {
          method: "POST",
          body: JSON.stringify({ throughSequence }),
        },
      );
      if (!scope.current()) return;
      readThrough.set(id, Math.max(readThrough.get(id) ?? 0, throughSequence));
      feedbackState.readError = "";
      await refreshFeedback(feedbackState.result?.page ?? 0, true);
    } catch (cause) {
      if (scope.current())
        feedbackState.readError = feedbackErrorMessage(
          cause,
          "已读状态未同步，请重试。",
        );
    }
  })().finally(() => {
    if (readRequests.get(key) === pending) readRequests.delete(key);
  });
  readRequests.set(key, pending);
  return pending;
}

interface FeedbackPollSubscriber {
  onScopeChange?: () => void;
  refresh?: () => void;
}
const feedbackPollers = new Set<FeedbackPollSubscriber>();
let disposeSharedPolling: (() => void) | undefined;

function runSharedPolling() {
  let disposed = false;
  const refresh = () => {
    if (disposed || !accountId() || document.visibilityState === "hidden")
      return;
    void refreshFeedback(feedbackState.result?.page ?? 0, true);
    for (const subscriber of feedbackPollers) subscriber.refresh?.();
  };
  const stop = watch(
    () => [authState.status, authState.user?.id, authState.accessToken],
    () => {
      resetFeedback();
      for (const subscriber of feedbackPollers) subscriber.onScopeChange?.();
      if (!disposed && accountId() && document.visibilityState !== "hidden")
        void refreshFeedback(0);
    },
    { immediate: true, flush: "sync" },
  );
  const timer = setInterval(refresh, 30_000);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("online", refresh);
  return () => {
    disposed = true;
    stop();
    clearInterval(timer);
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("online", refresh);
    resetFeedback();
  };
}

/** Shared 30s poller; the last caller leaving stops requests and erases cache. */
export function startFeedbackPolling(
  onScopeChange?: () => void,
  refreshDetail?: () => void,
) {
  const subscriber: FeedbackPollSubscriber = {
    onScopeChange,
    refresh: refreshDetail,
  };
  feedbackPollers.add(subscriber);
  if (!disposeSharedPolling) disposeSharedPolling = runSharedPolling();
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    feedbackPollers.delete(subscriber);
    if (!feedbackPollers.size) {
      disposeSharedPolling?.();
      disposeSharedPolling = undefined;
    }
  };
}
