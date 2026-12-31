import React from 'react';
import { LogOut } from 'lucide-react';
import type { User } from 'firebase/auth';

export type FretColor = 'green' | 'red' | 'yellow' | 'blue' | 'orange' | 'strum';

const FRET_GRADIENTS: Record<Exclude<FretColor, 'strum'>, string> = {
  green: 'linear-gradient(180deg, #5ef577 0%, #1ea83a 52%, #0e5f1e 100%)',
  red: 'linear-gradient(180deg, #ff6c63 0%, #d4201b 52%, #750b09 100%)',
  yellow: 'linear-gradient(180deg, #fff06e 0%, #e0a800 52%, #855e00 100%)',
  blue: 'linear-gradient(180deg, #6dc8ff 0%, #1676d8 52%, #0b3c75 100%)',
  orange: 'linear-gradient(180deg, #ffb457 0%, #ea6908 52%, #853600 100%)',
};

/**
 * Glossy 3D guitar fret button icon inspired by Guitar Hero 3 console prompts and binder tabs.
 */
export const FretIcon: React.FC<{ color: FretColor; size?: 'sm' | 'md'; className?: string }> = ({
  color,
  size = 'sm',
  className = '',
}) => {
  if (color === 'strum') {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex flex-col items-center justify-center rounded-sm border border-black/85 bg-gradient-to-b from-[#d8dadf] via-[#7c8088] to-[#2e3136] shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_1px_2px_rgba(0,0,0,0.85)] shrink-0 ${
          size === 'md' ? 'w-7 h-5 px-1' : 'w-6 h-4 px-0.5'
        } ${className}`}
      >
        <span className="w-full h-[2px] bg-[#141518] rounded-full shadow-[0_1px_0_rgba(255,255,255,0.3)]" />
        <span className="w-full h-[2px] mt-[2px] bg-[#141518] rounded-full shadow-[0_1px_0_rgba(255,255,255,0.3)]" />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`inline-block rounded-[4px] border border-black/85 shadow-[inset_0_2px_2px_rgba(255,255,255,0.55),inset_0_-2px_2px_rgba(0,0,0,0.45),0_1px_3px_rgba(0,0,0,0.8)] shrink-0 relative ${
        size === 'md' ? 'w-4 h-6' : 'w-3 h-[18px]'
      } ${className}`}
      style={{ background: FRET_GRADIENTS[color] }}
    >
      <span className="absolute inset-x-[2px] top-[2px] h-[35%] rounded-[2px] bg-white/35" />
    </span>
  );
};

/**
 * Compact backstage VIP pass badge replacing the website-style login button in the top-right corner.
 */
export const VipBackstageBadge: React.FC<{
  authReady: boolean;
  user: User | null;
  onSignIn: () => void;
  onSignOut: () => void;
}> = ({ authReady, user, onSignIn, onSignOut }) => {
  return (
    <div className="fixed top-3 right-3 sm:top-4 sm:right-5 z-50 flex flex-col items-end">
      {/* Thin lanyard clip stub */}
      <div aria-hidden="true" className="w-7 h-2 mr-5 bg-gradient-to-b from-[#a88234] to-[#594213] border border-black/80 rounded-t-sm shadow" />
      {authReady && user ? (
        <button
          onClick={onSignOut}
          title="Sair da conta Google"
          className="group flex items-center gap-2.5 pl-3 pr-2.5 py-1.5 bg-[#efe4c6] text-neutral-950 border-2 border-[#1b140d] shadow-[0_8px_20px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.65)] rotate-[1.2deg] hover:rotate-0 transition-transform cursor-pointer"
        >
          <span className="w-1.5 h-6 bg-[#9e221b] shrink-0" aria-hidden="true" />
          <div className="text-left leading-tight">
            <div className="text-[9px] font-bold uppercase tracking-[0.18em] text-[#7c221b]">Passe VIP</div>
            <div className="text-xs font-display font-bold tracking-wide text-neutral-900 max-w-[120px] truncate">
              {user.displayName || 'Guitarrista'}
            </div>
          </div>
          <LogOut className="w-3.5 h-3.5 text-neutral-700 group-hover:text-red-700 ml-0.5 shrink-0" />
        </button>
      ) : (
        <button
          onClick={onSignIn}
          className="flex items-center gap-2.5 px-3 py-1.5 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 border-2 border-[#1b140d] shadow-[0_8px_20px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,250,220,0.7)] rotate-[1.2deg] hover:rotate-0 transition-transform cursor-pointer"
        >
          <span className="w-1.5 h-6 bg-[#1b140d] shrink-0" aria-hidden="true" />
          <div className="text-left leading-tight">
            <div className="text-[9px] font-bold uppercase tracking-[0.18em] text-[#452e07]">Acesso</div>
            <div className="text-xs font-display font-bold uppercase tracking-wider text-neutral-950 whitespace-nowrap">
              Entrar Google
            </div>
          </div>
        </button>
      )}
    </div>
  );
};

/**
 * Compact diegetic corner back button for studio views (zero full-width navbar).
 */
export const ConsoleBackStamp: React.FC<{
  label?: string;
  onBack: () => void;
}> = ({ label = 'Menu Principal', onBack }) => {
  return (
    <button
      onClick={onBack}
      className="fixed top-3 left-3 sm:top-4 sm:left-5 z-50 flex items-center gap-2 px-3 py-1.5 amp-tolex border-2 border-[#a88234]/75 hover:border-amber-300 text-amber-100 shadow-[0_6px_18px_rgba(0,0,0,0.75)] cursor-pointer transition-colors"
    >
      <FretIcon color="red" size="sm" />
      <span className="font-display text-sm font-bold uppercase tracking-wider whitespace-nowrap">
        {label}
      </span>
      <span className="hidden sm:inline font-mono-tabular text-[10px] text-amber-300/80 border-l border-white/15 pl-2">
        ESC
      </span>
    </button>
  );
};

export interface ConsolePromptItem {
  key: string;
  color: FretColor;
  label: string;
  shortcut?: string;
  onClick?: () => void;
}

/**
 * Fixed bottom metallic console control strip inspired by Guitar Hero 3.
 * Renders glossy colored fret button icons synchronized with keyboard navigation.
 */
export const ConsolePromptBar: React.FC<{ items: ConsolePromptItem[] }> = ({ items }) => {
  return (
    <div
      role="toolbar"
      aria-label="Comandos do console"
      className="fixed bottom-2.5 sm:bottom-3.5 left-1/2 -translate-x-1/2 z-50 max-w-[96vw]"
    >
      <div className="gh-console-bar rounded-full border border-[#6e737c]/70 px-3 sm:px-5 py-1.5 flex items-center gap-1.5 sm:gap-3.5 overflow-x-auto">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={item.onClick}
            disabled={!item.onClick}
            className="flex items-center gap-1.5 px-1.5 py-0.5 rounded-full hover:bg-white/10 transition-colors shrink-0 cursor-pointer disabled:cursor-default disabled:hover:bg-transparent"
          >
            <FretIcon color={item.color} size="sm" />
            <span className="font-display text-xs sm:text-[13px] font-bold uppercase tracking-[0.06em] text-neutral-100 whitespace-nowrap drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
              {item.label}
            </span>
            {item.shortcut && (
              <span className="hidden md:inline font-mono-tabular text-[9px] text-amber-200/70">
                [{item.shortcut}]
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
};

/**
 * Crisp metallic paperclip SVG prop overlapping the backstage album card onto the Setlist notebook.
 */
export const PaperclipProp: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 36 86"
    fill="none"
    className={`pointer-events-none select-none drop-shadow-[2px_4px_4px_rgba(0,0,0,0.62)] ${className}`}
  >
    <path
      d="M11 26V66C11 73.732 17.268 80 25 80C31.075 80 34 74.5 34 68V18C34 9.163 26.837 2 18 2C9.163 2 2 9.163 2 18V60C2 64.97 6.03 69 11 69"
      stroke="#1e1e20"
      strokeWidth="6"
      strokeLinecap="round"
    />
    <path
      d="M11 26V66C11 73.732 17.268 80 25 80C31.075 80 34 74.5 34 68V18C34 9.163 26.837 2 18 2C9.163 2 2 9.163 2 18V60C2 64.97 6.03 69 11 69"
      stroke="url(#clipMetal)"
      strokeWidth="3.4"
      strokeLinecap="round"
    />
    <defs>
      <linearGradient id="clipMetal" x1="2" y1="2" x2="34" y2="80" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#f3f4f6" />
        <stop offset="38%" stopColor="#7a7e86" />
        <stop offset="70%" stopColor="#d7dbe0" />
        <stop offset="100%" stopColor="#585b61" />
      </linearGradient>
    </defs>
  </svg>
);
