import React, { useId, useState } from 'react';
import {
  loadSavedCustomStamps,
  rememberCustomStamp,
  STAMP_COLOR_SWATCHES,
  STAMP_PRESETS,
  type CustomStampPreset,
} from '@/lib/collab/persona';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Icon } from '@/components/ui/icon';

interface CustomStampBarProps {
  seed: number | string;
  onApplyStamp: (label: string, color: string) => void;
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

  const [savedStamps, setSavedStamps] = useState<CustomStampPreset[]>(() =>
    loadSavedCustomStamps(),
  );
  const [customOpen, setCustomOpen] = useState(defaultExpandedCustom);
  const [customLabel, setCustomLabel] = useState('');
  const [customColor, setCustomColor] = useState<string>(STAMP_COLOR_SWATCHES[0].color);

  const handleSubmitCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customLabel.trim().slice(0, 8);
    if (!cleaned) return;
    const next = rememberCustomStamp(cleaned, customColor);
    setSavedStamps(next);
    onApplyStamp(cleaned, customColor);
    setCustomLabel('');
    if (!defaultExpandedCustom) {
      setCustomOpen(false);
    }
  };

  return (
    <div className="w-full space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {!hideQuickButtons &&
          [...STAMP_PRESETS, ...savedStamps].map((preset) => (
            <Button
              key={`${preset.label}:${preset.color}`}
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

        {!defaultExpandedCustom && (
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
        )}
      </div>

      {customOpen && (
        <form
          onSubmit={handleSubmitCustom}
          className="flex flex-wrap items-end gap-2 rounded-xs border border-dashed border-pencil-mark/70 bg-paper/80 p-2.5"
        >
          <div className="min-w-[9.5rem] flex-1 space-y-1">
            <Label htmlFor={textInputId} className="block font-hand text-xs font-bold text-ink">
              印章内容（最多 8 个字）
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
              placeholder="例如：我带饮料 / 已核对"
              className="h-9 text-sm"
            />
          </div>

          <div className="space-y-1">
            <span className="block font-hand text-xs font-bold text-ink">印泥颜色</span>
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
                      active ? 'scale-110 ring-2 ring-ink ring-offset-1' : 'opacity-85 hover:opacity-100'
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
            disabled={!customLabel.trim()}
            className="h-9"
          >
            盖上去
          </Button>
        </form>
      )}
    </div>
  );
}
