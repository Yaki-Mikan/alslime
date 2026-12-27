import type { Message } from '../../hooks/useChat';
import type { ConversationSummary } from '../../api/summary';
import type { ModelProvider } from '../../constants/providers';

const SUMMARY_PROVIDERS: readonly ModelProvider[] = ['claude', 'antigravity', 'openai_compat'];

/** 会話の要約を依頼できる AI か（サーバーの判定と同じ） */
export const supportsSummary = (provider: ModelProvider): boolean => SUMMARY_PROVIDERS.includes(provider);

const isAnswer = (msg: Message) => msg.role === 'agent' && !msg.errorType && msg.content.trim() !== '';

/** 有効な要約と、要約に含めた最後の発言の位置。新しい順に見て、発言が残っている最初の 1 件を使う */
export const findActiveSummary = (
    messages: Message[],
    summaries: ConversationSummary[],
): { summary: ConversationSummary; index: number } | null => {
    for (const summary of [...summaries].reverse()) {
        const index = messages.findIndex(m => !!m.id && m.id === summary.throughMessageId);
        if (index >= 0 && summary.content.trim()) return { summary, index };
    }
    return null;
};

/** 最後に応答が返った 1 往復より前に、まだ要約していない応答があるか（サーバーの範囲の決め方と同じ） */
export const canSummarize = (messages: Message[], summaries: ConversationSummary[]): boolean => {
    let last = messages.length - 1;
    while (last >= 0 && !isAnswer(messages[last])) last--;
    while (last >= 0 && messages[last].role !== 'user') last--;
    const start = (findActiveSummary(messages, summaries)?.index ?? -1) + 1;
    return last > start && messages.slice(start, last).some(isAnswer);
};
