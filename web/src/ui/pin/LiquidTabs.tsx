/*
 * LiquidTabs: adapted for SOLBE Web from Pin UI (https://github.com/shadcn-labs/Pin-UI,
 * commit c924ba43). Copyright Rachit Thakur, MIT License. See public/licenses/pin-ui.txt.
 * Changes: tabs and panel content come from the host, equal-width tabs, no overflow menu or demo rows.
 */
import { AnimatePresence, LayoutGroup, motion, useReducedMotion, type Transition, type Variants } from "motion/react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import "./liquid-tabs.css";

export type LiquidTab<K extends string> = { key: K; label: string; dot?: boolean };
export type LiquidTabsProps<K extends string> = {
  tabs: LiquidTab<K>[];
  active: K;
  onSelect: (key: K) => void;
  corner?: number;
  theme?: "light" | "dark";
  label: string;
  children: ReactNode;
};

const TAB_H = 46;
const blobSpring: Transition = { type: "spring", visualDuration: 0.55, bounce: 0.12 };
const smooth: Transition = { type: "spring", visualDuration: 0.4, bounce: 0 };

/* the panel slides a little the way the tab moved */
const panel: Variants = {
  initial: (dir: number) => ({ opacity: 0, x: dir * 18, filter: "blur(4px)" }),
  animate: { opacity: 1, x: 0, filter: "blur(0px)", transition: { type: "spring", visualDuration: 0.4, bounce: 0 }, transitionEnd: { filter: "none" } },
  exit: (dir: number) => ({ opacity: 0, x: dir * -18, filter: "blur(4px)", transition: { duration: 0.14, ease: [0.4, 0, 0.2, 1] } }),
};

export default function LiquidTabs<K extends string>({ tabs, active, onSelect, corner = 16, theme = "dark", label, children }: LiquidTabsProps<K>) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const gooId = `pltabs-goo-${uid}`;
  const reduced = useReducedMotion();
  const index = Math.max(0, tabs.findIndex((t) => t.key === active));
  const last = useRef(index);
  const [dir, setDir] = useState(1);
  if (last.current !== index) {
    const d = index > last.current ? 1 : -1;
    last.current = index;
    if (d !== dir) setDir(d);
  }

  const rootRef = useRef<HTMLDivElement>(null);
  const refs = useRef<Partial<Record<K, HTMLButtonElement | null>>>({});
  const [blob, setBlob] = useState<{ x: number; w: number } | null>(null);
  const measure = useCallback(() => {
    const r = rootRef.current?.getBoundingClientRect();
    const t = refs.current[active]?.getBoundingClientRect();
    if (r && t) setBlob({ x: t.left - r.left, w: t.width });
  }, [active]);
  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    const ro = new ResizeObserver(measure);
    if (rootRef.current) ro.observe(rootRef.current);
    return () => ro.disconnect();
  }, [measure]);

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = tabs[(index + step + tabs.length) % tabs.length].key;
    onSelect(next);
    refs.current[next]?.focus();
  };

  return (
    <LayoutGroup id={uid}>
      <div ref={rootRef} className="pltabs" data-theme={theme}>
        {/* the goo: blur, then pull the alpha back to a hard edge */}
        <svg aria-hidden="true" className="pltabs__defs">
          <defs>
            <filter id={gooId} x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
              <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="blur" />
              <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -8" />
            </filter>
          </defs>
        </svg>
        <div aria-hidden="true" className="pltabs__strip" style={{ height: TAB_H + corner, borderTopLeftRadius: corner + 4, borderTopRightRadius: corner + 4 }} />
        {/* the goo only has to cover the join, so the tall body below stays unfiltered and cheap */}
        <div aria-hidden="true" className="pltabs__surface">
          <div className="pltabs__gooLayer" style={{ filter: `url(#${gooId})`, height: TAB_H + 60 }}>
            <div className="pltabs__body" style={{ top: TAB_H, borderRadius: corner + 2 }} />
            {blob && (
              <motion.div
                className="pltabs__blob"
                style={{ height: TAB_H + 18, borderRadius: corner + 2 }}
                initial={false}
                animate={{ x: blob.x, width: blob.w }}
                transition={reduced ? { duration: 0 } : blobSpring}
              />
            )}
          </div>
          <div className="pltabs__below" style={{ top: TAB_H + 24 }} />
        </div>

        <div className="pltabs__bar" style={{ height: TAB_H }}>
          <div role="tablist" aria-label={label} className="pltabs__tabs" onKeyDown={onKeyDown}>
            {tabs.map((t) => (
              <button
                key={t.key}
                ref={(el) => {
                  refs.current[t.key] = el;
                }}
                type="button"
                role="tab"
                id={`${uid}-${t.key}`}
                aria-selected={t.key === active}
                aria-controls={`${uid}-panel`}
                tabIndex={t.key === active ? 0 : -1}
                data-active={t.key === active}
                className="pltabs__tab"
                onClick={() => onSelect(t.key)}
              >
                <span className="pltabs__tabLabel">{t.label}</span>
                {t.dot && <i className="pltabs__dot" />}
                {t.key === active && <motion.span layoutId="underline" className="pltabs__underline" transition={reduced ? { duration: 0 } : smooth} />}
              </button>
            ))}
          </div>
        </div>

        <div role="tabpanel" id={`${uid}-panel`} aria-labelledby={`${uid}-${active}`} className="pltabs__panel">
          <AnimatePresence mode="wait" initial={false} custom={dir}>
            <motion.div key={active} custom={dir} variants={reduced ? undefined : panel} initial="initial" animate="animate" exit="exit">
              {children}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </LayoutGroup>
  );
}
