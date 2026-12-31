import React from 'react';

interface AmpScrewProps {
  className?: string;
}

export const AmpScrew: React.FC<AmpScrewProps> = ({ className = '' }) => (
  <span
    aria-hidden="true"
    className={`inline-block w-2.5 h-2.5 rounded-full bg-gradient-to-br from-neutral-300 via-neutral-500 to-neutral-800 border border-black/80 shadow-inner relative shrink-0 pointer-events-none ${className}`}
  >
    <span className="absolute inset-x-[2px] top-1/2 -translate-y-1/2 h-[1px] bg-black/80 rotate-35" />
  </span>
);

interface DecorativeKnobProps {
  label: string;
  angle: number;
  size?: 'sm' | 'md';
}

/**
 * Strictly visual/ornamental vintage amp knob (Marshall/classic tube style).
 * Non-interactive hardware bezel detail (aria-hidden, pointer-events-none).
 */
export const DecorativeKnob: React.FC<DecorativeKnobProps> = ({ label, angle, size = 'md' }) => {
  const dim = size === 'sm' ? 'w-7 h-7' : 'w-9 h-9';
  const innerDim = size === 'sm' ? 'w-5 h-5' : 'w-6 h-6';
  return (
    <div aria-hidden="true" className="flex flex-col items-center select-none pointer-events-none shrink-0">
      <div
        className={`${dim} rounded-full relative flex items-center justify-center shadow-[0_3px_6px_rgba(0,0,0,0.65)]`}
        style={{
          background:
            'repeating-conic-gradient(from 0deg, #1b1c20 0deg 12deg, #0b0c0e 12deg 24deg)',
          border: '1.5px solid #2b2d34',
        }}
      >
        <div
          className={`${innerDim} rounded-full relative`}
          style={{
            background:
              'radial-gradient(circle at 35% 30%, #e9c97b 0%, #b78d3e 55%, #6e511c 100%)',
            transform: `rotate(${angle}deg)`,
            boxShadow: 'inset 0 1px 1px rgba(255,255,255,0.45), 0 1px 3px rgba(0,0,0,0.7)',
          }}
        >
          <span className="absolute top-[2px] left-1/2 -translate-x-1/2 w-[2px] h-[7px] bg-neutral-950 rounded-full" />
        </div>
      </div>
      <span className="mt-1 font-display text-[10px] font-bold tracking-wider text-neutral-950/90 uppercase leading-none">
        {label}
      </span>
    </div>
  );
};

interface AmpFaceplateStripProps {
  title?: string;
  subtitle?: string;
  knobs?: { label: string; angle: number }[];
  compact?: boolean;
  pilotColor?: 'amber' | 'ruby' | 'emerald' | 'sky';
}

const DEFAULT_KNOBS = [
  { label: 'Gain', angle: 35 },
  { label: 'Bass', angle: -25 },
  { label: 'Mid', angle: 12 },
  { label: 'Treble', angle: 48 },
  { label: 'Master', angle: 28 },
];

/**
 * Brushed brass faceplate strip with purely ornamental amp knobs, screws, and pilot jewel.
 */
export const AmpFaceplateStrip: React.FC<AmpFaceplateStripProps> = ({
  title,
  subtitle,
  knobs = DEFAULT_KNOBS,
  compact = false,
  pilotColor = 'amber',
}) => {
  const jewelStyle =
    pilotColor === 'ruby'
      ? 'radial-gradient(circle at 35% 30%, #fecaca 0%, #dc2626 42%, #450a0a 100%)'
      : pilotColor === 'emerald'
        ? 'radial-gradient(circle at 35% 30%, #bbf7d0 0%, #16a34a 45%, #052e16 100%)'
        : pilotColor === 'sky'
          ? 'radial-gradient(circle at 35% 30%, #bae6fd 0%, #0284c7 45%, #082f49 100%)'
          : 'radial-gradient(circle at 35% 30%, #fef3c7 0%, #f59e0b 45%, #78350f 100%)';

  const jewelGlow =
    pilotColor === 'ruby'
      ? 'rgba(220,38,38,0.55)'
      : pilotColor === 'emerald'
        ? 'rgba(22,163,74,0.55)'
        : pilotColor === 'sky'
          ? 'rgba(14,165,233,0.55)'
          : 'rgba(245,158,11,0.55)';

  return (
    <div
      className={`amp-brass-plate relative flex items-center justify-between gap-4 border-y border-black/80 ${
        compact ? 'px-4 py-2' : 'px-5 py-2.5'
      }`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <AmpScrew />
        {/* Vintage static pilot jewel lamp */}
        <span
          aria-hidden="true"
          className="w-3.5 h-3.5 rounded-full border-2 border-neutral-900 shrink-0 pointer-events-none"
          style={{ background: jewelStyle, boxShadow: `0 0 8px ${jewelGlow}` }}
        />
        {title && (
          <div className="min-w-0">
            <div className="font-display text-lg md:text-xl font-bold text-neutral-950 tracking-wide uppercase leading-none truncate">
              {title}
            </div>
            {subtitle && (
              <div className="text-[11px] font-medium text-neutral-900/80 leading-tight truncate">
                {subtitle}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Purely decorative knobs on desktop/tablet */}
      <div className="hidden sm:flex items-center gap-3 md:gap-4 shrink-0">
        {knobs.map((k) => (
          <DecorativeKnob key={k.label} label={k.label} angle={k.angle} size={compact ? 'sm' : 'md'} />
        ))}
        <AmpScrew className="ml-1" />
      </div>
      <div className="sm:hidden flex items-center shrink-0">
        <AmpScrew />
      </div>
    </div>
  );
};

interface AmpPanelProps {
  children: React.ReactNode;
  className?: string;
  title?: string;
  subtitle?: string;
  showKnobs?: boolean;
  compactHeader?: boolean;
  pilotColor?: 'amber' | 'ruby' | 'emerald' | 'sky';
}

/**
 * Tube amplifier cabinet container (black tolex + corner screws + brass faceplate).
 */
export const AmpPanel: React.FC<AmpPanelProps> = ({
  children,
  className = '',
  title,
  subtitle,
  showKnobs = false,
  compactHeader = true,
  pilotColor = 'amber',
}) => (
  <div
    className={`amp-tolex amp-cabinet-shadow border border-[#2d271c] relative overflow-hidden ${className}`}
  >
    {/* Subtle top piping accent like classic Marshall/Fender heads */}
    <div aria-hidden="true" className="h-[2px] w-full bg-gradient-to-r from-[#6e511c] via-[#e2be70] to-[#6e511c]" />
    {title && (
      showKnobs ? (
        <AmpFaceplateStrip
          title={title}
          subtitle={subtitle}
          compact={compactHeader}
          pilotColor={pilotColor}
        />
      ) : (
        <div className="amp-brass-plate px-4 py-2 flex items-center justify-between border-b border-black/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <AmpScrew />
            <span className="font-display text-lg font-bold tracking-wide text-neutral-950 uppercase leading-none truncate">
              {title}
            </span>
          </div>
          {subtitle ? (
            <div className="flex items-center gap-2.5 shrink-0">
              <span className="text-[11px] font-semibold text-neutral-900/80 whitespace-nowrap">{subtitle}</span>
              <AmpScrew />
            </div>
          ) : (
            <AmpScrew />
          )}
        </div>
      )
    )}
    <div>{children}</div>
  </div>
);

interface VuMeterGaugeProps {
  label: string;
  value: number; // 0..100
  variant: 'rock' | 'star';
  active?: boolean;
  readoutText?: string;
}

/**
 * Classic analog backlit VU meter gauge with smooth physical needle rotation.
 */
export const VuMeterGauge: React.FC<VuMeterGaugeProps> = ({
  label,
  value,
  variant,
  active = false,
  readoutText,
}) => {
  const clamped = Math.max(0, Math.min(100, value));
  // Needle swings from -52deg (left) to +52deg (right)
  const angleDeg = -52 + (clamped / 100) * 104;

  const isStar = variant === 'star';
  const ready = isStar && clamped >= 50;
  const glowColor = isStar
    ? active
      ? 'rgba(56, 189, 248, 0.42)'
      : ready
        ? 'rgba(251, 191, 36, 0.32)'
        : 'rgba(245, 158, 11, 0.14)'
    : clamped < 30
      ? 'rgba(220, 38, 38, 0.35)'
      : 'rgba(245, 158, 11, 0.2)';

  return (
    <div
      className="relative bg-[#0c0d10] border-2 border-[#3b3426] p-2 shadow-[0_6px_20px_rgba(0,0,0,0.75)] w-[166px]"
      style={{
        boxShadow: `inset 0 0 0 1px rgba(212,168,83,0.35), 0 6px 20px rgba(0,0,0,0.75)`,
      }}
    >
      {/* Meter glass face */}
      <div
        className="relative h-[82px] overflow-hidden border border-black/90"
        style={{
          background: isStar
            ? active
              ? 'radial-gradient(ellipse at 50% 95%, #e0f2fe 0%, #7dd3fc 35%, #1e3a5f 100%)'
              : 'radial-gradient(ellipse at 50% 95%, #fef3c7 0%, #d4a853 45%, #3d2c12 100%)'
            : 'radial-gradient(ellipse at 50% 95%, #fef3c7 0%, #c8a258 42%, #2c2010 100%)',
          boxShadow: `inset 0 0 18px rgba(0,0,0,0.55), 0 0 14px ${glowColor}`,
        }}
      >
        <svg viewBox="0 0 160 88" className="w-full h-full">
          {variant === 'rock' ? (
            <>
              {/* Danger Red Zone */}
              <path
                d="M 22 68 A 62 62 0 0 1 56 26"
                fill="none"
                stroke="#b91c1c"
                strokeWidth="7"
              />
              {/* Normal Amber Zone */}
              <path
                d="M 56 26 A 62 62 0 0 1 106 26"
                fill="none"
                stroke="#1e293b"
                strokeWidth="6"
              />
              {/* Hot Green Zone */}
              <path
                d="M 106 26 A 62 62 0 0 1 138 68"
                fill="none"
                stroke="#15803d"
                strokeWidth="7"
              />
            </>
          ) : (
            <>
              <path
                d="M 22 68 A 62 62 0 0 1 80 20"
                fill="none"
                stroke="#334155"
                strokeWidth="6"
              />
              <path
                d="M 80 20 A 62 62 0 0 1 138 68"
                fill="none"
                stroke={active ? '#0284c7' : '#d97706'}
                strokeWidth="8"
              />
            </>
          )}

          {/* Scale tick marks */}
          {[-48, -32, -16, 0, 16, 32, 48].map((deg) => {
            const rad = ((deg - 90) * Math.PI) / 180;
            const x1 = 80 + Math.cos(rad) * 51;
            const y1 = 82 + Math.sin(rad) * 51;
            const x2 = 80 + Math.cos(rad) * 60;
            const y2 = 82 + Math.sin(rad) * 60;
            return (
              <line
                key={deg}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke="#0b0c0f"
                strokeWidth={deg === 0 ? 2 : 1.3}
              />
            );
          })}

          <text
            x="80"
            y="58"
            textAnchor="middle"
            className="fill-neutral-950 font-bold"
            style={{ fontSize: '12px', fontFamily: '"Barlow Condensed", sans-serif', letterSpacing: '0.12em' }}
          >
            {label}
          </text>
          <text
            x="32"
            y="74"
            textAnchor="middle"
            className="fill-neutral-950/80 font-bold"
            style={{ fontSize: '8px', fontFamily: '"JetBrains Mono", monospace' }}
          >
            {variant === 'rock' ? 'LO' : '0'}
          </text>
          <text
            x="128"
            y="74"
            textAnchor="middle"
            className="fill-neutral-950/80 font-bold"
            style={{ fontSize: '8px', fontFamily: '"JetBrains Mono", monospace' }}
          >
            {variant === 'rock' ? 'HI' : 'MAX'}
          </text>
        </svg>

        {/* Physical analog needle */}
        <div
          className="absolute bottom-[-6px] left-1/2 w-[2.5px] h-[68px] -translate-x-1/2 origin-bottom pointer-events-none"
          style={{
            background: variant === 'rock' && clamped < 30 ? '#b91c1c' : '#0b0c0f',
            transform: `translateX(-50%) rotate(${angleDeg}deg)`,
            transition: 'transform 130ms cubic-bezier(0.22, 1, 0.36, 1)',
            boxShadow: '1px 0 2px rgba(0,0,0,0.45)',
          }}
        />
        {/* Pivot cap */}
        <div className="absolute bottom-[-6px] left-1/2 -translate-x-1/2 w-5 h-5 rounded-full bg-gradient-to-b from-neutral-600 to-neutral-950 border border-black" />
        {/* Subtle curved glass sheen */}
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            background: 'linear-gradient(155deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.03) 40%, transparent 42%)',
          }}
        />
      </div>

      {/* Brass screw strip footer */}
      <div className="mt-1.5 flex items-center justify-between px-0.5">
        <AmpScrew className="w-2 h-2" />
        <span className="font-mono-tabular text-[10px] font-semibold text-amber-300/95">
          {readoutText || `${Math.round(clamped)}%`}
        </span>
        <AmpScrew className="w-2 h-2" />
      </div>
    </div>
  );
};
