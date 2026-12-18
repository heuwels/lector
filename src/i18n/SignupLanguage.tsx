'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { adoptSignupLanguage, applyPendingMeaningLanguage } from './signup-language';

/**
 * Applies the `lang` parameter of a link into the app. The interface language
 * changes on the first page. The default meaning language needs an account, so
 * each change of page tries again until the API accepts it.
 */
export default function SignupLanguage() {
  const pathname = usePathname();

  useEffect(() => {
    adoptSignupLanguage();
    void applyPendingMeaningLanguage();
  }, [pathname]);

  return null;
}
