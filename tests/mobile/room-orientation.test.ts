import { expect, it, vi } from "vitest";
import { bindRoomOrientation } from "../../mobile/src/shared/roomOrientation";

it("起動・入室・復帰に向きを適用し、回転中に退室しても最後は縦になる", async () => {
  const queue = { current: Promise.resolve() };
  const listeners = new Set<(state: string) => void>();
  const lock = vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined);
  function enter(value: string) {
    return bindRoomOrientation(queue, () => lock(value), listener => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    });
  }
  const leaveBath = enter("portrait");
  await queue.current;
  leaveBath();
  const leaveRoom = enter("landscape");
  await queue.current;
  const rotation = Promise.withResolvers<void>();
  lock.mockReturnValueOnce(rotation.promise);
  for (const listener of listeners) listener("active");
  await Promise.resolve();
  leaveRoom();
  const stop = enter("portrait");
  rotation.resolve();
  await queue.current;
  for (const listener of listeners) listener("background");
  for (const listener of listeners) listener("active");
  await queue.current;
  expect(lock.mock.calls.flat()).toEqual(["portrait", "landscape", "landscape", "portrait", "portrait"]);
  stop();
  expect(listeners.size).toBe(0);
});
