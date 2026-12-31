import { Capacitor, registerPlugin } from "@capacitor/core";

export interface DshSocketEvent {
  id: string;
  type: "open" | "message" | "closed" | "error";
  data?: string;
}
export interface DshTransport {
  request(options: {
    baseUrl: string;
    hostHeader?: string;
    method: string;
    path: string;
    body?: string;
    cookie?: string;
  }): Promise<{ status: number; body: string; setCookies: string[] }>;
  openSocket(options: {
    id: string;
    baseUrl: string;
    hostHeader?: string;
    cookie?: string;
  }): Promise<void>;
  sendSocket(options: { id: string; data: string }): Promise<void>;
  closeSocket(options: { id: string }): Promise<void>;
  addListener(
    event: "socketEvent",
    callback: (event: DshSocketEvent) => void,
  ): Promise<{ remove(): Promise<void> }>;
}

declare global {
  interface Window {
    stellaDshHost?: DshTransport;
  }
}

const native = registerPlugin<DshTransport>("DshHost");

export function supportsDshNative(): boolean {
  return (
    (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") ||
    (typeof window !== "undefined" && Boolean(window.stellaDshHost))
  );
}

export function dshTransport(): DshTransport {
  if (typeof window !== "undefined" && window.stellaDshHost)
    return window.stellaDshHost;
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android")
    return native;
  throw new Error(
    "当前为网页版，请打开主机的 DSH 网页，或在 Android / 桌面应用内连接。",
  );
}
