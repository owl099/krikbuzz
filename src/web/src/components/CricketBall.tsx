import { useId } from 'react';

/** The ball behind a header's top right corner. Clipped here, so the header itself can let its menu hang out. */
export function CricketBall({ size, className, seam = true }: { size: number; className: string; seam?: boolean }) {
  const gradient = useId();
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
      <svg width={size} height={size} viewBox="0 0 300 300" className={`absolute ${className}`}>
        <defs>
          <linearGradient id={gradient} x1="0.15" y1="0.1" x2="0.85" y2="0.9">
            <stop offset="0" stopColor="#B8384A" />
            <stop offset="1" stopColor="#4E0F20" />
          </linearGradient>
        </defs>
        <circle cx="150" cy="150" r="150" fill={`url(#${gradient})`} />
        {seam && <path d="M88 14C140 90 140 210 88 286" fill="none" stroke="#E08A94" strokeWidth="2" />}
        <path
          d="M78 18C130 92 130 208 78 282M98 10C150 88 150 212 98 290"
          fill="none"
          stroke="#F3D9DD"
          strokeWidth="7"
          strokeDasharray="2.5 8"
          opacity="0.75"
        />
      </svg>
    </div>
  );
}
