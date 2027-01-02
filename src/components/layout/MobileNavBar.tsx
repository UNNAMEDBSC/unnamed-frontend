import React from 'react';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import type { RouteView } from '@/types/protocol';
import { TG_OFFICIAL50_URL } from '@/adapters/config';

// Mobile bottom bar: only the 5 most-used cells + More. TG bot private
// buying (official50, first 100 half fee) is the promoted path and
// links straight out; website trading is second. Advanced routes
// (launch / quantum / tg guide / burn / compare) live in the More
// sheet — every route is retained.
const PRIMARY: { id: Exclude<RouteView, 'notfound'>; num: string }[] = [
  { id: 'product', num: '01' },
  { id: 'trade', num: '03' },
  { id: 'deposit', num: '04' },
  { id: 'docs', num: '05' },
];
const MORE_ITEMS: { id: Exclude<RouteView, 'notfound'> }[] = [
  { id: 'launch' },
  { id: 'quantum' },
  { id: 'tg' },
  { id: 'burn' },
  { id: 'compare' },
];

export const MobileNavBar: React.FC = () => {
  const { route, navigate } = useAppStore();
  const { t } = useI18n();
  const [moreOpen, setMoreOpen] = React.useState(false);
  const moreActive = MORE_ITEMS.some((i) => i.id === route);

  const cell = (
    key: string,
    num: string,
    label: string,
    active: boolean,
    onClick: () => void,
  ) => (
    <button
      key={key}
      type="button"
      onClick={onClick}
      className="py-1.5 px-0.5 min-h-[44px] border-r border-line/40 flex flex-col items-center justify-center font-mono transition-colors relative"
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
      <span className="text-[12px] tracking-widest opacity-70">{num}</span>
      <span className="text-[12px] font-semibold tracking-[-0.04em] mt-0.5 leading-tight text-center whitespace-nowrap">
        {label}
      </span>
    </button>
  );

  return (
    <>
      {moreOpen && (
        <div className="xl:hidden fixed inset-0 z-40" role="dialog" aria-modal="true">
          <button
            type="button"
            aria-label={t.nav.more}
            className="absolute inset-0 w-full h-full"
            style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}
            onClick={() => setMoreOpen(false)}
          />
          <div className="absolute left-0 right-0 bottom-[calc(var(--mobile-nav-h)+env(safe-area-inset-bottom,0px))] border-t border-line bg-bg">
            <div className="px-4 pt-3 pb-1 text-[12px] font-mono font-semibold tracking-[0.080em] uppercase text-muted">
              {t.promo.moreTitle}
            </div>
            {MORE_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  navigate(item.id);
                }}
                className="block w-full px-4 py-3.5 min-h-[48px] text-left text-base font-semibold border-b last:border-b-0 border-line/40"
                style={{ color: route === item.id ? 'var(--accent)' : 'var(--text-primary)' }}
              >
                {t.nav[item.id]} →
              </button>
            ))}
          </div>
        </div>
      )}
      <nav className="xl:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-line bg-bg safe-bottom h-[calc(var(--mobile-nav-h)+env(safe-area-inset-bottom,0px))]">
        <div className="grid grid-cols-6 h-full">
          {cell('product', '01', t.nav.productShort, route === 'product', () => navigate('product'))}
          <a
            href={TG_OFFICIAL50_URL}
            target="_blank"
            rel="noopener noreferrer"
            title={t.promo.title}
            className="py-1.5 px-0.5 min-h-[44px] border-r border-line/40 flex flex-col items-center justify-center font-mono relative"
            style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
          >
            <span className="text-[12px] tracking-widest opacity-75">02</span>
            <span className="text-[12px] font-bold tracking-[-0.04em] mt-0.5 leading-tight text-center whitespace-nowrap">
              {t.nav.tgHalfShort}
            </span>
          </a>
          {PRIMARY.slice(1).map((item) =>
            cell(item.id, item.num, t.nav[`${item.id}Short` as keyof typeof t.nav], route === item.id, () =>
              navigate(item.id),
            ),
          )}
          {cell('more', '++', t.nav.moreShort, moreActive || moreOpen, () =>
            setMoreOpen((v) => !v),
          )}
        </div>
      </nav>
    </>
  );
};
