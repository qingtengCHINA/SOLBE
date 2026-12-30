/** Two-language strings live next to the component that shows them, as [中文, English] pairs. */
import { create } from 'zustand';

export type L = readonly [zh: string, en: string];
export type Lang = 'zh' | 'en';
const stored = (() => { try { return localStorage.getItem('solbe.lang') as Lang | null; } catch { return null; } })();
export const useLang = create<{ lang: Lang; set: (l: Lang) => void }>((set) => ({
  lang: stored === 'en' || stored === 'zh' ? stored : navigator.language.toLowerCase().startsWith('en') ? 'en' : 'zh',
  set: (lang) => { try { localStorage.setItem('solbe.lang', lang); } catch { /* private mode */ } set({ lang }); },
}));
export const pick = (l: L, lang: Lang = useLang.getState().lang) => l[lang === 'zh' ? 0 : 1];
export const useT = () => { const lang = useLang((s) => s.lang); return (l: L) => pick(l, lang); };
