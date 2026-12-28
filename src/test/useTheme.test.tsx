// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useTheme } from '../hooks/useTheme';

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  document.documentElement.classList.remove('light', 'dark', 'theme-switching');
});

it('keeps transitions paused until the latest theme has painted and cleans up pending frames', () => {
  window.localStorage.setItem('clipcli-theme', 'light');
  let nextId = 1;
  const pending = new Map<number, FrameRequestCallback>();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = nextId++;
    pending.set(id, callback);
    return id;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    pending.delete(id);
  });

  const frame = () => {
    const callbacks = [...pending.values()];
    pending.clear();
    callbacks.forEach((callback) => callback(0));
  };

  const root = document.documentElement;
  const { result, unmount } = renderHook(() => useTheme());
  expect(root).toHaveClass('light', 'theme-switching');
  frame();
  expect(root).toHaveClass('theme-switching');

  act(() => result.current.toggleTheme());
  expect(root).toHaveClass('dark', 'theme-switching');
  // The previous transition's queued restore must have been cancelled.
  expect(pending.size).toBe(1);
  frame();
  expect(root).toHaveClass('theme-switching');
  frame();
  expect(root).not.toHaveClass('theme-switching');

  act(() => result.current.toggleTheme());
  expect(root).toHaveClass('light', 'theme-switching');
  unmount();
  expect(root).not.toHaveClass('theme-switching');
  expect(pending.size).toBe(0);
});
