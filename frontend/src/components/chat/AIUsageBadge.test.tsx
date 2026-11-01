import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { AIUsageResult } from '../../api/system';
import { AIUsageBadge } from './AIUsageBadge';
import { formatResetTime } from './aiUsageGroups';

const resetsAt = '2026-10-17T01:20:00Z';
const usage: AIUsageResult = {
    providers: [{
        provider: 'claude',
        groups: [
            { kind: 'all', label: '', windows: [{ window: '5h', remaining: 0.98, resetsAt }] },
            { kind: 'model', label: 'Fable', windows: [{ window: 'weekly', remaining: 0.5 }] },
        ],
    }],
};

it('選んでいる AI の 5 時間制限の残りを出し、マウスを乗せると回復する日時が出る', () => {
    render(<AIUsageBadge usage={usage} provider="claude" modelId="claude-fable-5-1" uiCatalog={null} />);
    const badge = screen.getByText('5h 残り98%');
    expect(badge).toHaveAttribute('title', `${formatResetTime(resetsAt)}に回復`);
    // Fable 専用の週制限はチャット横には並べない
    expect(screen.queryByText(/50%/)).toBeNull();
});

it('見る制限が無いときは何も出さない', () => {
    const { container } = render(<AIUsageBadge usage={usage} provider="antigravity" modelId="antigravity" uiCatalog={null} />);
    expect(container).toBeEmptyDOMElement();
});

it('取れていないときは何も出さない', () => {
    const { container } = render(<AIUsageBadge usage={null} provider="claude" modelId="claude-opus-5-5" uiCatalog={null} />);
    expect(container).toBeEmptyDOMElement();
});
