import { contextBridge, ipcRenderer } from "electron";
import type { AvatarEvent, Bridge, Sound, State } from "../shared/types";

const bridge: Bridge = {
  call: async (name, ...args) => {
    const { value, error } = await ipcRenderer.invoke("call", name, ...args);
    if (error) throw new Error(error);
    return value;
  },
  onState: (fn) => void ipcRenderer.on("state", (_, state: State) => fn(state)),
  onSound: (fn) => {
    const listener = (_: unknown, sound: Sound) => fn(sound);
    ipcRenderer.on("sound", listener);
    return () => void ipcRenderer.off("sound", listener);
  },
  onAvatar: (fn) => void ipcRenderer.on("avatar", (_, event: AvatarEvent) => fn(event)),
};
contextBridge.exposeInMainWorld("aira", bridge);
