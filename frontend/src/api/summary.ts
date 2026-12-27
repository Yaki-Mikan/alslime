/**
 * summary.ts - 会話の要約 API クライアント
 */

import axios from '../lib/axios';

/** 会話の要約 1 件（正本はサーバーの会話データ） */
export interface ConversationSummary {
    id: string;
    /** 要約に含めた最後の発言。この直後に目印を出す */
    throughMessageId: string;
    content: string;
    model?: string;
    createdAt: string;
}

const summaryUrl = (backendUrl: string, sessionId: string, summaryId: string) =>
    `${backendUrl}/api/session/${encodeURIComponent(sessionId)}/summary/${encodeURIComponent(summaryId)}`;

/** 要約文を書き直し、変更後の一覧を返す */
export const updateSummary = async (backendUrl: string, sessionId: string, summaryId: string, content: string): Promise<ConversationSummary[]> => {
    const res = await axios.post(summaryUrl(backendUrl, sessionId, summaryId), { content });
    return res.data.summaries ?? [];
};

/** 要約を取り消し、変更後の一覧を返す */
export const deleteSummary = async (backendUrl: string, sessionId: string, summaryId: string): Promise<ConversationSummary[]> => {
    const res = await axios.delete(summaryUrl(backendUrl, sessionId, summaryId));
    return res.data.summaries ?? [];
};
