/** The Bayview Status mark and wordmark (from the design's sidebar). */
export function Logo({ subtitle }: { subtitle: string }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg viewBox="0 0 28 28" className="size-[26px] flex-none" aria-hidden="true">
        <rect x="1" y="1" width="26" height="26" rx="6" fill="var(--tx)" />
        <path
          d="M8 8.5h12M8 19.5h12M14 8.5v11"
          stroke="var(--bg)"
          strokeWidth="2.6"
          strokeLinecap="square"
          fill="none"
        />
        <circle cx="23" cy="5" r="4" fill="var(--a-bar)" stroke="var(--bg)" strokeWidth="2" />
      </svg>
      <span className="flex flex-col leading-[1.15]">
        <span className="text-base font-bold tracking-[-0.01em]">
          Bayview <span className="font-medium">Status</span>
        </span>
        <span className="muted text-xs font-medium">{subtitle}</span>
      </span>
    </span>
  );
}
