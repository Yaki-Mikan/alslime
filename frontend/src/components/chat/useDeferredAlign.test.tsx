import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useDeferredAlign } from './useDeferredAlign';

describe('useDeferredAlign', () => {
    it('表示中ならすぐ位置を合わせる', () => {
        const perform = vi.fn();
        const { result } = renderHook(() => useDeferredAlign<'end' | 'last'>(true, perform));
        result.current('last');
        expect(perform).toHaveBeenCalledWith('last');
    });

    it('隠れている間は保留し、表示されたときに最後の 1 件だけを 1 回行う', () => {
        const perform = vi.fn();
        const { result, rerender } = renderHook(
            ({ active }) => useDeferredAlign<'end' | 'last'>(active, perform),
            { initialProps: { active: false } },
        );
        result.current('end');
        result.current('last');
        expect(perform).not.toHaveBeenCalled();

        rerender({ active: true });
        expect(perform).toHaveBeenCalledTimes(1);
        expect(perform).toHaveBeenCalledWith('last');

        // 一度行ったら、隠して戻しても繰り返さない。
        rerender({ active: false });
        rerender({ active: true });
        expect(perform).toHaveBeenCalledTimes(1);
    });
});
