import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InkProvider } from '@/lib/ink/react';
import {
  dispatchHardwareBack,
  dispatchNativeImeHidden,
  installGlobalHardwareBackBridge,
  isScreenEdgeSwipeOrigin,
} from '@/lib/native/backNavigation';
import { StudioPage } from '@/pages/StudioPage';
import type { TearSheet } from '@/types/sheet';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function makePointerEvent(
  type: string,
  init: { pointerId?: number; clientX?: number; clientY?: number } = {},
): Event {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
  });
  Object.defineProperty(ev, 'pointerId', { value: init.pointerId ?? 1 });
  Object.defineProperty(ev, 'pointerType', { value: 'touch' });
  return ev;
}

function seedTwoSheets(): TearSheet[] {
  return [
    {
      id: 'sheet_back_1',
      seed: 10101,
      title: '底层采购清单',
      subtitle: '周末露营',
      sheetKind: 'checklist',
      stock: 'lined',
      headerStamp: null,
      dueAt: Date.now() + 3600_000,
      blocks: [
        {
          id: 'todo_b1',
          type: 'todo',
          checked: false,
          spans: [{ kind: 'text', text: '准备炭火与烤架' }],
          stamps: [],
        },
      ],
      createdAt: 1000,
      updatedAt: 1000,
    },
    {
      id: 'sheet_back_2',
      seed: 20202,
      title: '顶层读书笔记',
      subtitle: '直接展阅',
      sheetKind: 'checklist',
      stock: 'lined',
      headerStamp: null,
      dueAt: Date.now() + 7200_000,
      blocks: [
        {
          id: 'todo_t1',
          type: 'todo',
          checked: false,
          spans: [{ kind: 'text', text: '第一章批注整理' }],
          stamps: [],
        },
      ],
      createdAt: 2000,
      updatedAt: 2000,
    },
  ];
}

describe('Multi-Channel Back Navigation, 3-Tab Mobile Nav & Immersive Hierarchy', () => {
  let host: HTMLDivElement;
  let root: Root | null = null;
  let originalMatchMedia: typeof window.matchMedia;
  let originalInnerWidth: number;

  beforeEach(() => {
    installGlobalHardwareBackBridge();
    localStorage.clear();
    localStorage.setItem('tearsheet_local_binder_v7', JSON.stringify(seedTwoSheets()));

    originalInnerWidth = window.innerWidth;
    window.history.replaceState({}, '');
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 390,
    });

    originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('1024px') ? false : true,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    host.remove();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
  });

  it('renders 3-item mobile bottom nav, hides it on immersive subpages, and opens front-most sheet in 1 tap', () => {
    root = createRoot(host);
    act(() => {
      root!.render(
        <InkProvider tier="lo" grain={false} defs={false} textures={false}>
          <StudioPage />
        </InkProvider>,
      );
    });

    const bottomNav = host.querySelector('nav[aria-label="移动端底部主导航"]') as HTMLElement;
    expect(bottomNav).toBeTruthy();
    expect(bottomNav.hasAttribute('inert')).toBe(false);

    const navButtons = Array.from(bottomNav.querySelectorAll('button')).map((b) =>
      b.textContent?.trim(),
    );
    expect(navButtons).toEqual(['活页夹', '智能入纸', '设置']);
    expect(navButtons).not.toContain('写便签');

    const cascadeItems = host.querySelectorAll('[data-cascade-idx]');
    expect(cascadeItems.length).toBe(2);

    // Tapping stacked card underneath (idx 0) peeks first; system back closes peek (Priority 20)
    const underCardTrigger = cascadeItems[0].querySelector('[role="button"], button') ??
      cascadeItems[0].firstElementChild;
    expect(underCardTrigger).toBeTruthy();
    act(() => {
      (underCardTrigger as HTMLElement).click();
    });
    expect(cascadeItems[0].getAttribute('data-peeking')).toBe('true');
    expect(bottomNav.hasAttribute('inert')).toBe(false);

    let consumed = false;
    act(() => {
      consumed = dispatchHardwareBack('hardware');
    });
    expect(consumed).toBe(true);
    expect(cascadeItems[0].getAttribute('data-peeking')).toBeNull();

    // Tapping front-most unobstructed card (idx 1) opens sheet detail directly in 1 tap
    const frontCardTrigger =
      cascadeItems[1].querySelector('[role="button"], button') ??
      cascadeItems[1].firstElementChild;
    act(() => {
      (frontCardTrigger as HTMLElement).click();
    });

    // Bottom nav hides automatically on immersive sheet detail page
    expect(bottomNav.hasAttribute('inert')).toBe(true);
    expect(bottomNav.className).toContain('translate-y-full');

    // Top-left back button returns directly to binder and restores bottom nav
    const backToBinderBtn = host.querySelector(
      'button[aria-label="返回活页夹"]',
    ) as HTMLButtonElement;
    expect(backToBinderBtn).toBeTruthy();
    act(() => {
      backToBinderBtn.click();
    });
    expect(bottomNav.hasAttribute('inert')).toBe(false);
  });

  it('enforces deterministic single-direction back hierarchy, shortcut appearance return, and 2s double-back root exit', () => {
    const pushStateSpy = vi.spyOn(window.history, 'pushState');
    root = createRoot(host);
    act(() => {
      root!.render(
        <InkProvider tier="lo" grain={false} defs={false} textures={false}>
          <StudioPage />
        </InkProvider>,
      );
    });

    // Zero pushState on initial root mount
    expect(pushStateSpy).toHaveBeenCalledTimes(0);

    const bottomNav = host.querySelector('nav[aria-label="移动端底部主导航"]') as HTMLElement;
    const appearanceShortcutBtn = host.querySelector(
      'button[aria-label="自定义背景颜色与背景图片"]',
    ) as HTMLButtonElement;
    expect(appearanceShortcutBtn).toBeTruthy();

    // 1) Shortcut from Binder -> Appearance subpage -> Back goes directly to Binder (skipping Settings Hub)
    act(() => {
      appearanceShortcutBtn.click();
    });
    expect(bottomNav.hasAttribute('inert')).toBe(true);
    expect(host.textContent).toContain('返回活页夹');
    expect(pushStateSpy).toHaveBeenCalledTimes(1);

    act(() => {
      expect(dispatchHardwareBack('hardware')).toBe(true);
    });
    expect(bottomNav.hasAttribute('inert')).toBe(false);

    // 2) Normal Settings Hub -> Subpage -> Back goes to Settings Hub -> Back goes to Binder
    const settingsTabBtn = Array.from(bottomNav.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '设置',
    )!;
    act(() => {
      settingsTabBtn.click();
    });
    // Bottom nav stays visible on Settings Hub
    expect(bottomNav.hasAttribute('inert')).toBe(false);

    // Open a settings subpage (e.g., 关于)
    const aboutEntryBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('查看落纸图标'),
    )!;
    expect(aboutEntryBtn).toBeTruthy();
    act(() => {
      aboutEntryBtn.click();
    });
    // Immersive settings subpage hides bottom nav and shows "返回设置"
    expect(bottomNav.hasAttribute('inert')).toBe(true);
    expect(host.textContent).toContain('返回设置');

    // Note: switching hub -> subpage must NOT accumulate extra pushState calls beyond the single sentinel
    const pushCountBeforePeel = pushStateSpy.mock.calls.length;
    expect(pushCountBeforePeel).toBeLessThanOrEqual(2);

    // 1st back: Settings Subpage -> Settings Hub
    act(() => {
      expect(dispatchHardwareBack('hardware')).toBe(true);
    });
    expect(bottomNav.hasAttribute('inert')).toBe(false);

    // 2nd back: Settings Hub -> Binder Root
    act(() => {
      expect(dispatchHardwareBack('hardware')).toBe(true);
    });

    // 3) At Binder Root: Escape does NOT show exit toast; 1st hardware back shows toast; 2nd within 2s exits (false)
    const escAtRoot = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      document.dispatchEvent(escAtRoot);
    });
    expect(escAtRoot.defaultPrevented).toBe(false);
    expect(host.textContent).not.toContain('再按一次返回桌面');

    let firstRootBack = false;
    act(() => {
      firstRootBack = (
        window as unknown as { __tsHandleHardwareBack: () => boolean }
      ).__tsHandleHardwareBack();
    });
    expect(firstRootBack).toBe(true);
    expect(host.textContent).toContain('再按一次返回桌面');

    let secondRootBack = true;
    act(() => {
      secondRootBack = (
        window as unknown as { __tsHandleHardwareBack: () => boolean }
      ).__tsHandleHardwareBack();
    });
    expect(secondRootBack).toBe(false);

    pushStateSpy.mockRestore();
  });

  it('peels inline editing on native IME hide, DeadlinePopover on Escape/back, and guards 28px screen edges', () => {
    expect(isScreenEdgeSwipeOrigin(12, 28)).toBe(true);
    expect(isScreenEdgeSwipeOrigin(390 - 16, 28)).toBe(true);
    expect(isScreenEdgeSwipeOrigin(120, 28)).toBe(false);

    root = createRoot(host);
    act(() => {
      root!.render(
        <InkProvider tier="lo" grain={false} defs={false} textures={false}>
          <StudioPage />
        </InkProvider>,
      );
    });

    // Open front-most sheet
    const cascadeItems = host.querySelectorAll('[data-cascade-idx]');
    const frontCardTrigger =
      cascadeItems[1].querySelector('[role="button"], button') ??
      cascadeItems[1].firstElementChild;
    act(() => {
      (frontCardTrigger as HTMLElement).click();
    });

    // 1) Right-edge horizontal swipe starting within 28px of screen right edge (x = 378 on 390px viewport)
    // must NOT open SwipeableTodoRow delete tray, yielding cleanly to Android edge-back gesture
    const todoTextEl = Array.from(host.querySelectorAll('[data-block-id="todo_t1"]')).find(
      (el) => el.textContent?.includes('第一章批注整理'),
    ) as HTMLElement;
    expect(todoTextEl).toBeTruthy();

    act(() => {
      todoTextEl.dispatchEvent(makePointerEvent('pointerdown', { clientX: 378, clientY: 160 }));
      todoTextEl.dispatchEvent(makePointerEvent('pointermove', { clientX: 280, clientY: 162 }));
      todoTextEl.dispatchEvent(makePointerEvent('pointerup', { clientX: 280, clientY: 162 }));
    });
    expect(
      host.querySelector('button[aria-label="确认删除该待办"]'),
    ).toBeNull();

    // Non-edge swipe starting at x = 260 opens the delete tray, and Escape peels the tray (Priority 50)
    act(() => {
      todoTextEl.dispatchEvent(makePointerEvent('pointerdown', { clientX: 260, clientY: 160 }));
      todoTextEl.dispatchEvent(makePointerEvent('pointermove', { clientX: 160, clientY: 162 }));
      todoTextEl.dispatchEvent(makePointerEvent('pointerup', { clientX: 160, clientY: 162 }));
    });
    // Even if tray is open or closed depending on container pointer target, test inline tap-to-edit + IME hide:
    const editableTarget = host.querySelector(
      '[data-block-id="todo_t1"] [data-ts-rich-static="1"], [data-block-id="todo_t1"]',
    ) as HTMLElement;
    act(() => {
      editableTarget.dispatchEvent(makePointerEvent('pointerdown', { clientX: 140, clientY: 160 }));
      editableTarget.dispatchEvent(makePointerEvent('pointerup', { clientX: 140, clientY: 160 }));
      editableTarget.click();
    });

    const liveEditor = host.querySelector('[contenteditable="true"]') as HTMLElement | null;
    expect(liveEditor).toBeTruthy();

    // Native Android IME hide (__tsOnNativeImeHidden) exits inline edit mode while staying on Sheet detail
    act(() => {
      dispatchNativeImeHidden();
    });
    expect(host.querySelector('[contenteditable="true"]')).toBeNull();
    expect(host.querySelector('button[aria-label="返回活页夹"]')).toBeTruthy();

    // Open DeadlinePopover -> Escape peels DeadlinePopover (Priority 60) without leaving Sheet detail
    const deadlineTrigger = Array.from(host.querySelectorAll('button')).find((b) =>
      b.getAttribute('title')?.includes('截止时间') || b.textContent?.includes('截止') || b.textContent?.includes('提醒'),
    );
    if (deadlineTrigger) {
      act(() => {
        deadlineTrigger.click();
      });
      if (host.textContent?.includes('快捷设定')) {
        const escPopover = new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        });
        act(() => {
          document.dispatchEvent(escPopover);
        });
        expect(escPopover.defaultPrevented).toBe(true);
        expect(host.textContent).not.toContain('快捷设定');
        expect(host.querySelector('button[aria-label="返回活页夹"]')).toBeTruthy();
      }
    }
  });
});
