import { useEffect, useRef } from 'react';

/** For what covers everything around it: Tab may not wander off into what cannot be seen. */
export default function useAlone() {
  const ref = useRef(null);
  useEffect(() => {
    const covered = [];
    const before = document.activeElement;
    for (let one = ref.current; one?.parentElement && one !== document.body; one = one.parentElement) {
      covered.push(...[...one.parentElement.children].filter((other) => other !== one && !other.inert && other.querySelector('a, button, input')));
    }
    covered.forEach((other) => { other.inert = true; });
    return () => {
      covered.forEach((other) => { other.inert = false; });
      if (document.activeElement === document.body) before?.focus?.({ preventScroll: true });
    };
  }, []);
  return ref;
}
