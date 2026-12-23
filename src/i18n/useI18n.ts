import { DICTIONARY } from './dictionary';
import { useAppStore } from '@/store/AppContext';

export function useI18n() {
  const { locale, setLocale, toggleLocale } = useAppStore();
  return {
    locale,
    setLocale,
    toggleLocale,
    t: DICTIONARY[locale],
  };
}
