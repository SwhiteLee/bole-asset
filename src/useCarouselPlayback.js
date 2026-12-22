import { useCallback, useEffect, useRef } from 'react';

const overdueTolerance = 1000;

export default function useCarouselPlayback(section, carousel, enabled, delay) {
  const restartPlayback = useRef(null);

  useEffect(() => {
    const region = section.current;
    if (!enabled || !region) return undefined;

    let timeout;
    let suspended = false;

    function stop() {
      clearTimeout(timeout);
    }

    function canAdvance() {
      return !suspended && !document.hidden && document.hasFocus()
        && !region.matches(':hover') && !region.querySelector(':focus-visible');
    }

    function restart() {
      stop();
      if (!canAdvance()) return;
      const due = Date.now() + delay;
      timeout = setTimeout(() => {
        // After a suspended tab wakes, start a new interval instead of switching immediately.
        if (canAdvance() && Date.now() - due <= overdueTolerance) carousel.current?.next();
        restart();
      }, delay);
    }

    function suspend() {
      suspended = true;
      stop();
    }

    function resume() {
      suspended = false;
      restart();
    }

    const listeners = [
      [region, 'mouseenter', stop], [region, 'mouseleave', restart],
      [region, 'focusin', restart], [region, 'focusout', restart],
      [document, 'visibilitychange', restart], [document, 'freeze', suspend], [document, 'resume', resume],
      [window, 'blur', stop], [window, 'focus', restart],
      [window, 'pagehide', suspend], [window, 'pageshow', resume],
    ];
    for (const [target, event, listener] of listeners) target.addEventListener(event, listener);
    restartPlayback.current = restart;
    restart();

    return () => {
      for (const [target, event, listener] of listeners) target.removeEventListener(event, listener);
      restartPlayback.current = null;
      stop();
    };
  }, [section, carousel, enabled, delay]);

  return useCallback(() => restartPlayback.current?.(), []);
}
