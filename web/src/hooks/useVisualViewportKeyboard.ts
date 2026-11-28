import { useEffect, useState } from 'react';

export interface VisualViewportKeyboardState {
  /**
   * Distance in CSS pixels from the bottom of the layout viewport (`window.innerHeight`)
   * to the bottom of the visual viewport (`visualViewport.offsetTop + visualViewport.height`).
   * - On Android `adjustResize` where `window.innerHeight` shrinks directly, this is `0`
   *   and `bottom: 0` is already flush with the top of the soft keyboard.
   * - On iOS Safari / edge-to-edge WebViews where `innerHeight` stays full-screen,
   *   this equals the keyboard height so `bottom: ${keyboardOffsetBottom}px` sits right above it.
   */
  keyboardOffsetBottom: number;
  visualHeight: number;
  visualOffsetTop: number;
  isKeyboardOpen: boolean;
  hasEditableFocus: boolean;
}

function isEditableElement(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') {
    return true;
  }
  if (el instanceof HTMLTextAreaElement) {
    return !el.readOnly && !el.disabled;
  }
  if (el instanceof HTMLInputElement) {
    const nonTextTypes = new Set([
      'button',
      'checkbox',
      'color',
      'file',
      'hidden',
      'image',
      'radio',
      'range',
      'reset',
      'submit',
    ]);
    return !nonTextTypes.has(el.type) && !el.readOnly && !el.disabled;
  }
  return false;
}

export function useVisualViewportKeyboard(): VisualViewportKeyboardState {
  const [state, setState] = useState<VisualViewportKeyboardState>(() => {
    if (typeof window === 'undefined') {
      return {
        keyboardOffsetBottom: 0,
        visualHeight: 800,
        visualOffsetTop: 0,
        isKeyboardOpen: false,
        hasEditableFocus: false,
      };
    }
    const vv = window.visualViewport;
    const vh = vv ? vv.height : window.innerHeight;
    const vTop = vv ? vv.offsetTop : 0;
    const kbBottom = Math.max(0, Math.round(window.innerHeight - (vTop + vh)));
    const focused = isEditableElement(document.activeElement);
    return {
      keyboardOffsetBottom: kbBottom,
      visualHeight: Math.round(vh),
      visualOffsetTop: Math.round(vTop),
      isKeyboardOpen: kbBottom > 96,
      hasEditableFocus: focused,
    };
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let maxHeightForWidth = window.innerHeight;
    let lastWidth = window.innerWidth;
    let blurTimer: ReturnType<typeof setTimeout> | null = null;

    const computeAndSet = (overrideFocused?: boolean) => {
      const curW = window.innerWidth;
      const curInnerH = window.innerHeight;
      if (Math.abs(curW - lastWidth) > 48) {
        lastWidth = curW;
        maxHeightForWidth = curInnerH;
      } else if (curInnerH > maxHeightForWidth) {
        maxHeightForWidth = curInnerH;
      }

      const vv = window.visualViewport;
      const vh = vv ? vv.height : curInnerH;
      const vTop = vv ? vv.offsetTop : 0;
      const kbBottom = Math.max(0, Math.round(curInnerH - (vTop + vh)));
      const focused =
        overrideFocused !== undefined
          ? overrideFocused
          : isEditableElement(document.activeElement);
      const heightShrink = maxHeightForWidth - vh;
      const kbOpen = kbBottom > 96 || (focused && heightShrink > 110);

      setState((prev) => {
        if (
          prev.keyboardOffsetBottom === kbBottom &&
          prev.visualHeight === Math.round(vh) &&
          prev.visualOffsetTop === Math.round(vTop) &&
          prev.isKeyboardOpen === kbOpen &&
          prev.hasEditableFocus === focused
        ) {
          return prev;
        }
        return {
          keyboardOffsetBottom: kbBottom,
          visualHeight: Math.round(vh),
          visualOffsetTop: Math.round(vTop),
          isKeyboardOpen: kbOpen,
          hasEditableFocus: focused,
        };
      });
    };

    const onViewportChange = () => {
      computeAndSet();
    };

    const onFocusIn = (e: FocusEvent) => {
      if (blurTimer) {
        clearTimeout(blurTimer);
        blurTimer = null;
      }
      if (isEditableElement(e.target as Element | null)) {
        computeAndSet(true);
      }
    };

    const onFocusOut = () => {
      if (blurTimer) clearTimeout(blurTimer);
      // Short 45ms grace window prevents toolbar/navbar flicker when Enter jumps focus
      // between consecutive todo blocks or when tapping a toolbar formatting button.
      blurTimer = setTimeout(() => {
        blurTimer = null;
        computeAndSet();
      }, 45);
    };

    const vv = window.visualViewport;
    vv?.addEventListener('resize', onViewportChange);
    vv?.addEventListener('scroll', onViewportChange);
    window.addEventListener('resize', onViewportChange);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);

    return () => {
      if (blurTimer) clearTimeout(blurTimer);
      vv?.removeEventListener('resize', onViewportChange);
      vv?.removeEventListener('scroll', onViewportChange);
      window.removeEventListener('resize', onViewportChange);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  return state;
}
