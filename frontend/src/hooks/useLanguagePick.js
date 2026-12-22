import { useState } from 'react';

const KEY = 'p3.language';

const read = () => {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === 'en' || v === 'fr' || v === 'original' ? v : null;
  } catch {
    return null;
  }
};

// The language picked with a LanguageToggle, remembered across pages and
// visits on this device. null until the reader picks one, so the user's
// setting (or the episode's own language) decides.
export function useLanguagePick() {
  const [picked, setPicked] = useState(read);
  const pick = (value) => {
    setPicked(value);
    try {
      window.localStorage.setItem(KEY, value);
    } catch {
      // Private mode: the pick lasts for this page only.
    }
  };
  return [picked, pick];
}
