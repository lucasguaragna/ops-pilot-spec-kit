import type { ReactNode } from "react";
import type { Tone } from "../model/trace-view.ts";

const ICONS: Record<Tone, string> = { neutral: "•", accent: "◆", ok: "✓", warning: "!", critical: "✕" };

/** Meaning never rides on color alone: every badge pairs a color with an icon and text. */
export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`badge badge--${tone}`}>
      <span aria-hidden="true" className="badge__icon">
        {ICONS[tone]}
      </span>
      {children}
    </span>
  );
}
