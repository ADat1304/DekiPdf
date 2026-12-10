import React, { useId } from 'react';

export interface StreakTierInfo {
  id: 0 | 1 | 2 | 3 | 4 | 5;
  name: string;
  rangeLabel: string;
  nextHint: string;
  accent: string;
  bgTint: string;
  borderTint: string;
}

export function getStreakTier(streak: number): StreakTierInfo {
  const days = Math.max(0, Math.floor(streak));
  if (days === 0) {
    return {
      id: 0,
      name: 'Que diêm tắt',
      rangeLabel: '0 ngày',
      nextHint: 'Hoàn thành lộ trình hôm nay để quẹt que diêm đầu tiên',
      accent: '#8c919b',
      bgTint: 'rgba(140, 145, 155, 0.14)',
      borderTint: 'rgba(140, 145, 155, 0.34)',
    };
  }
  if (days <= 2) {
    const left = 3 - days;
    return {
      id: 1,
      name: 'Que diêm cháy',
      rangeLabel: '1–2 ngày',
      nextHint: `Còn ${left} ngày nữa lên Ngọn nến ấm (mốc 3 ngày)`,
      accent: '#f59e0b',
      bgTint: 'rgba(245, 158, 11, 0.14)',
      borderTint: 'rgba(245, 158, 11, 0.38)',
    };
  }
  if (days <= 6) {
    const left = 7 - days;
    return {
      id: 2,
      name: 'Ngọn nến ấm',
      rangeLabel: '3–6 ngày',
      nextHint: `Còn ${left} ngày nữa lên Bó đuốc rực (mốc 7 ngày)`,
      accent: '#f97316',
      bgTint: 'rgba(249, 115, 22, 0.15)',
      borderTint: 'rgba(249, 115, 22, 0.4)',
    };
  }
  if (days <= 13) {
    const left = 14 - days;
    return {
      id: 3,
      name: 'Bó đuốc rực',
      rangeLabel: '7–13 ngày',
      nextHint: `Còn ${left} ngày nữa lên Đống lửa xanh (mốc 14 ngày)`,
      accent: '#ef4444',
      bgTint: 'rgba(239, 68, 68, 0.15)',
      borderTint: 'rgba(239, 68, 68, 0.4)',
    };
  }
  if (days <= 29) {
    const left = 30 - days;
    return {
      id: 4,
      name: 'Đống lửa xanh',
      rangeLabel: '14–29 ngày',
      nextHint: `Còn ${left} ngày nữa lên Đại hỏa đài tím lam (mốc 30 ngày)`,
      accent: '#0ea5e9',
      bgTint: 'rgba(14, 165, 233, 0.16)',
      borderTint: 'rgba(14, 165, 233, 0.42)',
    };
  }
  return {
    id: 5,
    name: 'Đại hỏa đài tím lam',
    rangeLabel: '30+ ngày',
    nextHint: 'Đỉnh cao kỷ luật dài hạn 30+ ngày — ngọn lửa bất diệt!',
    accent: '#a855f7',
    bgTint: 'rgba(168, 85, 247, 0.17)',
    borderTint: 'rgba(168, 85, 247, 0.44)',
  };
}

interface StreakFlameProps {
  streak: number;
  lit: boolean;
  size?: number;
}

export const StreakFlame: React.FC<StreakFlameProps> = ({ streak, lit, size = 44 }) => {
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const tier = getStreakTier(streak);
  const stateClass =
    tier.id === 0 ? 'streak-flame-svg' : lit ? 'streak-flame-svg is-lit' : 'streak-flame-svg is-pending';

  if (tier.id === 0) {
    return (
      <svg className={stateClass} viewBox="0 0 64 64" width={size} height={size} fill="none" aria-hidden="true">
        <path d="M42 15c1.5-2.2 0-4.2 1.8-6.2" stroke="#9ca3af" strokeWidth="1.8" strokeLinecap="round" opacity="0.5" />
        <path d="M46 18c1.2-1.5.2-3 1.4-4.5" stroke="#9ca3af" strokeWidth="1.5" strokeLinecap="round" opacity="0.35" />
        <path d="M18 53L38 25" stroke="#a88b6c" strokeWidth="5.2" strokeLinecap="round" />
        <path d="M18 53L37.5 25.7" stroke="#cbb092" strokeWidth="1.8" strokeLinecap="round" opacity="0.7" />
        <ellipse cx="40.5" cy="21.8" rx="5.2" ry="6.8" transform="rotate(35 40.5 21.8)" fill="#8c584c" />
        <ellipse cx="39.3" cy="20.6" rx="2.1" ry="3.2" transform="rotate(35 39.3 20.6)" fill="#b07567" opacity="0.65" />
      </svg>
    );
  }

  if (tier.id === 1) {
    return (
      <svg className={stateClass} viewBox="0 0 64 64" width={size} height={size} fill="none" aria-hidden="true">
        <defs>
          <radialGradient id={`${rawId}-g1`} cx="50%" cy="42%" r="42%">
            <stop offset="0%" stopColor="#fde047" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${rawId}-f1`} x1="35" y1="8" x2="35" y2="35" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#fef08a" />
            <stop offset="50%" stopColor="#ffc93c" />
            <stop offset="100%" stopColor="#ea580c" />
          </linearGradient>
        </defs>
        <circle cx="35" cy="24" r="19" fill={`url(#${rawId}-g1)`} />
        <path d="M15 55L33 34" stroke="#b08968" strokeWidth="5.2" strokeLinecap="round" />
        <path d="M15.4 54.6L32 35.2" stroke="#ddb892" strokeWidth="1.6" strokeLinecap="round" opacity="0.8" />
        <ellipse cx="34.5" cy="32.2" rx="4.2" ry="5.2" transform="rotate(38 34.5 32.2)" fill="#451a03" />
        <g className="sf-body" style={{ transformOrigin: '35px 33px' }}>
          <path d="M35 9c1.8 5.2 9 10.6 9 16.5 0 4.8-4 8.7-9 8.7s-9-3.9-9-8.7c0-5.9 7.2-11.3 9-16.5Z" fill={`url(#${rawId}-f1)`} />
          <path className="sf-core" style={{ transformOrigin: '35px 28px' }} d="M35 19.5c1.5 2.7 4 5.2 4 8.2 0 2.4-1.8 4.3-4 4.3s-4-1.9-4-4.3c0-3 2.5-5.5 4-8.2Z" fill="#fffbeb" />
        </g>
      </svg>
    );
  }

  if (tier.id === 2) {
    return (
      <svg className={stateClass} viewBox="0 0 64 64" width={size} height={size} fill="none" aria-hidden="true">
        <defs>
          <radialGradient id={`${rawId}-g2`} cx="50%" cy="32%" r="40%">
            <stop offset="0%" stopColor="#fb923c" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#f97316" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${rawId}-w2`} x1="22" y1="34" x2="42" y2="56" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#fef3c7" />
            <stop offset="65%" stopColor="#fde68a" />
            <stop offset="100%" stopColor="#d97706" />
          </linearGradient>
          <linearGradient id={`${rawId}-f2`} x1="32" y1="6" x2="32" y2="32" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#fef08a" />
            <stop offset="48%" stopColor="#fb923c" />
            <stop offset="100%" stopColor="#dc2626" />
          </linearGradient>
        </defs>
        <circle cx="32" cy="21" r="20" fill={`url(#${rawId}-g2)`} />
        <rect x="22" y="33" width="20" height="24" rx="4" fill={`url(#${rawId}-w2)`} />
        <ellipse cx="32" cy="33.5" rx="10" ry="2.8" fill="#fffbeb" />
        <path d="M24 34v8.5c0 1.4 2.2 1.4 2.2 0V36c0-1.2 2.4-1.2 2.4 0v4c0 1.2 2 1.2 2 0v-6" fill="#fffbeb" opacity="0.88" />
        <ellipse cx="32" cy="57.5" rx="13" ry="2.2" fill="rgba(0,0,0,0.22)" />
        <path d="M32 33v-4.5" stroke="#451a03" strokeWidth="2" strokeLinecap="round" />
        <g className="sf-body" style={{ transformOrigin: '32px 30px' }}>
          <path d="M32.5 7c1.6 4.8-1.2 7.5-2.2 9.5-.5-1.4-.3-2.7.2-3.8-3.6 2.6-6.5 6.8-6.5 11.1 0 4.8 3.6 8.4 8 8.4s8-3.6 8-8.4c0-5.4-4-11-7.5-16.8Z" fill={`url(#${rawId}-f2)`} />
          <path className="sf-core" style={{ transformOrigin: '32px 26px' }} d="M32 17.5c1.5 2.9 4 5.2 4 8.4 0 2.5-1.8 4.4-4 4.4s-4-1.9-4-4.4c0-3.2 2.5-5.5 4-8.4Z" fill="#fffbeb" />
        </g>
      </svg>
    );
  }

  if (tier.id === 3) {
    return (
      <svg className={stateClass} viewBox="0 0 64 64" width={size} height={size} fill="none" aria-hidden="true">
        <defs>
          <radialGradient id={`${rawId}-g3`} cx="50%" cy="30%" r="44%">
            <stop offset="0%" stopColor="#f97316" stopOpacity="0.48" />
            <stop offset="100%" stopColor="#ef4444" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${rawId}-w3`} x1="27" y1="35" x2="37" y2="59" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#92400e" />
            <stop offset="100%" stopColor="#451a03" />
          </linearGradient>
          <linearGradient id={`${rawId}-f3`} x1="32" y1="4" x2="32" y2="35" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#fde047" />
            <stop offset="42%" stopColor="#f97316" />
            <stop offset="100%" stopColor="#dc2626" />
          </linearGradient>
        </defs>
        <circle cx="32" cy="21" r="22" fill={`url(#${rawId}-g3)`} />
        <circle className="sf-spark-1" cx="19" cy="12" r="2" fill="#fbbf24" />
        <circle className="sf-spark-2" cx="46" cy="10" r="2.2" fill="#fb923c" />
        <g className="sf-body" style={{ transformOrigin: '32px 34px' }}>
          <path d="M32.8 4.5c2 5.4-2.2 8.7-3.8 11.7-1-2.2-.8-4.6.2-6.5-5.7 3.5-9.8 9.2-9.8 15.6 0 6.2 5.3 10.7 12.6 10.7s12.6-4.5 12.6-10.7c0-4.6-2.2-8.7-5-11.8-.3 2.3-1.4 4-2.9 5 1.3-4.6-.4-10.1-3.9-14Z" fill={`url(#${rawId}-f3)`} />
          <path className="sf-core" style={{ transformOrigin: '32px 27px' }} d="M32 16c2.2 3.8 6.5 6.8 6.5 11.2 0 3.6-2.9 6.3-6.5 6.3s-6.5-2.7-6.5-6.3c0-4.4 4.3-7.4 6.5-11.2Z" fill="#fef08a" />
          <path d="M32 23.2c1.1 2 2.9 3.6 2.9 5.6 0 1.7-1.3 3-2.9 3s-2.9-1.3-2.9-3c0-2 1.8-3.6 2.9-5.6Z" fill="#fffbeb" />
        </g>
        <path d="M27.5 36h9l-2 21.5a2.5 2.5 0 0 1-5 0L27.5 36Z" fill={`url(#${rawId}-w3)`} />
        <path d="M22 30.5h20l-2.6 7.5H24.6L22 30.5Z" fill="#4b5563" stroke="#1f2937" strokeWidth="1.4" strokeLinejoin="round" />
        <rect x="25.5" y="39" width="13" height="3.2" rx="1.5" fill="#78350f" />
        <rect x="26.5" y="44" width="11" height="2.6" rx="1.3" fill="#78350f" />
      </svg>
    );
  }

  if (tier.id === 4) {
    return (
      <svg className={stateClass} viewBox="0 0 64 64" width={size} height={size} fill="none" aria-hidden="true">
        <defs>
          <radialGradient id={`${rawId}-g4`} cx="50%" cy="46%" r="48%">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.5" />
            <stop offset="100%" stopColor="#0284c7" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${rawId}-f4`} x1="32" y1="6" x2="32" y2="48" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#e0f2fe" />
            <stop offset="35%" stopColor="#38bdf8" />
            <stop offset="75%" stopColor="#0284c7" />
            <stop offset="100%" stopColor="#1d4ed8" />
          </linearGradient>
          <linearGradient id={`${rawId}-m4`} x1="32" y1="18" x2="32" y2="46" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#7dd3fc" />
          </linearGradient>
        </defs>
        <circle cx="32" cy="30" r="26" fill={`url(#${rawId}-g4)`} />
        <circle className="sf-spark-1" cx="15" cy="16" r="2" fill="#7dd3fc" />
        <circle className="sf-spark-2" cx="49" cy="13" r="2.2" fill="#38bdf8" />
        <circle className="sf-spark-3" cx="24" cy="9" r="1.6" fill="#bae6fd" />
        <g className="sf-body" style={{ transformOrigin: '32px 46px' }}>
          <path d="M32 6.5c2.6 6.2-1.8 10.6-3.4 13.9-1.3-2.6-1-5.4.2-7.5-7 4.4-12.3 11.4-12.3 19.6 0 8.2 6.7 14.5 15.5 14.5s15.5-6.3 15.5-14.5c0-6.2-2.7-11.6-6.2-15.8-.5 3-2 5.3-3.9 6.6 1.7-6-.6-12.2-5.4-16.8Z" fill={`url(#${rawId}-f4)`} />
          <path className="sf-core" style={{ transformOrigin: '32px 36px' }} d="M32 20c2.7 5.2 8 9 8 15.2 0 5-3.6 8.8-8 8.8s-8-3.8-8-8.8c0-6.2 5.3-10 8-15.2Z" fill={`url(#${rawId}-m4)`} />
          <path d="M32 30c1.4 2.5 3.6 4.7 3.6 7.4 0 2.2-1.6 3.9-3.6 3.9s-3.6-1.7-3.6-3.9c0-2.7 2.2-4.9 3.6-7.4Z" fill="#ffffff" />
        </g>
        <ellipse cx="32" cy="52" rx="18" ry="4" fill="#0284c7" opacity="0.45" />
        <path d="M12 54L52 44" stroke="#5c3a21" strokeWidth="6.5" strokeLinecap="round" />
        <path d="M12 44L52 54" stroke="#7c4d2b" strokeWidth="6.5" strokeLinecap="round" />
        <path d="M14 44.5L50 53.5" stroke="#a66c41" strokeWidth="1.6" strokeLinecap="round" opacity="0.65" />
        <circle cx="52" cy="54" r="2.6" fill="#432818" />
        <circle cx="12" cy="54" r="2.6" fill="#432818" />
      </svg>
    );
  }

  return (
    <svg className={stateClass} viewBox="0 0 64 64" width={size} height={size} fill="none" aria-hidden="true">
      <defs>
        <radialGradient id={`${rawId}-g5`} cx="50%" cy="44%" r="50%">
          <stop offset="0%" stopColor="#e879f9" stopOpacity="0.58" />
          <stop offset="55%" stopColor="#7c3aed" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#4338ca" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${rawId}-f5`} x1="32" y1="3" x2="32" y2="49" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f5d0fe" />
          <stop offset="30%" stopColor="#d946ef" />
          <stop offset="68%" stopColor="#7c3aed" />
          <stop offset="100%" stopColor="#3730a3" />
        </linearGradient>
        <linearGradient id={`${rawId}-m5`} x1="32" y1="13" x2="32" y2="47" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="52%" stopColor="#f0abfc" />
          <stop offset="100%" stopColor="#6366f1" />
        </linearGradient>
      </defs>
      <circle cx="32" cy="29" r="30" fill={`url(#${rawId}-g5)`} />
      <circle className="sf-spark-1" cx="10" cy="16" r="2.2" fill="#f0abfc" />
      <circle className="sf-spark-2" cx="54" cy="14" r="2.4" fill="#c084fc" />
      <circle className="sf-spark-3" cx="20" cy="7" r="1.8" fill="#818cf8" />
      <circle className="sf-spark-1" cx="44" cy="6.5" r="1.7" fill="#f5d0fe" />
      <g className="sf-body" style={{ transformOrigin: '32px 48px' }}>
        <path d="M16 46C9.5 41 9 30 14.5 22c.4 3.4 2 5.6 4 6.6-1-7.2 2.4-14.5 8.2-18.8-1 3.2-.6 6.2.8 8.4 1.6-4.2 3.2-8.2 4.5-14.2 3.8 5.4 5.5 10.6 4.2 15.8 2-1.8 3.6-4.5 4-7.8 5.2 4.6 7.8 11.4 7 18.2 1.8-1.4 3.2-3.4 3.8-6 4 6.5 3.6 16.5-3 21.8-4.2 3.2-10.2 4.2-16 4.2s-11.8-1-16-4.2Z" fill={`url(#${rawId}-f5)`} />
        <path className="sf-core" style={{ transformOrigin: '32px 37px' }} d="M32 14.5c3.4 5.8 11 10.4 11 19 0 7.2-4.8 12.5-11 12.5s-11-5.3-11-12.5c0-8.6 7.6-13.2 11-19Z" fill={`url(#${rawId}-m5)`} />
        <path d="M32 23.5c2 3.8 5 6.8 5 11.2 0 3.4-2.2 6-5 6s-5-2.6-5-6c0-4.4 3-7.4 5-11.2Z" fill="#ffffff" />
        <path d="M32 28.5l2.6 4.8-2.6 4.8-2.6-4.8 2.6-4.8Z" fill="#fae8ff" />
      </g>
      <ellipse cx="32" cy="54.5" rx="24" ry="5" fill="#7c3aed" opacity="0.45" />
      <ellipse cx="32" cy="53.5" rx="16" ry="3.2" fill="#e879f9" opacity="0.55" />
      <path d="M8 55.5L56 46" stroke="#3b2314" strokeWidth="6.8" strokeLinecap="round" />
      <path d="M8 46L56 55.5" stroke="#5c361e" strokeWidth="6.8" strokeLinecap="round" />
      <path d="M16 57.5H48" stroke="#784627" strokeWidth="6" strokeLinecap="round" />
      <path d="M18 57.5H46" stroke="#a66c41" strokeWidth="1.5" strokeLinecap="round" opacity="0.65" />
      <circle cx="56" cy="55.5" r="2.7" fill="#29170d" />
      <circle cx="8" cy="55.5" r="2.7" fill="#29170d" />
    </svg>
  );
};
