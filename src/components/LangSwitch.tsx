"use client";
export default function LangSwitch({ current }: { current: string }) {
  return (
    <select
      aria-label="Language"
      value={current}
      onChange={(e) => {
        document.cookie = `lang=${e.target.value}; path=/; max-age=31536000; samesite=lax`;
        location.reload();
      }}
      style={{ padding: "6px 8px", borderRadius: 999 }}
    >
      <option value="ru">RU</option>
      <option value="uz">UZ</option>
      <option value="en">EN</option>
    </select>
  );
}
