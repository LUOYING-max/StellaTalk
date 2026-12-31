<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ArrowLeft,
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  Mail,
  ShieldCheck,
  UserRound,
} from "lucide-vue-next";
import {
  AuthApiError,
  authState,
  initializeAuth,
  loginAccount,
  registerAccount,
  requestPasswordReset,
  resendVerificationCode,
  resetAccountPassword,
  verifyAccountEmail,
} from "../../core/auth/session";
import { recordLegalConsent } from "../../core/legal/consent";

type AuthMode = "login" | "register" | "verify" | "forgot";
const AUTH_DRAFT_KEY = "stellatalk:auth:legal-draft:v1";
interface AuthDraft {
  mode: "login" | "register" | "verify";
  identifier: string;
  username: string;
  email: string;
}

function readAuthDraft(): AuthDraft | undefined {
  try {
    const text = sessionStorage.getItem(AUTH_DRAFT_KEY);
    sessionStorage.removeItem(AUTH_DRAFT_KEY);
    if (!text) return;
    const draft = JSON.parse(text) as AuthDraft & { savedAt?: number };
    if (
      !draft ||
      !["login", "register", "verify"].includes(draft.mode) ||
      typeof draft.savedAt !== "number" ||
      draft.savedAt > Date.now() ||
      Date.now() - draft.savedAt > 15 * 60_000 ||
      typeof draft.identifier !== "string" ||
      draft.identifier.length > 254 ||
      typeof draft.username !== "string" ||
      draft.username.length > 64 ||
      typeof draft.email !== "string" ||
      draft.email.length > 254
    )
      return;
    return {
      mode: draft.mode,
      identifier: draft.identifier,
      username: draft.username,
      email: draft.email,
    };
  } catch {
    return;
  }
}

const router = useRouter();
const route = useRoute();
const onboardingQuery = computed(() =>
  route.query.onboarding === "1" ? { onboarding: "1" } : {},
);
const legalQuery = computed(() => ({
  from: "login",
  ...onboardingQuery.value,
}));
const draft = readAuthDraft();
const mode = ref<AuthMode>(draft?.mode ?? "login");
const agreedToLegal = ref(false);
const busy = ref(false);
const errorMessage = ref("");
const notice = ref(authState.bootstrapError);
async function retrySession() {
  if (busy.value) return;
  busy.value = true;
  try {
    if (await initializeAuth(true) === "authenticated") await router.replace("/chats");
    notice.value = authState.bootstrapError;
  } finally {
    busy.value = false;
  }
}
const showPassword = ref(false);
const resendSeconds = ref(0);
const form = reactive({
  username: draft?.username ?? "",
  email: draft?.email ?? "",
  identifier: draft?.identifier ?? "",
  password: "",
  confirmPassword: "",
  code: "",
});
const usernamePattern = String.raw`[\p{Script=Han}A-Za-z0-9_.\-]{3,32}`;
const usernameRegex = new RegExp(`^${usernamePattern}$`, "u");
const showAuthPromo = false;
const heading = computed(
  () =>
    ({
      login: "樱绊永远都在",
      register: "创建你的账号",
      verify: "验证邮箱",
      forgot: "重置密码",
    })[mode.value],
);
const subtitle = computed(
  () =>
    ({
      login: showAuthPromo ? "登录 樱绊，继续和你的 AI 伙伴聊天" : "",
      register: "一个邮箱，就能开启属于你的 樱绊",
      verify: "输入发送至邮箱的六位验证码",
      forgot: "验证邮箱后，为账号设置一个新密码",
    })[mode.value],
);
const passwordLabel = computed(() =>
  mode.value === "register" ? "密码（至少 10 个字符）" : "密码",
);
const timerLabel = computed(() => {
  const minutes = Math.floor(resendSeconds.value / 60);
  const seconds = resendSeconds.value % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
});
let resendTimer: ReturnType<typeof setInterval> | undefined;

function visitLegal(event: MouseEvent) {
  if (busy.value) {
    event.preventDefault();
    return;
  }
  try {
    sessionStorage.setItem(
      AUTH_DRAFT_KEY,
      JSON.stringify({
        mode: mode.value,
        identifier: form.identifier,
        username: form.username,
        email: form.email,
        savedAt: Date.now(),
      }),
    );
  } catch {
    /* Reading the agreements must remain available if storage is blocked. */
  }
  form.password = "";
  form.confirmPassword = "";
  form.code = "";
  showPassword.value = false;
  agreedToLegal.value = false;
}

function requireLegalAgreement() {
  if (agreedToLegal.value) return true;
  errorMessage.value = "请先阅读并同意《用户协议》和《隐私政策》。";
  return false;
}

watch(
  [() => form.identifier, () => form.username, () => form.email],
  () => {
    agreedToLegal.value = false;
  },
  { flush: "sync" },
);

function startResendCooldown(seconds = 60) {
  resendSeconds.value = seconds;
  if (resendTimer) clearInterval(resendTimer);
  resendTimer = setInterval(() => {
    resendSeconds.value = Math.max(0, resendSeconds.value - 1);
    if (!resendSeconds.value && resendTimer) {
      clearInterval(resendTimer);
      resendTimer = undefined;
    }
  }, 1000);
}

function explain(error: unknown) {
  if (error instanceof AuthApiError) {
    if (error.code === "SERVICE_UNAVAILABLE")
      return `${error.message}本地验证码会显示在后端控制台。`;
    if (error.code === "EMAIL_DELIVERY_FAILED")
      return `${error.message}请检查 SMTP 配置，或查看开发后端控制台。`;
    return error.message;
  }
  return error instanceof Error ? error.message : "请求未能完成，请重试。";
}

function switchMode(next: AuthMode) {
  if (next === "forgot" && form.identifier.includes("@"))
    form.email = form.identifier.trim();
  mode.value = next;
  agreedToLegal.value = false;
  busy.value = false;
  errorMessage.value = "";
  notice.value = "";
}

function passwordProblem(password: string) {
  if (Array.from(password).length < 10) return "密码至少需要 10 个字符。";
  if (new TextEncoder().encode(password).length > 72)
    return "密码的 UTF-8 长度不能超过 72 字节。";
  return "";
}

function validateRegistration() {
  if (!usernameRegex.test(form.username.trim()))
    return "用户名须为 3–32 个字符，可使用中文、英文字母、数字、点、下划线或连字符。";
  if (
    form.email.trim().length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())
  )
    return "请输入有效邮箱地址。";
  const invalidPassword = passwordProblem(form.password);
  if (invalidPassword) return invalidPassword;
  if (form.password !== form.confirmPassword) return "两次输入的密码不一致。";
  return "";
}

async function submitLogin() {
  if (busy.value) return;
  errorMessage.value = "";
  notice.value = "";
  if (!requireLegalAgreement()) return;
  if (!form.identifier.trim() || !form.password) {
    errorMessage.value = "请输入用户名或邮箱和密码。";
    return;
  }
  const acceptedAtSubmit = agreedToLegal.value;
  busy.value = true;
  try {
    const account = await loginAccount(form.identifier.trim(), form.password);
    const accountId = authState.user?.id;
    if (acceptedAtSubmit && accountId && account?.id === accountId)
      recordLegalConsent(accountId);
    await router.replace({ path: "/chats", query: onboardingQuery.value });
  } catch (error) {
    if (error instanceof AuthApiError && error.code === "EMAIL_NOT_VERIFIED") {
      const accepted = agreedToLegal.value;
      form.email = form.identifier.includes("@")
        ? form.identifier.trim()
        : form.email;
      mode.value = "verify";
      agreedToLegal.value = accepted;
    }
    errorMessage.value = explain(error);
  } finally {
    busy.value = false;
  }
}

async function submitRegistration() {
  if (busy.value) return;
  errorMessage.value = "";
  notice.value = "";
  if (!requireLegalAgreement()) return;
  const problem = validateRegistration();
  if (problem) {
    errorMessage.value = problem;
    return;
  }
  busy.value = true;
  try {
    await registerAccount({
      username: form.username.trim(),
      email: form.email.trim(),
      password: form.password,
      displayName: form.username.trim(),
    });
    mode.value = "verify";
    notice.value = "验证码已发送到对应邮箱。";
    errorMessage.value = "";
    startResendCooldown();
  } catch (error) {
    errorMessage.value = explain(error);
  } finally {
    busy.value = false;
  }
}

async function submitVerification() {
  if (busy.value) return;
  errorMessage.value = "";
  notice.value = "";
  if (!requireLegalAgreement()) return;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
    errorMessage.value = "请输入注册时使用的邮箱。";
    return;
  }
  if (!/^\d{6}$/.test(form.code.trim())) {
    errorMessage.value = "请输入邮件中的 6 位验证码。";
    return;
  }
  busy.value = true;
  try {
    await verifyAccountEmail(form.email.trim(), form.code.trim());
    mode.value = "login";
    agreedToLegal.value = false;
    form.identifier = form.email.trim();
    form.password = "";
    form.confirmPassword = "";
    form.code = "";
    notice.value = "邮箱验证完成，请登录。";
    errorMessage.value = "";
    resendSeconds.value = 0;
  } catch (error) {
    errorMessage.value = explain(error);
  } finally {
    busy.value = false;
  }
}

async function resendCode() {
  if (resendSeconds.value || busy.value) return;
  errorMessage.value = "";
  notice.value = "";
  if (!form.email.trim()) {
    errorMessage.value = "请先输入注册邮箱。";
    return;
  }
  busy.value = true;
  try {
    await resendVerificationCode(form.email.trim());
    notice.value = "如果账号需要验证，验证码会发送到对应邮箱。";
    startResendCooldown();
  } catch (error) {
    errorMessage.value = explain(error);
  } finally {
    busy.value = false;
  }
}

async function sendResetCode() {
  if (resendSeconds.value || busy.value) return;
  errorMessage.value = "";
  notice.value = "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
    errorMessage.value = "请输入注册时使用的邮箱。";
    return;
  }
  busy.value = true;
  try {
    await requestPasswordReset(form.email.trim());
    notice.value = "如果账号信息可用，密码重置验证码会发送到对应邮箱。";
    startResendCooldown();
  } catch (error) {
    errorMessage.value = explain(error);
  } finally {
    busy.value = false;
  }
}

async function submitReset() {
  errorMessage.value = "";
  notice.value = "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
    errorMessage.value = "请输入注册时使用的邮箱。";
    return;
  }
  if (!/^\d{6}$/.test(form.code.trim())) {
    errorMessage.value = "请输入邮件中的 6 位验证码。";
    return;
  }
  const invalidPassword = passwordProblem(form.password);
  if (invalidPassword) {
    errorMessage.value = invalidPassword;
    return;
  }
  if (form.password !== form.confirmPassword) {
    errorMessage.value = "两次输入的密码不一致。";
    return;
  }
  busy.value = true;
  try {
    await resetAccountPassword(
      form.email.trim(),
      form.code.trim(),
      form.password,
    );
    mode.value = "login";
    form.identifier = form.email.trim();
    form.password = "";
    form.confirmPassword = "";
    form.code = "";
    resendSeconds.value = 0;
    if (resendTimer) {
      clearInterval(resendTimer);
      resendTimer = undefined;
    }
    notice.value = "密码已重置，请使用新密码登录。";
  } catch (error) {
    errorMessage.value = explain(error);
  } finally {
    busy.value = false;
  }
}

onUnmounted(() => {
  if (resendTimer) clearInterval(resendTimer);
  form.password = "";
  form.confirmPassword = "";
  form.code = "";
  agreedToLegal.value = false;
});
</script>

<template>
  <main class="auth-page">
    <aside class="auth-visual" aria-label="樱绊">
      <div class="auth-visual-brand">
        <span class="auth-visual-mark"
          ><img src="/favicon.png" alt="" width="42" height="42"
        /></span>
        <span>
          <strong>樱绊</strong>
        </span>
      </div>

      <div v-if="showAuthPromo" class="auth-visual-copy">
        <p class="auth-visual-kicker"><span></span> A SPACE OF YOUR OWN</p>
        <p class="auth-visual-title">
          让每一次对话，<br /><strong>都有回响。</strong>
        </p>
        <p class="auth-visual-subtitle">熟悉的声音，一直都在。</p>
      </div>

      <p v-if="showAuthPromo" class="auth-visual-caption">
        樱绊 <span>·</span> 与 AI 伙伴的每一次相遇
      </p>
    </aside>

    <section class="auth-panel" aria-labelledby="auth-title">
      <button
        v-if="mode !== 'login'"
        class="auth-back"
        type="button"
        @click="switchMode('login')"
      >
        <ArrowLeft :size="17" />
        <span>返回登录</span>
      </button>

      <div class="auth-brand" aria-label="樱绊">
        <span class="auth-logo"
          ><img src="/favicon.png" alt="" width="44" height="44"
        /></span>
        <span class="auth-brand-text">
          <strong>樱绊</strong>
          <small>AI 伙伴</small>
        </span>
      </div>

      <div class="auth-heading">
        <h1 id="auth-title">{{ heading }}</h1>
        <p v-if="subtitle" class="auth-subtitle">{{ subtitle }}</p>
      </div>

      <form
        v-if="mode === 'login'"
        class="auth-form"
        @submit.prevent="submitLogin"
      >
        <label class="auth-field">
          <span>用户名或邮箱</span>
          <span class="auth-input-wrap"
            ><UserRound :size="18" /><input
              v-model="form.identifier"
              name="identifier"
              autocomplete="username"
              placeholder="输入用户名或邮箱"
              required
              :disabled="busy"
          /></span>
        </label>
        <label class="auth-field">
          <span>{{ passwordLabel }}</span>
          <span class="auth-input-wrap"
            ><LockKeyhole :size="18" /><input
              v-model="form.password"
              name="password"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="current-password"
              maxlength="256"
              placeholder="输入密码"
              required
              :disabled="busy" /><button
              class="auth-password-toggle"
              type="button"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              @click="showPassword = !showPassword"
            >
              <EyeOff v-if="showPassword" :size="17" /><Eye
                v-else
                :size="17"
              /></button
          ></span>
        </label>
        <p class="auth-forgot">
          <button type="button" @click="switchMode('forgot')">
            忘记密码？
          </button>
        </p>
        <div class="auth-consent">
          <input
            id="login-legal-consent"
            v-model="agreedToLegal"
            type="checkbox"
            :disabled="busy"
            aria-label="我已阅读并同意用户协议和隐私政策"
          />
          <p>
            <label for="login-legal-consent">我已阅读并同意</label
            ><RouterLink
              :to="{ path: '/legal/terms', query: legalQuery }"
              :aria-disabled="busy"
              @click.capture="visitLegal"
              >《用户协议》</RouterLink
            ><span>和</span
            ><RouterLink
              :to="{ path: '/legal/privacy', query: legalQuery }"
              :aria-disabled="busy"
              @click.capture="visitLegal"
              >《隐私政策》</RouterLink
            >
          </p>
        </div>
        <p v-if="errorMessage" class="auth-message is-error" role="alert">
          {{ errorMessage }}
        </p>
        <p v-if="notice" class="auth-message is-notice" role="status">
          {{ notice }}
        </p>
        <button
          v-if="authState.status === 'unavailable'"
          class="btn secondary"
          type="button"
          :disabled="busy"
          @click="retrySession"
        >
          重新连接账号
        </button>
        <button
          class="auth-submit auth-login-submit"
          type="submit"
          :disabled="busy"
        >
          <LoaderCircle v-if="busy" class="auth-spinner" :size="18" /><span>{{
            busy ? "正在登录" : "登录"
          }}</span>
        </button>
        <p class="auth-safe">
          <ShieldCheck :size="14" />账号信息仅用于登录 樱绊
        </p>
        <p class="auth-switch">
          还没有账号？
          <button type="button" @click="switchMode('register')">
            新用户注册
          </button>
        </p>
      </form>

      <form
        v-else-if="mode === 'register'"
        class="auth-form"
        @submit.prevent="submitRegistration"
      >
        <label class="auth-field"
          ><span>用户名</span
          ><span class="auth-input-wrap"
            ><UserRound :size="18" /><input
              v-model="form.username"
              name="username"
              autocomplete="username"
              maxlength="64"
              :pattern="usernamePattern"
              placeholder="3–32 个字符，支持中文"
              required
              :disabled="busy" /></span
        ></label>
        <label class="auth-field"
          ><span>邮箱</span
          ><span class="auth-input-wrap"
            ><Mail :size="18" /><input
              v-model="form.email"
              name="email"
              type="email"
              autocomplete="email"
              maxlength="254"
              placeholder="name@example.com"
              required
              :disabled="busy" /></span
        ></label>
        <label class="auth-field"
          ><span>密码</span
          ><span class="auth-input-wrap"
            ><LockKeyhole :size="18" /><input
              v-model="form.password"
              name="new-password"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="new-password"
              maxlength="256"
              placeholder="至少 10 个字符"
              required
              :disabled="busy" /><button
              class="auth-password-toggle"
              type="button"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              @click="showPassword = !showPassword"
            >
              <EyeOff v-if="showPassword" :size="17" /><Eye
                v-else
                :size="17"
              /></button></span
        ></label>
        <label class="auth-field"
          ><span>确认密码</span
          ><span class="auth-input-wrap"
            ><LockKeyhole :size="18" /><input
              v-model="form.confirmPassword"
              name="confirm-password"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="new-password"
              maxlength="256"
              placeholder="再次输入密码"
              required
              :disabled="busy" /></span
        ></label>
        <div class="auth-consent">
          <input
            id="register-legal-consent"
            v-model="agreedToLegal"
            type="checkbox"
            :disabled="busy"
            aria-label="我已阅读并同意用户协议和隐私政策"
          />
          <p>
            <label for="register-legal-consent">我已阅读并同意</label
            ><RouterLink
              :to="{ path: '/legal/terms', query: legalQuery }"
              :aria-disabled="busy"
              @click.capture="visitLegal"
              >《用户协议》</RouterLink
            ><span>和</span
            ><RouterLink
              :to="{ path: '/legal/privacy', query: legalQuery }"
              :aria-disabled="busy"
              @click.capture="visitLegal"
              >《隐私政策》</RouterLink
            >
          </p>
        </div>
        <p v-if="errorMessage" class="auth-message is-error" role="alert">
          {{ errorMessage }}
        </p>
        <p v-if="notice" class="auth-message is-notice" role="status">
          {{ notice }}
        </p>
        <button class="auth-submit" type="submit" :disabled="busy">
          <LoaderCircle v-if="busy" class="auth-spinner" :size="18" /><span>{{
            busy ? "正在创建" : "注册"
          }}</span>
        </button>
        <p class="auth-safe">
          <ShieldCheck :size="14" />注册后会向邮箱发送验证码
        </p>
        <p class="auth-switch">
          已有账号？
          <button type="button" @click="switchMode('login')">返回登录</button>
        </p>
      </form>

      <form
        v-else-if="mode === 'verify'"
        class="auth-form"
        @submit.prevent="submitVerification"
      >
        <label class="auth-field"
          ><span>注册邮箱</span
          ><span class="auth-input-wrap"
            ><Mail :size="18" /><input
              v-model="form.email"
              name="email"
              type="email"
              autocomplete="email"
              maxlength="254"
              placeholder="注册时使用的邮箱"
              required
              :disabled="busy" /></span
        ></label>
        <label class="auth-field"
          ><span>邮箱验证码</span
          ><span class="auth-input-wrap"
            ><LockKeyhole :size="18" /><input
              v-model="form.code"
              name="code"
              inputmode="numeric"
              autocomplete="one-time-code"
              pattern="[0-9]{6}"
              maxlength="6"
              placeholder="输入 6 位验证码"
              required
              :disabled="busy"
            /><button
              class="auth-resend"
              type="button"
              :disabled="busy || resendSeconds > 0"
              @click="resendCode"
            >
              {{ resendSeconds ? timerLabel : "重新发送" }}
            </button></span
          ></label
        >
        <p v-if="errorMessage" class="auth-message is-error" role="alert">
          {{ errorMessage }}
        </p>
        <p v-if="notice" class="auth-message is-notice" role="status">
          {{ notice }}
        </p>
        <button class="auth-submit" type="submit" :disabled="busy">
          <LoaderCircle v-if="busy" class="auth-spinner" :size="18" /><span>{{
            busy ? "正在验证" : "验证邮箱"
          }}</span>
        </button>
        <div class="auth-consent">
          <input
            id="verify-legal-consent"
            v-model="agreedToLegal"
            type="checkbox"
            :disabled="busy"
            aria-label="我已阅读并同意用户协议和隐私政策"
          />
          <p>
            <label for="verify-legal-consent">我已阅读并同意</label
            ><RouterLink
              :to="{ path: '/legal/terms', query: legalQuery }"
              :aria-disabled="busy"
              @click.capture="visitLegal"
              >《用户协议》</RouterLink
            ><span>和</span
            ><RouterLink
              :to="{ path: '/legal/privacy', query: legalQuery }"
              :aria-disabled="busy"
              @click.capture="visitLegal"
              >《隐私政策》</RouterLink
            >
          </p>
        </div>
        <p class="auth-switch">验证完成后，使用邮箱或用户名登录。</p>
      </form>

      <form v-else class="auth-form" @submit.prevent="submitReset">
        <label class="auth-field"
          ><span>注册邮箱</span
          ><span class="auth-input-wrap"
            ><Mail :size="18" /><input
              v-model="form.email"
              name="reset-email"
              type="email"
              autocomplete="email"
              maxlength="254"
              placeholder="注册时使用的邮箱"
              required
              :disabled="busy" /></span
        ></label>
        <label class="auth-field"
          ><span>邮箱验证码</span
          ><span class="auth-input-wrap"
            ><LockKeyhole :size="18" /><input
              v-model="form.code"
              name="reset-code"
              inputmode="numeric"
              autocomplete="one-time-code"
              pattern="[0-9]{6}"
              maxlength="6"
              placeholder="输入 6 位验证码"
              required
              :disabled="busy"
            /><button
              class="auth-resend"
              type="button"
              :disabled="busy || resendSeconds > 0"
              @click="sendResetCode"
            >
              {{ resendSeconds ? timerLabel : "发送验证码" }}
            </button></span
          ></label
        >
        <label class="auth-field"
          ><span>新密码（至少 10 个字符）</span
          ><span class="auth-input-wrap"
            ><LockKeyhole :size="18" /><input
              v-model="form.password"
              name="reset-password"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="new-password"
              maxlength="256"
              placeholder="至少 10 个字符"
              required
              :disabled="busy" /><button
              class="auth-password-toggle"
              type="button"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              @click="showPassword = !showPassword"
            >
              <EyeOff v-if="showPassword" :size="17" /><Eye
                v-else
                :size="17"
              /></button></span
        ></label>
        <label class="auth-field"
          ><span>确认新密码</span
          ><span class="auth-input-wrap"
            ><LockKeyhole :size="18" /><input
              v-model="form.confirmPassword"
              name="reset-confirm-password"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="new-password"
              maxlength="256"
              placeholder="再次输入新密码"
              required
              :disabled="busy" /></span
        ></label>
        <p v-if="errorMessage" class="auth-message is-error" role="alert">
          {{ errorMessage }}
        </p>
        <p v-if="notice" class="auth-message is-notice" role="status">
          {{ notice }}
        </p>
        <button class="auth-submit" type="submit" :disabled="busy">
          <LoaderCircle v-if="busy" class="auth-spinner" :size="18" /><span>{{
            busy ? "正在重置" : "重置密码"
          }}</span>
        </button>
        <p class="auth-switch">
          想起密码了？
          <button type="button" @click="switchMode('login')">返回登录</button>
        </p>
      </form>

      <p v-if="showAuthPromo" class="auth-footnote">
        樱绊 · 与 AI 伙伴的每一次相遇
      </p>
    </section>

  </main>
</template>

<style scoped>
.auth-consent {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-height: 44px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.8;
}
.auth-consent > input {
  flex: none;
  width: 17px;
  height: 17px;
  margin: 13px 0 0;
  accent-color: var(--accent);
  cursor: pointer;
}
.auth-consent > p {
  margin: 0;
  padding-block: 10px;
}
.auth-consent label {
  cursor: pointer;
}
.auth-consent a {
  color: var(--ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.auth-consent a:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
  border-radius: 2px;
}
.auth-page {
  /* Keep the authentication route independent of the selected workspace theme. */
  --bg: #ffffff;
  --panel: #ffffff;
  --ink: #2d2929;
  --muted: #7d7478;
  --accent: #9a5b6b;
  --accent-hover: #864c5d;
  --on-accent: #ffffff;
  --soft: #fcfaf9;
  --line: #e9e2e4;
  --auth-button: #2e292d;
  --auth-button-hover: #494047;
  --danger: #bd4848;
  --gold: #ae8052;
  --auth-accent: var(--accent);
  --auth-accent-hover: var(--accent-hover);
  --auth-accent-soft: #ad617414;
  color-scheme: light;
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  height: 100dvh;
  min-height: 0;
  overflow: hidden;
  overscroll-behavior: none;
  padding: max(24px, env(safe-area-inset-top)) 20px
    max(20px, env(safe-area-inset-bottom));
  color: var(--ink);
  background: #fff;
  font-family: inherit;
}
.auth-panel {
  position: relative;
  box-sizing: border-box;
  width: min(100%, 400px);
  padding: 30px 34px 24px;
  border: 1px solid color-mix(in srgb, var(--line) 72%, transparent);
  border-radius: 18px;
  background: var(--panel);
  box-shadow:
    0 24px 70px rgba(0, 0, 0, 0.08),
    0 4px 14px rgba(0, 0, 0, 0.035);
}
.auth-back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  margin: -10px 0 6px -6px;
  padding: 0 6px;
  border: 0;
  color: var(--muted);
  background: transparent;
  font-size: 12px;
}
.auth-back:hover {
  color: var(--ink);
}
.auth-brand {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 11px;
}
.auth-logo {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 13px;
  color: #fff;
  background: transparent;
  box-shadow: none;
  overflow: hidden;
}
.auth-logo img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: inherit;
}
.auth-brand-text {
  display: grid;
  gap: 1px;
  text-align: left;
}
.auth-brand-text strong {
  color: var(--ink);
  font-size: 18px;
  font-weight: 650;
  font-family: "Noto Serif SC", "Songti SC", "STSong", "SimSun", serif;
  letter-spacing: 0.02em;
}
.auth-brand-text small {
  color: var(--muted);
  font-size: 9.5px;
  font-weight: 500;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}
.auth-heading {
  margin: 20px 0 22px;
  text-align: left;
}
.auth-heading h1 {
  margin: 0;
  color: var(--ink);
  font-size: 23px;
  font-weight: 650;
  line-height: 1.35;
}
.auth-subtitle {
  margin: 7px 0 0;
  color: var(--muted);
  font-size: 12.5px;
  line-height: 1.6;
}
.auth-form {
  display: grid;
  gap: 15px;
}
.auth-field {
  display: grid;
  gap: 7px;
  color: var(--ink);
  font-size: 12px;
  font-weight: 550;
}
.auth-input-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
  box-sizing: border-box;
  min-height: 48px;
  padding: 0 13px;
  border: 1px solid var(--line);
  border-radius: 11px;
  color: var(--muted);
  background: var(--soft);
  transition:
    border-color 0.16s,
    background-color 0.16s,
    box-shadow 0.16s;
}
.auth-input-wrap:focus-within {
  border-color: var(--auth-accent);
  background: var(--panel);
  box-shadow: 0 0 0 3px var(--auth-accent-soft);
}
.auth-input-wrap > svg {
  flex: 0 0 auto;
  transition: color 0.16s;
}
.auth-input-wrap:focus-within > svg {
  color: var(--auth-accent);
}
.auth-input-wrap input {
  width: 100%;
  min-width: 0;
  height: 46px;
  padding: 0;
  border: 0;
  outline: 0;
  color: var(--ink);
  background: transparent;
  font-size: 13.5px;
}
.auth-input-wrap input::placeholder {
  color: var(--muted);
  opacity: 0.75;
}
.auth-input-wrap input:disabled {
  opacity: 0.65;
}
.auth-password-toggle {
  display: grid;
  flex: 0 0 30px;
  place-items: center;
  width: 30px;
  height: 32px;
  padding: 0;
  border: 0;
  color: var(--muted);
  background: transparent;
}
.auth-password-toggle:hover {
  color: var(--auth-accent);
}
.auth-resend {
  flex: 0 0 auto;
  min-height: 30px;
  padding: 0 2px 0 11px;
  border: 0;
  border-left: 1px solid var(--line);
  color: var(--auth-accent);
  background: transparent;
  font-size: 12px;
  font-weight: 550;
}
.auth-resend:disabled {
  color: var(--muted);
  opacity: 0.8;
}
.auth-forgot {
  margin: -7px 0 0;
  text-align: right;
}
.auth-forgot button {
  padding: 2px;
  border: 0;
  color: var(--auth-accent);
  background: transparent;
  font-size: 12px;
}
.auth-forgot button:hover {
  text-decoration: underline;
}
.auth-message {
  margin: -2px 0 0;
  font-size: 12px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.is-error {
  color: var(--danger);
}
.is-notice {
  color: var(--muted);
}
.auth-submit {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  box-sizing: border-box;
  width: 100%;
  min-height: 48px;
  margin-top: 2px;
  overflow: hidden;
  border: 0;
  border-radius: 11px;
  color: #fff;
  background-color: var(--auth-button);
  background-image: linear-gradient(
    135deg,
    #3b3b3b 0%,
    #303030 52%,
    #232323 100%
  );
  isolation: isolate;
  font-size: 14.5px;
  font-weight: 600;
  letter-spacing: 0.05em;
  box-shadow:
    0 13px 28px rgba(0, 0, 0, 0.18),
    inset 0 1px 0 rgba(255, 255, 255, 0.14);
  transition:
    box-shadow 0.2s,
    filter 0.2s,
    transform 0.1s;
}
.auth-submit > * {
  position: relative;
  z-index: 2;
}
.auth-submit::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 0;
  background: linear-gradient(
    115deg,
    transparent 30%,
    rgba(255, 255, 255, 0.32) 45%,
    transparent 60%
  );
  transform: translateX(-125%);
  transition: transform 0.65s ease;
  pointer-events: none;
}
.auth-submit:hover:not(:disabled) {
  filter: brightness(1.08);
  box-shadow:
    0 16px 34px rgba(0, 0, 0, 0.24),
    inset 0 1px 0 rgba(255, 255, 255, 0.2);
  transform: translateY(-1px);
}
.auth-submit:hover:not(:disabled)::before {
  transform: translateX(125%);
}
.auth-submit:focus-visible {
  outline: 2px solid rgba(48, 48, 48, 0.35);
  outline-offset: 3px;
}
.auth-submit:active:not(:disabled) {
  transform: translateY(1px);
}
.auth-submit:disabled {
  opacity: 0.62;
  box-shadow: none;
}
.auth-submit:disabled::before {
  display: none;
}
.auth-spinner {
  animation: auth-spin 1s linear infinite;
}
.auth-safe {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  margin: -3px 0 0;
  color: var(--muted);
  font-size: 10.5px;
}
.auth-safe svg {
  color: var(--auth-accent);
}
.auth-switch {
  margin: 1px 0 0;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}
.auth-switch button {
  padding: 2px 3px;
  border: 0;
  color: var(--auth-accent);
  background: transparent;
  font-size: inherit;
  font-weight: 600;
}
.auth-switch button:hover {
  text-decoration: underline;
}
.auth-footnote {
  margin: 20px 0 0;
  color: var(--muted);
  font-size: 10px;
  letter-spacing: 0.08em;
  text-align: center;
  opacity: 0.8;
}
/* Match the official site's rose accents and warm surfaces. */
.auth-page {
  grid-template-columns: minmax(0, 1.12fr) minmax(420px, 0.88fr);
  grid-template-rows: minmax(0, 1fr) auto;
  place-items: stretch;
  padding: 0;
  background: #fff;
}
.auth-visual {
  position: relative;
  display: flex;
  flex-direction: column;
  grid-column: 1;
  grid-row: 1 / -1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  padding: 54px 64px 36px;
  color: #f4f1ea;
  background-color: #aec4c9;
  background-image:
    linear-gradient(180deg, #614c541a 0%, #302b3b08 40%, #302b3b40 100%),
    url("/images/auth-coast.webp");
  background-position: center 48%;
  background-size: cover;
  background-repeat: no-repeat;
}
.auth-visual-brand {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 12px;
}
.auth-visual-mark {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  border-radius: 12px;
  color: #fff;
  background: rgba(255, 255, 255, 0.09);
  box-shadow:
    0 0 26px rgba(255, 255, 255, 0.12),
    inset 0 1px 0 rgba(255, 255, 255, 0.18);
  backdrop-filter: blur(8px);
  overflow: hidden;
}
.auth-visual-mark img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: inherit;
}
.auth-visual-brand > span:last-child {
  display: grid;
  gap: 1px;
}
.auth-visual-brand strong {
  color: #fff;
  text-shadow: 0 1px 8px rgba(20, 49, 55, 0.45);
  font-size: 16px;
  font-weight: 650;
  font-family: "Noto Serif SC", "Songti SC", "STSong", "SimSun", serif;
  letter-spacing: 0.08em;
}
.auth-visual-brand small {
  color: rgba(247, 244, 238, 0.45);
  font-size: 9px;
  font-weight: 600;
}
.auth-visual-copy {
  position: relative;
  z-index: 1;
  width: min(100%, 360px);
  margin: auto 0;
  padding: 30px 0 155px;
  animation: auth-copy-enter 0.8s cubic-bezier(0.2, 0.7, 0.2, 1) both;
}
.auth-visual-kicker {
  display: flex;
  align-items: center;
  gap: 9px;
  margin: 0 0 22px;
  color: #747474;
  font-size: 10px;
  font-weight: 650;
}
.auth-visual-kicker span {
  width: 14px;
  height: 1px;
  background: #bdbdbd;
}
.auth-visual-title {
  margin: 0;
  color: #242424;
  font-size: 43px;
  font-weight: 450;
  line-height: 1.42;
  overflow-wrap: anywhere;
}
.auth-visual-title strong {
  color: #303030;
  font-weight: 650;
}
.auth-visual-subtitle {
  margin: 17px 0 0;
  color: #747474;
  font-size: 13px;
}
.auth-visual-art {
  position: absolute;
  right: 1%;
  bottom: -38px;
  width: min(54%, 470px);
  aspect-ratio: 1;
  object-fit: contain;
  mix-blend-mode: multiply;
  pointer-events: none;
  animation: auth-art-enter 1.05s cubic-bezier(0.18, 0.68, 0.24, 1) both;
}
.auth-visual-caption {
  position: relative;
  z-index: 1;
  margin: 0;
  color: #747474;
  font-size: 10px;
}
.auth-visual-caption span {
  margin: 0 4px;
  color: #9a9a9a;
}
.auth-panel {
  grid-column: 2;
  grid-row: 1;
  justify-self: center;
  align-self: center;
  width: min(100%, 400px);
  max-height: 100%;
  overflow-y: auto;
  padding: 32px 28px 28px;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  animation: auth-panel-enter 0.72s cubic-bezier(0.2, 0.7, 0.2, 1) 0.08s both;
}
.auth-brand {
  display: none;
}
.auth-back {
  min-height: 36px;
  margin: 0 0 22px -8px;
  padding: 0 8px;
  border-radius: 8px;
  transition:
    color 0.16s,
    background-color 0.16s;
}
.auth-back:hover {
  background: #f5f5f5;
}
.auth-heading {
  margin: 0 0 29px;
}
.auth-heading h1 {
  font-size: 28px;
  font-weight: 650;
  line-height: 1.3;
}
.auth-subtitle {
  margin-top: 9px;
  font-size: 13px;
  line-height: 1.75;
}
.auth-form {
  gap: 16px;
}
.auth-field {
  gap: 7px;
  color: #696065;
  font-size: 12px;
  font-weight: 600;
}
.auth-input-wrap {
  gap: 11px;
  min-height: 51px;
  padding: 0 14px;
  border-radius: 11px;
  background: var(--soft);
}
.auth-input-wrap > svg {
  width: 17px;
  height: 17px;
}
.auth-input-wrap input {
  height: 49px;
  font-size: 14px;
}
.auth-input-wrap input::placeholder {
  color: #a59a9f;
  opacity: 1;
}
.auth-password-toggle {
  border-radius: 7px;
}
.auth-password-toggle:focus-visible,
.auth-resend:focus-visible,
.auth-forgot button:focus-visible,
.auth-switch button:focus-visible,
.auth-back:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.auth-resend {
  color: var(--accent);
}
.auth-forgot {
  margin-top: -8px;
}
.auth-forgot button {
  min-height: 30px;
  color: var(--accent);
  font-weight: 550;
}
.auth-message {
  padding: 10px 12px;
  border-radius: 8px;
  font-size: 12px;
}
.auth-message.is-error {
  color: #a34040;
  background: #fff2f0;
}
.auth-message.is-notice {
  color: #8a5365;
  background: #f8f1f3;
}
.auth-submit {
  min-height: 50px;
  margin-top: 1px;
  border-radius: 11px;
  color: #fff;
  background-color: var(--auth-button);
  background-image: none;
  box-shadow: none;
  font-size: 14px;
  font-weight: 600;
  transition:
    background-color 0.18s,
    transform 0.18s;
}
.auth-submit::before {
  display: none;
}
.auth-submit:hover:not(:disabled) {
  background-color: var(--auth-button-hover);
  filter: none;
  box-shadow: none;
  transform: translateY(-1px);
}
.auth-submit:focus-visible {
  outline-color: var(--accent);
}
.auth-submit:active:not(:disabled) {
  transform: translateY(0);
}
.auth-login-submit {
  color: #244344;
  background-color: #b8d0ca;
  background-image: linear-gradient(
    115deg,
    #9fc8c5 0%,
    #c5d5cb 55%,
    #e6dcca 100%
  );
}
.auth-login-submit:hover:not(:disabled) {
  background-color: #adc9c2;
  background-image: linear-gradient(
    115deg,
    #91bfbd 0%,
    #bacfc3 55%,
    #dfd2bd 100%
  );
}
.auth-login-submit:focus-visible {
  outline-color: #427e7b;
}
.auth-safe {
  justify-content: flex-start;
  gap: 7px;
  margin: 0;
  font-size: 11px;
}
.auth-switch {
  margin-top: 6px;
  color: var(--muted);
  font-size: 12px;
}
.auth-switch button {
  color: var(--accent);
}
.auth-footnote {
  margin-top: 31px;
  color: #9a9a9a;
  font-size: 10px;
  letter-spacing: 0;
}
.auth-brand-text strong,
.auth-brand-text small,
.auth-submit {
  letter-spacing: 0;
}
@keyframes auth-copy-enter {
  from {
    opacity: 0;
    transform: translateY(12px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
@keyframes auth-art-enter {
  from {
    opacity: 0;
    transform: translateY(22px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}
@keyframes auth-panel-enter {
  from {
    opacity: 0;
    transform: translateY(9px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
@media (max-width: 900px) {
  .auth-page {
    grid-template-columns: minmax(0, 1fr);
    place-items: center;
    padding: max(20px, env(safe-area-inset-top)) 24px
      max(18px, env(safe-area-inset-bottom));
    background: #ffffff;
  }
  .auth-visual {
    display: none;
  }
  .auth-panel {
    width: min(100%, 420px);
    padding: 29px 30px 24px;
    border: 1px solid #e8e8e8;
    border-radius: 12px;
    background: #fff;
    box-shadow: 0 14px 42px rgba(31, 42, 38, 0.055);
  }
  .auth-brand {
    display: flex;
  }
  .auth-heading {
    margin: 23px 0 25px;
  }
  .auth-heading h1 {
    font-size: 25px;
  }
  .auth-form {
    gap: 14px;
  }
  .auth-input-wrap {
    min-height: 49px;
  }
  .auth-input-wrap input {
    height: 47px;
  }
  .auth-submit {
    min-height: 48px;
  }
  .auth-footnote {
    margin-top: 22px;
  }
}
@media (max-width: 480px) {
  .auth-page {
    padding-right: 16px;
    padding-left: 16px;
  }
  .auth-panel {
    padding: 24px 20px 20px;
  }
  .auth-heading {
    margin: 20px 0 22px;
  }
  .auth-heading h1 {
    font-size: 24px;
  }
  .auth-form {
    gap: 13px;
  }
}
@media (max-height: 700px) {
  .auth-page {
    padding-top: max(12px, env(safe-area-inset-top));
    padding-bottom: max(12px, env(safe-area-inset-bottom));
  }
  .auth-panel {
    padding-top: 17px;
    padding-bottom: 16px;
  }
  .auth-heading {
    margin-top: 11px;
    margin-bottom: 15px;
  }
  .auth-form {
    gap: 9px;
  }
  .auth-footnote {
    display: none;
  }
}
@media (max-height: 700px) and (min-width: 901px) {
  .auth-visual {
    padding: 34px 40px 24px;
  }
  .auth-visual-copy {
    padding: 18px 0 110px;
  }
  .auth-visual-art {
    right: 0;
    bottom: -66px;
    width: min(44%, 350px);
  }
}
@media (max-height: 700px) and (max-width: 900px) {
  .auth-subtitle,
  .auth-safe {
    display: none;
  }
  .auth-brand .auth-logo {
    width: 40px;
    height: 40px;
  }
  .auth-heading {
    margin-top: 12px;
    margin-bottom: 14px;
  }
  .auth-heading h1 {
    font-size: 22px;
  }
  .auth-field {
    gap: 4px;
  }
  .auth-input-wrap {
    min-height: 42px;
  }
  .auth-input-wrap input {
    height: 40px;
  }
  .auth-submit {
    min-height: 44px;
  }
}
@media (max-height: 600px) {
  .auth-back {
    min-height: 30px;
    margin-bottom: 9px;
  }
  .auth-heading h1 {
    font-size: 20px;
  }
  .auth-form {
    gap: 7px;
  }
  .auth-input-wrap {
    min-height: 39px;
  }
  .auth-input-wrap input {
    height: 37px;
  }
  .auth-submit {
    min-height: 41px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .auth-visual-copy,
  .auth-visual-art,
  .auth-panel {
    animation: none !important;
  }
}
@keyframes auth-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (max-width: 480px) {
  .auth-page {
    place-items: center;
    padding: max(14px, env(safe-area-inset-top)) 14px
      max(14px, env(safe-area-inset-bottom));
    background: #ffffff;
  }
  .auth-panel {
    width: 100%;
    padding: 18px 16px 16px;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--panel);
    box-shadow: 0 8px 24px rgba(38, 51, 47, 0.06);
  }
  .auth-brand {
    justify-content: flex-start;
  }
  .auth-heading {
    margin: 14px 0 16px;
    text-align: left;
  }
  .auth-heading h1 {
    font-size: 22px;
  }
  .auth-subtitle {
    margin-top: 5px;
    font-size: 12px;
  }
  .auth-form {
    gap: 11px;
  }
  .auth-field {
    gap: 5px;
    font-size: 11.5px;
  }
  .auth-input-wrap {
    min-height: 44px;
  }
  .auth-input-wrap input {
    height: 42px;
    font-size: 13px;
  }
  .auth-submit {
    min-height: 44px;
    margin-top: 0;
  }
  .auth-safe {
    font-size: 10px;
  }
  .auth-switch {
    font-size: 11.5px;
  }
  .auth-footnote {
    margin-top: 14px;
    font-size: 9.5px;
  }
}
@media (max-height: 700px) {
  .auth-page {
    padding-top: 12px;
    padding-bottom: 12px;
  }
  .auth-panel {
    padding-top: 16px;
    padding-bottom: 14px;
  }
  .auth-heading {
    margin: 10px 0 13px;
  }
  .auth-form {
    gap: 9px;
  }
  .auth-footnote {
    display: none;
  }
}
@media (max-height: 600px) {
  .auth-subtitle,
  .auth-safe {
    display: none;
  }
  .auth-heading {
    margin: 6px 0 10px;
  }
  .auth-heading h1 {
    font-size: 20px;
  }
  .auth-form {
    gap: 8px;
  }
  .auth-input-wrap {
    min-height: 40px;
  }
  .auth-input-wrap input {
    height: 38px;
  }
  .auth-submit {
    min-height: 42px;
  }
}
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
@media (max-width: 900px) {
  .auth-page {
    grid-template-columns: minmax(0, 1fr);
    padding: max(20px, env(safe-area-inset-top)) 24px
      max(18px, env(safe-area-inset-bottom));
    background: #ffffff;
  }
  .auth-panel {
    grid-column: 1;
    grid-row: 1;
    width: min(100%, 420px);
    padding: 29px 30px 24px;
    border: 1px solid #e8e8e8;
    border-radius: 12px;
    background: #fff;
    box-shadow: 0 14px 42px rgba(31, 42, 38, 0.055);
  }
  .auth-brand {
    display: flex;
  }
  .auth-heading {
    margin: 23px 0 25px;
  }
  .auth-heading h1 {
    font-size: 25px;
  }
  .auth-form {
    gap: 14px;
  }
  .auth-input-wrap {
    min-height: 49px;
  }
  .auth-input-wrap input {
    height: 47px;
  }
  .auth-submit {
    min-height: 48px;
  }
  .auth-footnote {
    margin-top: 22px;
  }
}
@media (max-width: 480px) {
  .auth-page {
    padding-right: 16px;
    padding-left: 16px;
  }
  .auth-panel {
    padding: 24px 20px 20px;
    backdrop-filter: none;
  }
  .auth-heading {
    margin: 20px 0 22px;
  }
  .auth-heading h1 {
    font-size: 24px;
  }
  .auth-form {
    gap: 13px;
  }
}
@media (max-height: 700px) {
  .auth-page {
    padding-top: max(12px, env(safe-area-inset-top));
    padding-bottom: max(12px, env(safe-area-inset-bottom));
  }
  .auth-panel {
    padding-top: 17px;
    padding-bottom: 16px;
  }
  .auth-heading {
    margin-top: 11px;
    margin-bottom: 15px;
  }
  .auth-form {
    gap: 9px;
  }
  .auth-footnote {
    display: none;
  }
}
@media (max-height: 700px) and (max-width: 900px) {
  .auth-subtitle,
  .auth-safe {
    display: none;
  }
  .auth-heading {
    margin-top: 12px;
    margin-bottom: 14px;
  }
  .auth-heading h1 {
    font-size: 22px;
  }
  .auth-field {
    gap: 4px;
  }
  .auth-input-wrap {
    min-height: 42px;
  }
  .auth-input-wrap input {
    height: 40px;
  }
  .auth-submit {
    min-height: 44px;
  }
}
@media (max-height: 700px) and (min-width: 901px) {
  .auth-visual {
    padding: 34px 40px 24px;
  }
  .auth-visual-copy {
    padding: 18px 0 110px;
  }
  .auth-visual-art {
    right: 0;
    bottom: -66px;
    width: min(44%, 350px);
  }
}
@media (max-height: 600px) {
  .auth-back {
    min-height: 30px;
    margin-bottom: 9px;
  }
  .auth-heading h1 {
    font-size: 20px;
  }
  .auth-form {
    gap: 7px;
  }
  .auth-input-wrap {
    min-height: 39px;
  }
  .auth-input-wrap input {
    height: 37px;
  }
  .auth-submit {
    min-height: 41px;
  }
}
@media (max-width: 900px) {
  .auth-page {
    place-items: start center;
    align-content: start;
    grid-template-rows: minmax(0, 1fr);
    padding: max(48px, calc(env(safe-area-inset-top) + 32px)) 24px
      max(20px, env(safe-area-inset-bottom));
  }
  .auth-panel {
    align-self: start;
    width: min(100%, 460px);
    min-height: 0;
    max-height: 100%;
    overflow-y: auto;
    padding: 24px 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
  }
}
@media (max-width: 480px) {
  .auth-page {
    padding-right: 22px;
    padding-left: 22px;
  }
  .auth-panel {
    padding-top: 18px;
    padding-bottom: 18px;
  }
}
@media (max-width: 900px) and (max-height: 700px) {
  .auth-page {
    padding-top: max(18px, env(safe-area-inset-top));
  }
}
</style>
