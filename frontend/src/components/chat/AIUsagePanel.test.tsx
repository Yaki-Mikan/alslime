import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { AIUsageResult } from '../../api/system';
import { AIUsagePanel } from './AIUsagePanel';
import { formatResetTime } from './aiUsageGroups';

const usage: AIUsageResult = {
    providers: [
        {
            provider: 'antigravity',
            groups: [
                { kind: 'gemini', label: 'Gemini Models', windows: [
                    { window: '5h', remaining: 1, resetsAt: '2026-10-17T01:39:33Z' },
                    { window: 'weekly', remaining: 0.994, resetsAt: '2026-10-23T01:40:03Z' },
                ] },
                { kind: 'argon', label: 'Gemini 4 Argon', windows: [{ window: 'weekly', remaining: 0.947 }] },
            ],
        },
        {
            provider: 'claude',
            groups: [
                { kind: 'all', label: '', windows: [{ window: '5h', remaining: 0.98 }] },
                { kind: 'model', label: 'Fable', windows: [{ window: 'weekly', remaining: 1 }] },
            ],
        },
    ],
};

it('Antigravity、Claude の順に、組ごとの制限と残りと回復する日時を並べる', () => {
    render(<AIUsagePanel usage={usage} uiCatalog={null} />);

    expect(screen.getByRole('button', { name: 'AI利用状況' })).toBeInTheDocument();
    const antigravity = screen.getByText('Antigravity');
    const claude = screen.getByText('Claude');
    expect(antigravity.compareDocumentPosition(claude) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const antigravitySection = antigravity.closest('section')!;
    expect(within(antigravitySection).getByText('Gemini Models')).toBeInTheDocument();
    expect(within(antigravitySection).getByText('Gemini 4 Argon')).toBeInTheDocument();
    expect(within(antigravitySection).getByText('残り99%')).toBeInTheDocument();
    expect(within(antigravitySection).getByText('残り95%')).toBeInTheDocument();
    expect(within(antigravitySection).getByText(`${formatResetTime('2026-10-23T01:40:03Z')}に回復`)).toBeInTheDocument();

    const claudeSection = claude.closest('section')!;
    expect(within(claudeSection).getByText('全モデル')).toBeInTheDocument();
    expect(within(claudeSection).getByText('Fable')).toBeInTheDocument();
    expect(within(claudeSection).getByText('5時間')).toBeInTheDocument();
    expect(within(claudeSection).getByText('1週間')).toBeInTheDocument();
});

it('取れなかった CLI の分は出さない', () => {
    render(<AIUsagePanel usage={{ providers: [usage.providers[1]] }} uiCatalog={null} />);
    expect(screen.queryByText('Antigravity')).toBeNull();
    expect(screen.getByText('Claude')).toBeInTheDocument();
});

it('どちらも取れていないときは欄を出さない', () => {
    const { container: empty } = render(<AIUsagePanel usage={{ providers: [] }} uiCatalog={null} />);
    expect(empty).toBeEmptyDOMElement();
    const { container: none } = render(<AIUsagePanel usage={null} uiCatalog={null} />);
    expect(none).toBeEmptyDOMElement();
});
