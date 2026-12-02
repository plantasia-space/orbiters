import { useEffect, useState } from 'react';

/** Re-render when the app language changes (labels are read at render time). */
export function useLanguage(): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    window.addEventListener('languageChanged', bump);
    return () => window.removeEventListener('languageChanged', bump);
  }, []);
}
