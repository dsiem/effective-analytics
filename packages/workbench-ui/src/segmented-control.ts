export const segmentedControlClasses = {
  group:
    "inline-flex items-center gap-0.5 rounded-lg border border-(--border) bg-(--surface-soft) p-0.5",
  option:
    "min-h-7.5 rounded-[0.3125rem] border border-transparent px-2.5 py-1 text-[0.75rem] font-medium text-(--muted) " +
    "[&:is(:hover,input:hover+*)]:text-(--foreground) motion-safe:[transition:background_140ms,box-shadow_140ms] " +
    "wb-segment-selected:border-(--border) wb-segment-selected:bg-(--surface) wb-segment-selected:font-semibold " +
    "wb-segment-selected:text-(--foreground) wb-segment-selected:shadow-(--shadow)",
} as const;
