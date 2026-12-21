"use client";
import { Check, ChevronDown } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Multi-select chips (accessible toggle buttons). `initialVisible` shows the first N options plus any
 * selected ones, with a "More" toggle for the rest, so long lists (cities) don't become a wall.
 */
export function Chips<T extends string>({ label, hint, options, value, onChange, render, required, initialVisible }: { label: string; hint?: string; options: readonly T[]; value: T[]; onChange: (v: T[]) => void; render?: (o: T) => string; required?: boolean; initialVisible?: number }) {
  const [all, setAll] = useState(false);
  const visible = all || !initialVisible ? options : options.filter((o, i) => i < initialVisible || value.includes(o));
  const hidden = options.length - visible.length;
  return (
    <fieldset>
      <legend className="text-sm font-medium">
        {label}
        {required && <><span className="text-bad" aria-hidden="true"> *</span><span className="sr-only"> (required)</span></>}
      </legend>
      {hint && <p className="mt-0.5 text-[13px] text-muted-foreground">{hint}</p>}
      <div className="mt-2.5 flex flex-wrap gap-2">
        {visible.map((o) => {
          const on = value.includes(o);
          return (
            <button
              key={o}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? value.filter((x) => x !== o) : [...value, o])}
              className={cn("inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border px-4 text-sm transition-colors duration-150", on ? "border-primary bg-primary-soft font-medium text-primary" : "bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground")}
            >
              {on && <Check className="size-3.5" aria-hidden="true" />}
              {render ? render(o) : o}
            </button>
          );
        })}
        {(hidden > 0 || (all && initialVisible)) && (
          <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className="inline-flex h-10 cursor-pointer items-center gap-1 rounded-full px-3 text-sm font-medium text-primary hover:bg-primary-soft">
            {all ? "Fewer" : `${hidden} more`}
            <ChevronDown className={cn("size-4 transition-transform", all && "rotate-180")} aria-hidden="true" />
          </button>
        )}
      </div>
    </fieldset>
  );
}
