import { useEffect, useState } from 'react';

/** Counts down to a fixed deadline, so leaving checkout and coming back does not restart it. */
export function useCountdown(deadline: number) {
  const remaining = () => Math.max(0, Math.round((deadline - Date.now()) / 1000));
  const [left, setLeft] = useState(remaining);
  useEffect(() => {
    const update = () => setLeft(remaining());
    update();
    const timer = setInterval(update, 500);
    return () => clearInterval(timer);
  }, [deadline]);
  return left;
}
