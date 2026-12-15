export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="mark">
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <rect x="6" y="7" width="9" height="7" rx="1.5" fill="#fff" />
      <rect x="17" y="18" width="9" height="7" rx="1.5" fill="#fff" />
      <path
        d="M10.5 14v6.5H17"
        fill="none"
        stroke="#fff"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
