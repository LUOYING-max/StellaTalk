/* global require */
// Sandboxed Electron preloads must use the provided CommonJS loader.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("stellaDshHost", Object.freeze({
  request: (value) => ipcRenderer.invoke("dsh-host:request", value),
  openSocket: (value) => ipcRenderer.invoke("dsh-host:openSocket", value),
  sendSocket: (value) => ipcRenderer.invoke("dsh-host:sendSocket", value),
  closeSocket: (value) => ipcRenderer.invoke("dsh-host:closeSocket", value),
  addListener: async (name, callback) => {
    if (name !== "socketEvent" || typeof callback !== "function") throw new Error("DSH_INVALID");
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("dsh-host:socketEvent", listener);
    return { remove: async () => { ipcRenderer.removeListener("dsh-host:socketEvent", listener); } };
  },
}));
