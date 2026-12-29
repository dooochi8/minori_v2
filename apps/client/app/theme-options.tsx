import { JellyMoon, JellySun, JellyWorkspace, type JellyHandle, type JellyIcon } from "madeofjelly";
import { useRef } from "react";

import type { ThemePreference } from "./app-shell-model.js";
import { jellyIconProps } from "./jelly-icon.js";

type ThemeOption = Readonly<{ value: ThemePreference; label: string; description: string; icon: JellyIcon }>;

const THEME_OPTIONS: readonly ThemeOption[] = [
  { value: "light", label: "ライト", description: "明るい背景で表示", icon: JellySun },
  { value: "dark", label: "ダーク", description: "暗い背景で表示", icon: JellyMoon },
  { value: "system", label: "システム", description: "端末の設定に合わせる", icon: JellyWorkspace },
];

function ThemeOptionField({ option, checked, onChoose }: { readonly option: ThemeOption; readonly checked: boolean; readonly onChoose: (theme: ThemePreference) => void }) {
  const handle = useRef<JellyHandle>(null);
  const Icon = option.icon;
  return (
    <label className="theme-option">
      <input
        type="radio"
        name="theme"
        value={option.value}
        checked={checked}
        onChange={() => {
          handle.current?.play();
          onChoose(option.value);
        }}
      />
      <span>
        <strong><Icon {...jellyIconProps("1.75rem", "own")} ref={handle} trigger="manual" />{option.label}</strong>
        <small>{option.description}</small>
      </span>
    </label>
  );
}

export function ThemeOptions({ theme, onChoose }: { readonly theme: ThemePreference; readonly onChoose: (theme: ThemePreference) => void }) {
  return (
    <fieldset className="theme-options">
      <legend className="sr-only">表示テーマを選択</legend>
      {THEME_OPTIONS.map((option) => <ThemeOptionField key={option.value} option={option} checked={theme === option.value} onChoose={onChoose} />)}
    </fieldset>
  );
}
