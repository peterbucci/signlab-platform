const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("signlabDesktop", {
  start: () => ipcRenderer.invoke("start"),
  install: () => ipcRenderer.invoke("install"),
  sample: () => ipcRenderer.invoke("sample"),
});
