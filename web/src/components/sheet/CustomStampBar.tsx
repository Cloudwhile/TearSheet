import React, { useId, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import type { StampMark } from '@/types/sheet';
import {
  loadSavedCustomStamps,
  rememberCustomStamp,
  removeSavedCustomStamp,
  STAMP_COLOR_SWATCHES,
  STAMP_PRESETS,
  type CustomStampPreset,
} from '@/lib/collab/persona';
import { pickNativeImageForApp } from '@/lib/native/nativeBridge';
import { sanitizeStampImageToDataUrl } from '@/lib/privacy/imageSanitizer';
import { StampImagePreviewDialog } from './StampImagePreviewDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Icon } from '@/components/ui/icon';

interface CustomStampBarProps {
  seed: number | string;
  onApplyStamp: (label: string, color: string, imageDataUrl?: string) => void;
  defaultExpandedCustom?: boolean;
  hideQuickButtons?: boolean;
}

export function CustomStampBar({
  seed,
  onApplyStamp,
  defaultExpandedCustom = false,
  hideQuickButtons = false,
}: CustomStampBarProps) {
  const textInputId = useId();
  const colorInputId = useId();
  const imgInputRef = useRef<HTMLInputElement | null>(null);

  const [savedStamps, setSavedStamps] = useState<CustomStampPreset[]>(() =>
    loadSavedCustomStamps(),
  );
  const [customOpen, setCustomOpen] = useState(defaultExpandedCustom);
  const [customLabel, setCustomLabel] = useState('');
  const [customColor, setCustomColor] = useState<string>(STAMP_COLOR_SWATCHES[0].color);
  const [customImgDataUrl, setCustomImgDataUrl] = useState<string | undefined>(undefined);
  const [busyImg, setBusyImg] = useState(false);
  const [imgError, setImgError] = useState<string | null>(null);
  const [previewStamp, setPreviewStamp] = useState<StampMark | null>(null);

  const triggerStampImagePicker = async () => {
    setImgError(null);
    if (Capacitor.isNativePlatform()) {
      setBusyImg(true);
      try {
        const picked = await pickNativeImageForApp({ maxEdge: 320, preserveAlpha: true });
        if (picked?.cancelled) {
          return;
        }
        if (picked?.picked && picked.dataUrl) {
          const clean = await sanitizeStampImageToDataUrl(picked.dataUrl);
          setCustomImgDataUrl(clean);
          setCustomOpen(true);
          return;
        }
        if (picked?.error) {
          setImgError(picked.error);
          setCustomOpen(true);
          return;
        }
      } catch (err) {
        setImgError(err instanceof Error ? err.message : '读取所选图片失败');
      } finally {
        setBusyImg(false);
      }
    }
    imgInputRef.current?.click();
  };

  const handlePickStampImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImgError(null);
    setBusyImg(true);
    try {
      const sanitized = await sanitizeStampImageToDataUrl(file);
      setCustomImgDataUrl(sanitized);
      setCustomOpen(true);
    } catch (err) {
      setImgError(err instanceof Error ? err.message : '无法解析该图片，请换一张 PNG/JPG/WebP 图片');
      setCustomOpen(true);
    } finally {
      setBusyImg(false);
    }
  };

  const handleSubmitCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customLabel.trim().slice(0, 8);
    if (!cleaned && !customImgDataUrl) return;
    const next = rememberCustomStamp(cleaned, customColor, customImgDataUrl);
    setSavedStamps(next);
    onApplyStamp(cleaned, customColor, customImgDataUrl);
    setCustomLabel('');
    setCustomImgDataUrl(undefined);
    if (!defaultExpandedCustom) {
      setCustomOpen(false);
    }
  };

  return (
    <div className="w-full space-y-2">
      <input
        ref={imgInputRef}
        type="file"
        accept="image/*"
        onChange={handlePickStampImage}
        className="hidden"
      />

      <div className="flex flex-wrap items-center gap-1.5">
        {!hideQuickButtons &&
          STAMP_PRESETS.map((preset) => (
            <Button
              key={`builtin:${preset.label}:${preset.color}`}
              type="button"
              variant="secondary"
              size="xs"
              seed={`st-btn:${seed}:${preset.label}`}
              onClick={() => onApplyStamp(preset.label, preset.color)}
              className="gap-1.5"
            >
              <span
                aria-hidden="true"
                style={{ backgroundColor: preset.color }}
                className="inline-block size-2.5 shrink-0 rounded-full"
              />
              <span>盖「{preset.label}」</span>
            </Button>
          ))}

        {!hideQuickButtons &&
          savedStamps.map((preset, idx) => (
            <span
              key={preset.id ?? `saved:${preset.label}:${preset.color}:${idx}`}
              className="inline-flex items-center gap-0.5"
            >
              <Button
                type="button"
                variant="secondary"
                size="xs"
                seed={`st-saved:${seed}:${preset.id ?? idx}`}
                onClick={() => onApplyStamp(preset.label, preset.color, preset.imageDataUrl)}
                className="gap-1.5"
              >
                {preset.imageDataUrl ? (
                  <img
                    src={preset.imageDataUrl}
                    alt=""
                    className="size-4 shrink-0 rounded-2xs object-contain"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    style={{ backgroundColor: preset.color }}
                    className="inline-block size-2.5 shrink-0 rounded-full"
                  />
                )}
                <span>{preset.label ? `盖「${preset.label}」` : '盖图片章'}</span>
              </Button>
              <button
                type="button"
                title="删除此预设印章"
                aria-label={`删除预设印章 ${preset.label || '图片章'}`}
                onClick={() => setSavedStamps(removeSavedCustomStamp(preset))}
                className="inline-flex size-5 cursor-pointer items-center justify-center rounded-full text-xs text-ink-muted hover:bg-red/12 hover:text-red"
              >
                ×
              </button>
            </span>
          ))}

        {!defaultExpandedCustom && (
          <>
            <Button
              type="button"
              variant={customOpen ? 'default' : 'outline'}
              size="xs"
              aria-expanded={customOpen}
              seed={`st-custom-toggle:${seed}`}
              onClick={() => setCustomOpen((v) => !v)}
            >
              <Icon name="plus" size={12} />
              自定义盖章
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={busyImg}
              seed={`st-img-pick:${seed}`}
              onClick={() => void triggerStampImagePicker()}
            >
              <Icon name="image" size={12} />
              {busyImg ? '处理中…' : '图片盖章'}
            </Button>
          </>
        )}
      </div>

      {imgError && (
        <p role="alert" className="rounded-xs bg-red/10 px-2.5 py-1.5 font-hand text-xs font-bold text-red">
          {imgError}
        </p>
      )}

      {customOpen && (
        <form
          onSubmit={handleSubmitCustom}
          className="space-y-2.5 rounded-xs border border-dashed border-pencil-mark/70 bg-paper/85 p-2.5"
        >
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[9rem] flex-1 space-y-1">
              <Label htmlFor={textInputId} className="block font-hand text-xs font-bold text-ink">
                印章文字（选填，最多 8 个字）
              </Label>
              <Input
                id={textInputId}
                name="stampLabel"
                type="text"
                maxLength={8}
                enterKeyHint="done"
                seed={`st-custom-txt:${seed}`}
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                placeholder={customImgDataUrl ? '可留空或配短字…' : '例如：我带饮料 / 已核对'}
                className="h-9 text-sm"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyImg}
                seed={`st-form-img:${seed}`}
                onClick={() => void triggerStampImagePicker()}
                className="h-9"
              >
                <Icon name="image" size={14} />
                {customImgDataUrl ? '更换图片' : '选图片做章'}
              </Button>
            </div>
          </div>

          {customImgDataUrl && (
            <div className="flex items-center justify-between gap-2 rounded-xs bg-slip px-2.5 py-1.5 font-hand text-xs">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setPreviewStamp({
                      id: 'draft-preview',
                      label: customLabel.trim(),
                      by: '预览',
                      inkColor: customColor,
                      imageDataUrl: customImgDataUrl,
                      seedOffset: 1,
                      at: Date.now(),
                    })
                  }
                  title="点击放大查看印章图片"
                  className="cursor-zoom-in rounded-xs transition-transform hover:scale-105"
                >
                  <img
                    src={customImgDataUrl}
                    alt="印章图片预览"
                    style={{ borderColor: customColor }}
                    className="size-10 rounded-xs border-2 object-contain p-0.5"
                  />
                </button>
                <span className="text-ink-soft">已选印章图案（点图可放大预览）</span>
              </div>
              <button
                type="button"
                onClick={() => setCustomImgDataUrl(undefined)}
                className="cursor-pointer px-1.5 py-0.5 font-bold text-red hover:underline"
              >
                移除图片
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="space-y-1">
              <span className="block font-hand text-xs font-bold text-ink">印泥 / 印框颜色</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {STAMP_COLOR_SWATCHES.map((sw) => {
                  const active = customColor.toLowerCase() === sw.color.toLowerCase();
                  return (
                    <button
                      key={sw.color}
                      type="button"
                      aria-label={sw.name}
                      aria-pressed={active}
                      title={sw.name}
                      onClick={() => setCustomColor(sw.color)}
                      style={{ backgroundColor: sw.color }}
                      className={`size-6 cursor-pointer rounded-full transition-transform ${
                        active
                          ? 'scale-110 ring-2 ring-ink ring-offset-1'
                          : 'opacity-85 hover:opacity-100'
                      }`}
                    />
                  );
                })}

                <label
                  htmlFor={colorInputId}
                  title="自选任意颜色"
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-xs border border-pencil-mark bg-paper px-1.5 font-hand text-xs text-ink"
                >
                  <input
                    id={colorInputId}
                    name="stampColor"
                    type="color"
                    value={customColor}
                    onChange={(e) => setCustomColor(e.target.value)}
                    className="size-4 cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span>自选</span>
                </label>
              </div>
            </div>

            <Button
              type="submit"
              variant="default"
              size="sm"
              seed={`st-custom-apply:${seed}`}
              disabled={!customLabel.trim() && !customImgDataUrl}
              className="h-9"
            >
              盖上去
            </Button>
          </div>
        </form>
      )}

      <StampImagePreviewDialog
        stamp={previewStamp}
        onClose={() => setPreviewStamp(null)}
        onSavedToPresets={() => setSavedStamps(loadSavedCustomStamps())}
      />
    </div>
  );
}
