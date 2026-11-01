import { useCallback, useEffect, useRef } from 'react';

/**
 * 隠れている間（ほかの画面を開いている間）はスクロールが効かないため、位置合わせを保留し、
 * 表示されたときに 1 回だけ行う。
 *
 * 返す関数は、表示中ならすぐ perform を呼び、隠れていれば最後の 1 件だけを保留する。
 */
export const useDeferredAlign = <T,>(active: boolean, perform: (target: T) => void): ((target: T) => void) => {
    const pendingRef = useRef<{ target: T } | null>(null);
    const performRef = useRef(perform);
    useEffect(() => {
        performRef.current = perform;
    });
    useEffect(() => {
        if (!active || !pendingRef.current) return;
        const { target } = pendingRef.current;
        pendingRef.current = null;
        performRef.current(target);
    }, [active]);
    return useCallback((target: T) => {
        if (!active) {
            pendingRef.current = { target };
            return;
        }
        pendingRef.current = null;
        performRef.current(target);
    }, [active]);
};
