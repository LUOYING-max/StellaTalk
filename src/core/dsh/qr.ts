export interface DshQrPayload {
  /** Ephemeral input only. Never save this URL when it contains a credential. */
  launchUrl: string;
  baseUrl: string;
  kind: "launch-token" | "gateway-ticket" | "address";
  hasToken: boolean;
}

function invalid(): never {
  throw new Error(
    "二维码不是有效的 DSH 连接地址，请扫描电脑「远程」面板中的二维码。",
  );
}

/**
 * Direct DSH uses ?token=; dsh-mobile-harness 1.2 uses a one-time ?t= ticket.
 * Parsing does not authenticate, consume the ticket, or perform any I/O.
 */
export function parseDshQrPayload(raw: string): DshQrPayload {
  if (
    typeof raw !== "string" ||
    raw.length > 16384 ||
    /[\p{Cc}\p{Cf}\\#]/u.test(raw)
  )
    return invalid();
  const value = raw.trim();
  if (!/^https?:\/\//iu.test(value) || /\s/u.test(value)) return invalid();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return invalid();
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.hash ||
    url.port === "0" ||
    url.origin.length > 2048
  )
    return invalid();

  const parameters = [...url.searchParams.keys()];
  if (parameters.length === 0)
    return {
      launchUrl: `${url.origin}/`,
      baseUrl: url.origin,
      kind: "address",
      hasToken: false,
    };
  if (
    parameters.length !== 1 ||
    (parameters[0] !== "token" && parameters[0] !== "t")
  )
    return invalid();
  const parameter = parameters[0];
  const credential = url.searchParams.get(parameter);
  if (
    !credential ||
    credential.length > 8192 ||
    /[\s\p{Cc}\p{Cf}]/u.test(credential) ||
    (parameter === "t" && !/^[A-Za-z0-9_-]{1,1024}$/u.test(credential))
  )
    return invalid();
  const encoded = encodeURIComponent(credential);
  // Match the existing native and desktop launch-request boundaries.
  if (encoded.length > 8000 || !/^[A-Za-z0-9_.~%-]+$/u.test(encoded))
    return invalid();
  return {
    launchUrl: `${url.origin}/?${parameter}=${encoded}`,
    baseUrl: url.origin,
    kind: parameter === "token" ? "launch-token" : "gateway-ticket",
    hasToken: parameter === "token",
  };
}
