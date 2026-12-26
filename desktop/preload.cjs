const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("signlabDesktop", {
  start: () => ipcRenderer.invoke("start"),
  install: () => ipcRenderer.invoke("install"),
  camera: (action) => ipcRenderer.invoke("camera", action),
  sample: () => ipcRenderer.invoke("sample"),
});
