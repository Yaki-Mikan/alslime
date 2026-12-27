import { describe, expect, it } from 'vitest';
import type { Message } from '../../hooks/useChat';
import { canSummarize, findActiveSummary } from './conversationSummary';

const message = (id: string, extra: Partial<Message> = {}): Message => ({
    id, role: id.startsWith('user') ? 'user' : 'agent', content: id, ...extra,
});
const summary = (id: string, throughMessageId: string) => ({ id, throughMessageId, content: '要約', createdAt: '' });
const messages = ['user-1', 'agent-2', 'user-3', 'agent-4', 'user-5', 'agent-6'].map(id => message(id));

describe('会話の要約', () => {
    it('最新の1往復しか無い会話は要約できない', () => {
        expect(canSummarize([], [])).toBe(false);
        expect(canSummarize(messages.slice(0, 2), [])).toBe(false);
        expect(canSummarize(messages.slice(0, 4), [])).toBe(true);
    });

    it('目印より後に2往復以上あれば要約し直せる', () => {
        expect(canSummarize(messages, [summary('a', 'agent-2')])).toBe(true);
        expect(canSummarize(messages, [summary('a', 'agent-4')])).toBe(false);
    });

    it('エラーの往復は数えない', () => {
        const failed = [...messages.slice(0, 2), message('user-3'), message('agent-4', { errorType: 'e' })];
        expect(canSummarize(failed, [])).toBe(false);
    });

    it('発言が残っている一番新しい要約を使う', () => {
        const list = [summary('old', 'agent-2'), summary('lost', 'agent-99')];
        expect(findActiveSummary(messages, list)).toMatchObject({ index: 1, summary: { id: 'old' } });
        expect(findActiveSummary(messages, [])).toBeNull();
    });
});
