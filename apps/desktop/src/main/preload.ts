import { contextBridge, ipcRenderer } from "electron";
import type { AvatarEvent, Bridge, State } from "../shared/types";

const bridge: Bridge = {
  call: async (name, ...args) => {
    const { value, error } = await ipcRenderer.invoke("call", name, ...args);
    if (error) throw new Error(error);
    return value;
  },
  onState: (fn) => void ipcRenderer.on("state", (_, state: State) => fn(state)),
  onAvatar: (fn) => void ipcRenderer.on("avatar", (_, event: AvatarEvent) => fn(event)),
};
contextBridge.exposeInMainWorld("oria", bridge);
