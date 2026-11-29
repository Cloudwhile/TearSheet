import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InkProvider } from '@/lib/ink/react';
import {
  applyPatchToLogicalRange,
  applyPatchToMarkState,
  deleteLogicalRange,
  inspectMarksAtLogicalRange,
  mergeSpanLists,
  splitSpansAtLogicalOffset,
} from '@/lib/ink/spanRangeStyler';
import { dispatchHardwareBack, registerBackHandler } from '@/lib/native/backNavigation';
import { publishSheetToRelay } from '@/lib/relay/relayClient';
import { SheetCanvas } from '@/components/sheet/SheetCanvas';
import { StampImagePreviewDialog } from '@/components/sheet/StampImagePreviewDialog';
import type { Span, StampMark, TearSheet } from '@/types/sheet';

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

describe('Mobile Rich-Text Inline Editing, Gestures & Exit Loop', () => {
  let host: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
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
  });

  it('preserves rich Span styles and redacted PII chips across logical patching, splitting, merging, and deletion', () => {
    const initialSpans: Span[] = [
      { kind: 'highlight', color: 'yellow', bold: true, text: '周三取件 ' },
      {
        kind: 'redacted',
        text: '9-2-1048',
        masked: true,
        len: 8,
        piiType: 'pickup_code',
        tokenRef: '[PICKUP_1]',
      },
      { kind: 'text', text: ' 顺丰驿站', textColor: '#2c4f9e' },
    ];

    // Logical layout: '周三取件 ' (5: 0..5), [redacted] (1: 5..6), ' 顺丰驿站' (5: 6..11)
    expect(inspectMarksAtLogicalRange(initialSpans, 0, 4)).toMatchObject({
      bold: true,
      highlightColor: 'yellow',
    });
    expect(inspectMarksAtLogicalRange(initialSpans, 8, 8)).toMatchObject({
      textColor: '#2c4f9e',
    });

    // Apply italic + lg font size across [3..9] spanning across the redacted chip
    const { spans: patched } = applyPatchToLogicalRange(initialSpans, 3, 9, {
      toggleItalic: true,
      fontSize: 'lg',
    });

    const redactedStillIntact = patched.find((s) => s.kind === 'redacted');
    expect(redactedStillIntact).toMatchObject({
      kind: 'redacted',
      text: '9-2-1048',
      piiType: 'pickup_code',
      tokenRef: '[PICKUP_1]',
    });
    expect(patched[0]).toMatchObject({
      text: '周三取',
      bold: true,
      color: 'yellow',
    });
    expect(patched[1]).toMatchObject({
      text: '件 ',
      bold: true,
      italic: true,
      fontSize: 'lg',
      color: 'yellow',
    });

    // Split right after redacted chip (logical offset 6) and merge back with zero data loss
    const { before, after } = splitSpansAtLogicalOffset(patched, 6);
    expect(before.some((s) => s.kind === 'redacted')).toBe(true);
    expect(after.map((s) => s.text).join('')).toBe(' 顺丰驿站');

    const merged = mergeSpanLists(before, after);
    expect(merged).toEqual(patched);

    // Peel off only the redacted chip via logical Backspace deletion [5, 6]
    const peeled = deleteLogicalRange(patched, 5, 6);
    expect(peeled.some((s) => s.kind === 'redacted')).toBe(false);
    expect(peeled.map((s) => s.text).join('')).toBe('周三取件  顺丰驿站');

    // Collapsed typing mark state toggles cleanly
    const typing1 = applyPatchToMarkState({}, { toggleBold: true, highlightColor: 'green' });
    expect(typing1).toEqual({ bold: true, highlightColor: 'green' });
    const typing2 = applyPatchToMarkState(typing1, { toggleCircled: true });
    expect(typing2).toEqual({ bold: true, circled: true });
  });

  it('enters inline WYSIWYG edit on single tap (ignoring scroll drags) and preserves rich spans + redacted chips when editing text', () => {
    let latestSheet: TearSheet = {
      id: 'sheet_edit_1',
      seed: 108,
      title: '测试便签',
      stock: 'lined',
      sheetKind: 'checklist',
      headerStamp: null,
      blocks: [
        {
          id: 'todo_rich_1',
          type: 'todo',
          checked: false,
          spans: [
            { kind: 'highlight', color: 'green', bold: true, text: '提交报告 ' },
            {
              kind: 'redacted',
              text: '13800138000',
              masked: true,
              len: 11,
              piiType: 'phone',
              tokenRef: '[PHONE_1]',
            },
            { kind: 'text', text: ' 给导师', textColor: '#c2412d' },
          ],
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    };

    const renderCanvas = () => {
      act(() => {
        if (!root) root = createRoot(host);
        root.render(
          <InkProvider tier="lo" grain={false} defs={false} textures={false}>
            <SheetCanvas
              sheet={latestSheet}
              mode="owner"
              onUpdateSheet={(updater) => {
                latestSheet = updater(latestSheet);
                renderCanvas();
              }}
            />
          </InkProvider>,
        );
      });
    };

    renderCanvas();

    const blockEl = host.querySelector<HTMLElement>('[data-block-id="todo_rich_1"]')!;
    expect(blockEl).toBeTruthy();
    expect(blockEl.getAttribute('data-rich-editing')).toBeNull();

    // 1. Scroll gesture (> 8px pointer movement) MUST NOT open keyboard/editor
    act(() => {
      blockEl.dispatchEvent(
        makePointerEvent('pointerdown', { pointerId: 1, clientX: 40, clientY: 100 }),
      );
      blockEl.dispatchEvent(
        makePointerEvent('pointermove', { pointerId: 1, clientX: 42, clientY: 132 }),
      );
      blockEl.dispatchEvent(
        makePointerEvent('pointerup', { pointerId: 1, clientX: 42, clientY: 132 }),
      );
    });
    expect(host.querySelector('[data-rich-editing="true"]')).toBeNull();

    // 2. Clean single tap (<= 8px) enters inline WYSIWYG editor and mounts keyboard-docked toolbar
    act(() => {
      blockEl.dispatchEvent(
        makePointerEvent('pointerdown', { pointerId: 2, clientX: 50, clientY: 100 }),
      );
      blockEl.dispatchEvent(
        makePointerEvent('pointerup', { pointerId: 2, clientX: 51, clientY: 101 }),
      );
    });

    const liveEditor = host.querySelector<HTMLDivElement>('[data-rich-editing="true"]')!;
    expect(liveEditor).toBeTruthy();
    expect(liveEditor.querySelector('[data-ts-redacted-key]')).toBeTruthy();
    expect(host.querySelector('[role="toolbar"]')).toBeTruthy();

    // Append text to the trailing crimson span inside contentEditable without touching earlier spans
    const spanNodes = liveEditor.querySelectorAll<HTMLSpanElement>('[data-ts-span="1"]');
    expect(spanNodes.length).toBe(2);
    act(() => {
      spanNodes[1].textContent = ' 给导师审阅';
      liveEditor.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Tap the explicit "完成" button on the formatting bar to exit edit mode
    const doneBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('完成'),
    )!;
    expect(doneBtn).toBeTruthy();
    act(() => {
      doneBtn.click();
    });

    expect(host.querySelector('[data-rich-editing="true"]')).toBeNull();
    const staticBlockAfterExit = host.querySelector<HTMLElement>('[data-block-id="todo_rich_1"]')!;
    expect(staticBlockAfterExit.querySelector('[data-ts-span]')).toBeNull();
    expect(staticBlockAfterExit.textContent).toContain('提交报告 ');
    expect(staticBlockAfterExit.textContent).toContain(' 给导师审阅');
    // Must NEVER duplicate text when transitioning from contentEditable back to static InlineSpanView
    expect(staticBlockAfterExit.textContent?.match(/给导师审阅/g)).toHaveLength(1);
    expect(latestSheet.blocks[0].spans).toEqual([
      { kind: 'highlight', color: 'green', bold: true, text: '提交报告 ' },
      {
        kind: 'redacted',
        text: '13800138000',
        masked: true,
        len: 11,
        piiType: 'phone',
        tokenRef: '[PHONE_1]',
      },
      { kind: 'text', text: ' 给导师审阅', textColor: '#c2412d' },
    ]);
  });

  it('guards Enter during CJK IME composition, splits/merges todos on real Enter/Backspace, and intercepts Android back before exiting sheet', async () => {
    let latestSheet: TearSheet = {
      id: 'sheet_flow_1',
      seed: 209,
      title: '采购清单',
      stock: 'lined',
      sheetKind: 'checklist',
      headerStamp: null,
      blocks: [
        {
          id: 'todo_1',
          type: 'todo',
          checked: false,
          spans: [{ kind: 'text', text: '买牛奶面包', bold: true }],
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    };

    const renderCanvas = () => {
      act(() => {
        if (!root) root = createRoot(host);
        root.render(
          <InkProvider tier="lo" grain={false} defs={false} textures={false}>
            <SheetCanvas
              sheet={latestSheet}
              mode="owner"
              onUpdateSheet={(updater) => {
                latestSheet = updater(latestSheet);
                renderCanvas();
              }}
            />
          </InkProvider>,
        );
      });
    };

    renderCanvas();

    let outerNavPopped = false;
    const unregisterOuterNav = registerBackHandler(10, () => {
      outerNavPopped = true;
      return true;
    });

    try {
      // Tap to edit todo_1
      const rowText = host.querySelector<HTMLElement>('[data-block-id="todo_1"]')!;
      act(() => {
        rowText.dispatchEvent(
          makePointerEvent('pointerdown', { pointerId: 1, clientX: 20, clientY: 20 }),
        );
        rowText.dispatchEvent(
          makePointerEvent('pointerup', { pointerId: 1, clientX: 20, clientY: 20 }),
        );
      });

      const editor1 = host.querySelector<HTMLDivElement>('[data-rich-editing="true"]')!;
      expect(editor1).toBeTruthy();

      // 1. IME composition Enter (`keyCode: 229`) MUST NOT split the todo
      act(() => {
        editor1.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        editor1.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            keyCode: 229,
            bubbles: true,
            cancelable: true,
          }),
        );
        editor1.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      });
      expect(latestSheet.blocks).toHaveLength(1);

      // Wait past the 50ms Safari post-compositionend guard window before real Enter
      await act(async () => {
        await new Promise((r) => setTimeout(r, 65));
      });

      // Place caret after '买牛奶' (offset 3) and press real Enter to split into two todos
      const textNode = editor1.querySelector('[data-ts-span="1"]')?.firstChild;
      expect(textNode).toBeTruthy();
      act(() => {
        const range = document.createRange();
        range.setStart(textNode!, 3);
        range.collapse(true);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);

        editor1.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            bubbles: true,
            cancelable: true,
          }),
        );
      });

      expect(latestSheet.blocks).toHaveLength(2);
      expect(latestSheet.blocks[0].spans).toEqual([{ kind: 'text', text: '买牛奶', bold: true }]);
      expect(latestSheet.blocks[1].spans).toEqual([{ kind: 'text', text: '面包', bold: true }]);

      // Focus automatically moved to the newly created 2nd todo at offset 0
      const editor2 = host.querySelector<HTMLDivElement>('[data-rich-editing="true"]')!;
      expect(editor2.getAttribute('data-block-id')).toBe(latestSheet.blocks[1].id);

      // Press Backspace at offset 0 of 2nd todo -> merges back into 1st todo!
      act(() => {
        editor2.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Backspace',
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      expect(latestSheet.blocks).toHaveLength(1);
      expect(latestSheet.blocks[0].spans).toEqual([
        { kind: 'text', text: '买牛奶面包', bold: true },
      ]);

      // Hardware back gesture while actively editing MUST exit edit mode first without popping outer page
      expect(host.querySelector('[data-rich-editing="true"]')).toBeTruthy();
      act(() => {
        expect(dispatchHardwareBack()).toBe(true);
      });
      expect(outerNavPopped).toBe(false);
      expect(host.querySelector('[data-rich-editing="true"]')).toBeNull();

      // Now that editing has exited, a subsequent hardware back pops the outer page stack
      act(() => {
        expect(dispatchHardwareBack()).toBe(true);
      });
      expect(outerNavPopped).toBe(true);
    } finally {
      unregisterOuterNav();
    }
  });

  it('supports peeling (unredacting) and deleting privacy tape via chip buttons, Android beforeinput Backspace (even when trailing), and static peek bar', () => {
    let latestSheet: TearSheet = {
      id: 'sheet_tape_del',
      seed: 305,
      title: '胶带删除测试',
      stock: 'lined',
      sheetKind: 'checklist',
      headerStamp: null,
      blocks: [
        {
          id: 'todo_only_tape',
          type: 'todo',
          checked: false,
          spans: [
            {
              kind: 'redacted',
              text: '取件码8899',
              masked: true,
              len: 7,
              piiType: 'custom',
              tokenRef: '[CUSTOM_SEL]',
            },
          ],
        },
        {
          id: 'todo_mid_tape',
          type: 'todo',
          checked: false,
          spans: [
            { kind: 'text', text: '密码：' },
            {
              kind: 'redacted',
              text: '654321',
              masked: true,
              len: 6,
              piiType: 'custom',
              tokenRef: '[CUSTOM_SEL]',
            },
          ],
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    };

    const renderCanvas = () => {
      act(() => {
        if (!root) root = createRoot(host);
        root.render(
          <InkProvider tier="lo" grain={false} defs={false} textures={false}>
            <SheetCanvas
              sheet={latestSheet}
              mode="owner"
              onUpdateSheet={(updater) => {
                latestSheet = updater(latestSheet);
                renderCanvas();
              }}
            />
          </InkProvider>,
        );
      });
    };

    renderCanvas();

    // 1. Static view: click "查看" on todo_only_tape -> click "撕掉胶带" -> restores plain text!
    const staticRow1 = host.querySelector<HTMLElement>('[data-block-id="todo_only_tape"]')!;
    const peekBtn = staticRow1.querySelector<HTMLButtonElement>('button')!;
    expect(peekBtn).toBeTruthy();
    act(() => {
      peekBtn.click();
    });
    const peelInStaticBtn = Array.from(staticRow1.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('撕掉胶带'),
    )!;
    expect(peelInStaticBtn).toBeTruthy();
    act(() => {
      peelInStaticBtn.click();
    });
    expect(latestSheet.blocks[0].spans).toEqual([{ kind: 'text', text: '取件码8899' }]);

    // 2. Edit mode: tap todo_mid_tape -> caret lands at end (after trailing redacted chip) -> Android beforeinput deleteContentBackward deletes the chip!
    const row2 = host.querySelector<HTMLElement>('[data-block-id="todo_mid_tape"]')!;
    act(() => {
      row2.dispatchEvent(makePointerEvent('pointerdown', { pointerId: 3, clientX: 30, clientY: 30 }));
      row2.dispatchEvent(makePointerEvent('pointerup', { pointerId: 3, clientX: 30, clientY: 30 }));
    });
    const liveEditor2 = host.querySelector<HTMLDivElement>('[data-rich-editing="true"]')!;
    expect(liveEditor2).toBeTruthy();
    expect(liveEditor2.querySelectorAll('[data-ts-redacted-key]')).toHaveLength(1);

    act(() => {
      const beforeInputEv = new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'deleteContentBackward',
      });
      liveEditor2.dispatchEvent(beforeInputEv);
    });
    expect(liveEditor2.querySelectorAll('[data-ts-redacted-key]')).toHaveLength(0);
    expect(latestSheet.blocks[1].spans).toEqual([{ kind: 'text', text: '密码：' }]);

    // 3. Re-add a redacted span and test inline chip "×" delete button directly inside editor
    act(() => {
      latestSheet = {
        ...latestSheet,
        blocks: latestSheet.blocks.map((b) =>
          b.id === 'todo_mid_tape'
            ? {
                ...b,
                spans: [
                  { kind: 'text', text: '门禁' },
                  {
                    kind: 'redacted',
                    text: '1122',
                    masked: true,
                    len: 4,
                    piiType: 'custom',
                    tokenRef: '[CUSTOM_SEL]',
                  },
                ],
              }
            : b,
        ),
      };
      renderCanvas();
    });

    const chipDelBtn = host.querySelector<HTMLElement>(
      '[data-ts-redacted-action="delete"]',
    )!;
    expect(chipDelBtn).toBeTruthy();
    act(() => {
      chipDelBtn.dispatchEvent(makePointerEvent('pointerdown', { pointerId: 4 }));
    });
    expect(latestSheet.blocks[1].spans).toEqual([{ kind: 'text', text: '门禁' }]);
  });

  it('does not stack or inherit cancelled styles when continuously typing and toggling styles on and off', () => {
    let latestSheet: TearSheet = {
      id: 'sheet_untoggle_1',
      seed: 412,
      title: '连续样式测试',
      stock: 'lined',
      sheetKind: 'checklist',
      headerStamp: null,
      blocks: [
        {
          id: 'todo_style_seq',
          type: 'todo',
          checked: false,
          spans: [{ kind: 'text', text: '' }],
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    };

    const renderCanvas = () => {
      act(() => {
        if (!root) root = createRoot(host);
        root.render(
          <InkProvider tier="lo" grain={false} defs={false} textures={false}>
            <SheetCanvas
              sheet={latestSheet}
              mode="owner"
              onUpdateSheet={(updater) => {
                latestSheet = updater(latestSheet);
                renderCanvas();
              }}
            />
          </InkProvider>,
        );
      });
    };

    renderCanvas();

    const blockEl = host.querySelector<HTMLElement>('[data-block-id="todo_style_seq"]')!;
    act(() => {
      blockEl.dispatchEvent(makePointerEvent('pointerdown', { pointerId: 1, clientX: 24, clientY: 24 }));
      blockEl.dispatchEvent(makePointerEvent('pointerup', { pointerId: 1, clientX: 24, clientY: 24 }));
    });

    const getEditor = () => host.querySelector<HTMLDivElement>('[data-rich-editing="true"]')!;
    const typeAtActiveCaret = (chars: string) => {
      const editor = getEditor();
      const sel = window.getSelection()!;
      expect(sel.rangeCount).toBeGreaterThan(0);
      const range = sel.getRangeAt(0);
      expect(range.startContainer.nodeType).toBe(Node.TEXT_NODE);
      const textNode = range.startContainer as Text;
      const before = (textNode.nodeValue ?? '').slice(0, range.startOffset);
      const after = (textNode.nodeValue ?? '').slice(range.startOffset);
      textNode.nodeValue = `${before}${chars}${after}`;
      const nextCaret = before.length + chars.length;
      const nextRange = document.createRange();
      nextRange.setStart(textNode, nextCaret);
      nextRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(nextRange);
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    };

    const findToolbarBtn = (ariaLabel: string) =>
      host.querySelector<HTMLButtonElement>(`[role="toolbar"] button[aria-label="${ariaLabel}"]`)!;

    // 1. Enable Bold -> type "重点A"
    act(() => {
      findToolbarBtn('加粗').click();
    });
    expect(findToolbarBtn('加粗').getAttribute('aria-pressed')).toBe('true');
    expect(getEditor().querySelector('[data-ts-zws="1"]')?.parentElement).toBe(getEditor());

    act(() => {
      typeAtActiveCaret('重点A');
    });
    expect(latestSheet.blocks[0].spans).toEqual([
      { kind: 'text', text: '重点A', bold: true },
    ]);

    // 2. Cancel Bold -> typing anchor MUST be a top-level sibling (never nested inside bold span!) -> type "普通B"
    act(() => {
      findToolbarBtn('加粗').click();
    });
    expect(findToolbarBtn('加粗').getAttribute('aria-pressed')).toBe('false');
    const plainAnchor = getEditor().querySelector<HTMLElement>('[data-ts-zws="1"]')!;
    expect(plainAnchor).toBeTruthy();
    expect(plainAnchor.parentElement).toBe(getEditor());
    expect(plainAnchor.dataset.bold).toBeUndefined();

    act(() => {
      typeAtActiveCaret('普通B');
    });
    expect(latestSheet.blocks[0].spans).toEqual([
      { kind: 'text', text: '重点A', bold: true },
      { kind: 'text', text: '普通B' },
    ]);

    // 3. Enable Italic + Crimson Ink (#c2412d) + Large font -> type "红斜大C"
    act(() => {
      findToolbarBtn('斜体').click();
      findToolbarBtn('字号与字色').click();
    });
    act(() => {
      findToolbarBtn('朱砂批红').click();
      const lgBtn = Array.from(
        host.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button'),
      ).find((b) => b.textContent?.trim() === '大')!;
      lgBtn.click();
    });
    act(() => {
      typeAtActiveCaret('红斜大C');
    });

    // 4. Untoggle Crimson Ink & Large font by tapping them again while keeping Italic -> type "仅斜D"
    act(() => {
      findToolbarBtn('朱砂批红').click();
      const lgBtn = Array.from(
        host.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button'),
      ).find((b) => b.textContent?.trim() === '大')!;
      lgBtn.click();
    });
    act(() => {
      typeAtActiveCaret('仅斜D');
    });

    // 5. Untoggle Italic -> type "收尾E" -> must be completely plain with zero stacked marks!
    act(() => {
      findToolbarBtn('斜体').click();
    });
    expect(findToolbarBtn('斜体').getAttribute('aria-pressed')).toBe('false');
    act(() => {
      typeAtActiveCaret('收尾E');
    });

    expect(latestSheet.blocks[0].spans).toEqual([
      { kind: 'text', text: '重点A', bold: true },
      { kind: 'text', text: '普通B' },
      { kind: 'text', text: '红斜大C', italic: true, textColor: '#c2412d', fontSize: 'lg' },
      { kind: 'text', text: '仅斜D', italic: true },
      { kind: 'text', text: '收尾E' },
    ]);
  });

  it('prevents two-finger touchmove and trackpad Ctrl+wheel from zooming the stamp preview popup window while zooming only the inner stamp image', () => {
    const sampleStamp: StampMark = {
      id: 'st_zoom_guard',
      label: '核对无误',
      by: '测试员',
      inkColor: '#c2412d',
      imageDataUrl:
        'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      seedOffset: 1,
      at: 1730000000000,
    };

    act(() => {
      root = createRoot(host);
      root.render(
        <InkProvider tier="lo" grain={false} defs={false} textures={false}>
          <StampImagePreviewDialog stamp={sampleStamp} onClose={() => {}} />
        </InkProvider>,
      );
    });

    const dialogEl = host.querySelector<HTMLDialogElement>('dialog')!;
    const stageEl = host.querySelector<HTMLDivElement>('[data-stamp-zoom-stage="true"]')!;
    const stampImg = stageEl.querySelector<HTMLImageElement>('img')!;
    const headingEl = dialogEl.querySelector('h1')!;
    expect(dialogEl.open).toBe(true);
    expect(stageEl).toBeTruthy();
    expect(stampImg.style.transform).toContain('scale(1)');

    // 1. Two-finger touchmove on the popup header/card outside the stamp stage MUST be preventDefault'd and MUST NOT scale dialog or image
    const twoFingerTouchMove = new Event('touchmove', { bubbles: true, cancelable: true });
    Object.defineProperty(twoFingerTouchMove, 'touches', {
      value: [
        { clientX: 40, clientY: 40 },
        { clientX: 180, clientY: 180 },
      ],
    });
    act(() => {
      headingEl.dispatchEvent(twoFingerTouchMove);
    });
    expect(twoFingerTouchMove.defaultPrevented).toBe(true);
    expect(dialogEl.style.transform).toBe('');
    expect(stampImg.style.transform).toContain('scale(1)');

    // 2. Trackpad pinch (Ctrl+wheel) on the popup header/card outside the stamp stage MUST be preventDefault'd and MUST NOT scale dialog or image
    const popupCtrlWheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -80,
    });
    act(() => {
      headingEl.dispatchEvent(popupCtrlWheel);
    });
    expect(popupCtrlWheel.defaultPrevented).toBe(true);
    expect(dialogEl.style.transform).toBe('');
    expect(stampImg.style.transform).toContain('scale(1)');

    // 3. Two-finger pointer pinch strictly inside `data-stamp-zoom-stage` zooms ONLY the stamp `<img>`, leaving `<dialog>` unscaled
    act(() => {
      stageEl.dispatchEvent(
        makePointerEvent('pointerdown', { pointerId: 11, clientX: 100, clientY: 100 }),
      );
      stageEl.dispatchEvent(
        makePointerEvent('pointerdown', { pointerId: 12, clientX: 160, clientY: 100 }),
      );
      stageEl.dispatchEvent(
        makePointerEvent('pointermove', { pointerId: 12, clientX: 220, clientY: 100 }),
      );
      stageEl.dispatchEvent(
        makePointerEvent('pointerup', { pointerId: 12, clientX: 220, clientY: 100 }),
      );
      stageEl.dispatchEvent(
        makePointerEvent('pointerup', { pointerId: 11, clientX: 100, clientY: 100 }),
      );
    });
    expect(stampImg.style.transform).toContain('scale(2)');
    expect(dialogEl.style.transform).toBe('');
  });

  it('uses 分享链接 (never 分享连接) across relay share link generation progress stages', async () => {
    const sampleSheet: TearSheet = {
      id: 's_link_wording',
      seed: 77,
      title: '文案校验便签',
      stock: 'lined',
      sheetKind: 'checklist',
      headerStamp: null,
      blocks: [{ id: 'b1', type: 'todo', checked: false, spans: [{ kind: 'text', text: '买橙子' }] }],
      createdAt: 1,
      updatedAt: 1,
    };

    const stages: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/v1/relay/sessions')) {
        return new Response(
          JSON.stringify({
            shortId: 'abc1234',
            uploadToken: 'up_tok',
            ownerToken: 'own_tok',
            allowGuestAppend: false,
            expiresAt: Date.now() + 3600_000,
            uploadAssetUrl: '/api/v1/relay/abc1234/assets',
            commitSheetUrl: '/api/v1/relay/abc1234/sheet',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          shortId: 'abc1234',
          shareUrl: 'https://example.com/s/abc1234',
          rev: 1,
          allowGuestAppend: false,
          expiresAt: Date.now() + 3600_000,
          sheet: sampleSheet,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    try {
      await publishSheetToRelay({
        sheet: sampleSheet,
        ttlSeconds: 3600,
        allowGuestAppend: false,
        onProgress: (st) => stages.push(st),
      });
      expect(stages).toContain('正在准备分享链接…');
      expect(stages).toContain('正在生成分享链接…');
      expect(stages.join('|')).not.toContain('分享连接');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
