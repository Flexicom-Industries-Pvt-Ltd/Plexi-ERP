import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDebouncedAutoSave } from "../useDebouncedAutoSave";

describe("useDebouncedAutoSave", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("debounces rapid edits and preserves dirty state only until save completes", async () => {
    const onSave = vi.fn().mockResolvedValue("saved");
    const { result } = renderHook(() =>
      useDebouncedAutoSave({ onSave, delayMs: 1500, flushOnUnload: false })
    );

    act(() => {
      result.current.markDirtyAndSchedule();
    });
    expect(result.current.isDirtyRef.current).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1000);
      result.current.markDirtyAndSchedule(); // resets debounce
    });
    expect(onSave).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1500);
      await Promise.resolve();
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(result.current.isDirtyRef.current).toBe(false);
    expect(result.current.lastAutoSavedAt).toBeInstanceOf(Date);
    expect(result.current.autoSaveError).toBeNull();
  });

  it("queues edits arriving while an in-flight save is running instead of dropping them", async () => {
    let resolveFirst!: (val: "saved") => void;
    const onSave = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<"saved">((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockResolvedValueOnce("saved");

    const { result } = renderHook(() =>
      useDebouncedAutoSave({ onSave, delayMs: 500, flushOnUnload: false })
    );

    act(() => {
      result.current.markDirtyAndSchedule();
      vi.advanceTimersByTime(500);
    });
    expect(onSave).toHaveBeenCalledTimes(1);

    // Edit while first request is still in flight
    act(() => {
      result.current.markDirtyAndSchedule();
      vi.advanceTimersByTime(500);
    });
    // Second request waits cleanly behind first instead of overlapping
    expect(onSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirst("saved");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onSave).toHaveBeenCalledTimes(2);
  });

  it("keeps callback reference stable when onSave closure changes and surfaces error for retry", async () => {
    const onSaveErr = vi.fn().mockRejectedValue(new Error("Network offline"));
    const { result, rerender } = renderHook(
      ({ fn }: { fn: any }) => useDebouncedAutoSave({ onSave: fn, delayMs: 500, flushOnUnload: false }),
      { initialProps: { fn: onSaveErr } }
    );

    const initialSchedule = result.current.markDirtyAndSchedule;

    act(() => {
      result.current.markDirtyAndSchedule();
    });

    // Re-render with fresh closure (simulating realtime object updates) must NOT cancel timer or change fn ref
    const onSaveOk = vi.fn().mockResolvedValue("saved");
    rerender({ fn: onSaveErr });
    expect(result.current.markDirtyAndSchedule).toBe(initialSchedule);

    await act(async () => {
      vi.advanceTimersByTime(500);
      await Promise.resolve();
    });

    expect(result.current.autoSaveError).toBe("Network offline");
    expect(result.current.isDirtyRef.current).toBe(true);

    rerender({ fn: onSaveOk });
    await act(async () => {
      await result.current.flush();
    });

    expect(onSaveOk).toHaveBeenCalledTimes(1);
    expect(result.current.autoSaveError).toBeNull();
    expect(result.current.isDirtyRef.current).toBe(false);
  });
});
