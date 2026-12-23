import React from 'react';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import type { RouteView } from '@/types/protocol';

const ITEMS: { id: RouteView; num: string }[] = [
  { id: 'product', num: '01' },
  { id: 'trade', num: '02' },
  { id: 'launch', num: '03' },
  { id: 'quantum', num: '04' },
  { id: 'deposit', num: '05' },
  { id: 'tg', num: '06' },
  { id: 'docs', num: '07' },
];

export const MobileNavBar: React.FC = () => {
  const { route, navigate } = useAppStore();
  const { t } = useI18n();

  return (
    <nav className="xl:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-line bg-bg safe-bottom h-[calc(var(--mobile-nav-h)+env(safe-area-inset-bottom,0px))]">
      <div className="grid grid-cols-7 h-full">
        {ITEMS.map((item) => {
          const active = route === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.id)}
              className="py-1.5 px-0.5 min-h-[44px] border-r last:border-r-0 border-line/40 flex flex-col items-center justify-center font-mono transition-colors relative"
              style={{
                backgroundColor: active ? 'var(--bg-inverse)' : 'transparent',
                color: active ? 'var(--text-inverse)' : 'var(--text-muted)',
              }}
            >
              {active && (
                <span
                  className="absolute top-0 left-0 right-0 h-[2px]"
                  style={{ backgroundColor: 'var(--accent)' }}
                />
              )}
              <span className="text-[12px] tracking-widest opacity-70">{item.num}</span>
              <span className="text-[12px] font-semibold tracking-wide mt-0.5 leading-tight text-center whitespace-nowrap">
                {t.nav[`${item.id}Short` as keyof typeof t.nav]}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
