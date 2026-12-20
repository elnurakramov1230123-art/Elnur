"use client";
import { useState } from "react";

export type LookItem = { code: string; kind: string; title: string; image: string | null };

export default function LooksGallery({ looks, labels, selectable, selected, onToggle }: {
  looks: LookItem[];
  labels: Record<string, string>;
  selectable?: boolean;
  selected?: string[];
  onToggle?: (code: string) => void;
}) {
  const kinds = [...new Set(looks.map((l) => l.kind))];
  const [kind, setKind] = useState(kinds[0]);
  return (
    <div>
      {!selectable && (
        <div className="tabs" role="tablist">
          {kinds.map((k) => (
            <button key={k} role="tab" aria-selected={k === kind} className={`tab ${k === kind ? "on" : ""}`} onClick={() => setKind(k)}>
              {labels[k] ?? k}
            </button>
          ))}
        </div>
      )}
      <div className="grid g4">
        {looks.filter((l) => selectable || l.kind === kind).map((l) => {
          const on = selected?.includes(l.code);
          const Inner = (
            <>
              <div className="ph">{l.image ? <img src={l.image} alt={l.title} loading="lazy" /> : l.title}</div>
              <div className="cap"><span>{l.title}</span>{selectable && <span>{on ? "✓" : "+"}</span>}</div>
            </>
          );
          return selectable ? (
            <button key={l.code} type="button" className={`look ${on ? "selected" : ""}`} onClick={() => onToggle?.(l.code)} aria-pressed={on}>{Inner}</button>
          ) : (
            <a key={l.code} className="look reveal" href={`/order?look=${l.code}`}>{Inner}</a>
          );
        })}
      </div>
    </div>
  );
}
