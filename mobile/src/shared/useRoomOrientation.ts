import { lockAsync, OrientationLock } from "expo-screen-orientation";
import { useEffect, useRef } from "react";
import { AppState, Platform } from "react-native";
import { bindRoomOrientation } from "../../../src/lib/game/room-orientation";

/** 部屋の画面を開いている間は横、ほかは縦（D-322-1） */
export function useRoomOrientation(inRoom: boolean) {
  const pending = useRef(Promise.resolve());
  useEffect(() => {
    if (Platform.OS !== "ios" && Platform.OS !== "android") return;
    const lock = inRoom ? OrientationLock.LANDSCAPE : OrientationLock.PORTRAIT_UP;
    return bindRoomOrientation(pending, () => lockAsync(lock), (listener) => AppState.addEventListener("change", listener));
  }, [inRoom]);
}
