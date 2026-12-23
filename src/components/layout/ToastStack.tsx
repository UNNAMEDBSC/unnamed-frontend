import React from 'react';
import { useAppStore } from '@/store/AppContext';

export const ToastStack: React.FC = () => {
  const { toasts, dismissToast } = useAppStore();

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-[calc(var(--mobile-nav-h)+env(safe-area-inset-bottom,0px)+0.75rem)] xl:bottom-5 right-3 sm:right-4 z-[90] flex flex-col gap-2 w-[320px] max-w-[calc(100vw-1.5rem)]">
      {toasts.map((item) => (
        <div
          key={item.id}
          className="border border-line bg-surface p-3 font-mono text-xs flex items-start justify-between gap-3"
          style={{
            borderLeftWidth: '3px',
            borderLeftColor:
              item.kind === 'error' || item.kind === 'warning'
                ? 'var(--danger)'
                : 'var(--accent)',
          }}
        >
          <div className="min-w-0">
            <div className="font-semibold tracking-wide text-ink">{item.title}</div>
            {item.detail && (
              <div className="text-[12px] text-muted mt-1 break-all">{item.detail}</div>
            )}
          </div>
          <button
            type="button"
            onClick={() => dismissToast(item.id)}
            className="text-[12px] text-muted hover:text-ink shrink-0 px-2 py-2 -my-1 min-h-[36px]"
          >
            [X]
          </button>
        </div>
      ))}
    </div>
  );
};
