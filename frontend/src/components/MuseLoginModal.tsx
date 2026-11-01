/**
 * MuseLoginModal.tsx - Muse Code のサインインの小窓
 *
 * サーバーが AlSlime 専用フォルダーを指して Muse Code を login で起動し、要求 ID と開くページ・
 * 確認コードを返す。この小窓はそれを表示し、承認が終わるまで進み具合を取り直す。承認が終わったら
 * 親へ知らせて自分を閉じる（親は CLI 状態を読み直す）。
 *
 * 開いている間だけ置く部品。親は `{open && <MuseLoginModal />}` の形で表示のたびに作り直す。
 *
 * サーバーの進行は 1 件だけで、開始のたびに要求 ID が変わる（進行中のものは止めて始め直す）。
 * この小窓は自分が受け取った要求 ID だけを自分のものとして扱い、
 *   - 違う ID の状態は表示に使わない
 *   - 取り消すときは自分の ID を添える（古い表示から遅れて届いた取り消しが新しい進行を止めない）
 * とする。effect の寿命（StrictMode の仮の片付けを含む）と、利用者が閉じた操作は別に扱う。
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Loader2, X } from 'lucide-react';
import { cancelMuseLogin, fetchMuseLoginStatus, startMuseLogin, type MuseLoginState } from '../api/system';
import { SYSTEM_DIAGNOSTICS_I18N_KEYS, SYSTEM_DIAGNOSTICS_TEXT_FALLBACK_JA } from '../constants/i18n';
import { resolveMessage, type I18NCatalog } from '../api/i18n';

interface Props {
    onClose: () => void;
    backendUrl: string;
    uiCatalog: I18NCatalog | null;
    /** サインインが終わったとき（親が CLI 状態を読み直す）。小窓は自分で閉じる */
    onDone?: () => void;
}

const POLL_INTERVAL_MS = 2000;

export const MuseLoginModal: React.FC<Props> = ({ onClose, backendUrl, uiCatalog, onDone }) => {
    const [state, setState] = useState<MuseLoginState | null>(null);
    // 開始の要求が失敗したときの印（文言は描画時に辞書から引く）
    const [startFailed, setStartFailed] = useState(false);
    // 利用者が閉じる操作をした、または承認が終わって閉じた（二重に閉じない）
    const closedRef = useRef(false);
    const onDoneRef = useRef(onDone);
    const onCloseRef = useRef(onClose);
    useEffect(() => { onDoneRef.current = onDone; onCloseRef.current = onClose; });

    const t = useCallback((key: string) => resolveMessage(uiCatalog, key, SYSTEM_DIAGNOSTICS_TEXT_FALLBACK_JA[key] || key), [uiCatalog]);

    // 置かれたら始める。この effect の 1 回分が 1 つの要求を所有する。
    // 片付け（外されたとき・StrictMode の仮の片付け）で無効にし、以後に届く応答は表示に使わず、
    // 自分の要求が承認待ちなら自分の ID で取り消す。閉じた印（closedRef）は触らない。
    useEffect(() => {
        let active = true;
        let ownedID = '';
        startMuseLogin(backendUrl)
            .then(next => {
                if (!active) {
                    // 応答を待っている間に外された。自分の要求が承認待ちなら取り消す。
                    if (next.status === 'waiting' && next.id) void cancelMuseLogin(backendUrl, next.id).catch(() => {});
                    return;
                }
                ownedID = next.id ?? '';
                setState(next);
            })
            .catch(() => { if (active) setStartFailed(true); });
        return () => {
            active = false;
            // 外されたときに承認待ちなら、自分の要求だけを取り消す。
            if (ownedID) void cancelMuseLogin(backendUrl, ownedID).catch(() => {});
        };
    }, [backendUrl]);

    // 承認待ちの間は進み具合を取り直す。自分の要求 ID と違う状態は表示に使わない。
    useEffect(() => {
        if (!state || state.status !== 'waiting') return;
        const ownedID = state.id;
        let active = true;
        const timer = window.setInterval(() => {
            fetchMuseLoginStatus(backendUrl)
                .then(next => { if (active && next.id === ownedID) setState(next); })
                .catch(() => {});
        }, POLL_INTERVAL_MS);
        return () => { active = false; window.clearInterval(timer); };
    }, [state, backendUrl]);

    // 承認が終わったら親へ知らせて閉じる。
    useEffect(() => {
        if (state?.status !== 'done' || closedRef.current) return;
        closedRef.current = true;
        onDoneRef.current?.();
        onCloseRef.current();
    }, [state]);

    // 閉じる操作はすべてここを通る。取り消しは、外されたときの片付け（上の effect）が自分の ID で行う。
    const requestClose = useCallback(() => {
        if (closedRef.current) return;
        closedRef.current = true;
        onCloseRef.current();
    }, []);

    return (
        <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
            onClick={(e) => { if (e.target === e.currentTarget) requestClose(); }}
        >
            <div className="bg-surface-solid rounded-xl shadow-2xl w-full max-w-md border border-line-strong overflow-hidden">
                <div className="flex items-center justify-between px-5 py-4 border-b border-line-strong bg-surface">
                    <h3 className="font-semibold text-fg text-base">{t(SYSTEM_DIAGNOSTICS_I18N_KEYS.museLoginTitle)}</h3>
                    <button onClick={requestClose} aria-label={t(SYSTEM_DIAGNOSTICS_I18N_KEYS.museLoginCancel)} className="p-1.5 hover:bg-surface-2 rounded text-fg-muted hover:text-fg transition-colors">
                        <X size={18} />
                    </button>
                </div>
                <div className="p-5 space-y-4 text-sm text-fg">
                    {startFailed && <p className="text-danger">{t(SYSTEM_DIAGNOSTICS_I18N_KEYS.museLoginFailed)}</p>}
                    {!state && !startFailed && (
                        <p className="flex items-center gap-2 text-fg-muted"><Loader2 size={14} className="animate-spin" />{t(SYSTEM_DIAGNOSTICS_I18N_KEYS.museLoginWaiting)}</p>
                    )}
                    {state?.status === 'waiting' && (
                        <>
                            <p>{t(SYSTEM_DIAGNOSTICS_I18N_KEYS.museLoginOpenPage)}</p>
                            {state.url ? (
                                <a
                                    href={state.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 text-accent underline break-all"
                                >
                                    {state.url}
                                    <ExternalLink size={14} className="shrink-0" />
                                </a>
                            ) : (
                                <p className="flex items-center gap-2 text-fg-muted"><Loader2 size={14} className="animate-spin" />{t(SYSTEM_DIAGNOSTICS_I18N_KEYS.museLoginWaiting)}</p>
                            )}
                            {state.code && (
                                <p data-testid="muse-login-code" className="font-mono text-2xl tracking-widest text-center py-2 rounded border border-line-strong bg-surface select-all">{state.code}</p>
                            )}
                            <p className="flex items-center gap-2 text-xs text-fg-muted"><Loader2 size={12} className="animate-spin" />{t(SYSTEM_DIAGNOSTICS_I18N_KEYS.museLoginWaiting)}</p>
                        </>
                    )}
                    {state?.status === 'failed' && (
                        <>
                            <p data-testid="muse-login-failed" className="text-danger">{t(SYSTEM_DIAGNOSTICS_I18N_KEYS.museLoginFailed)}</p>
                            {/* 文言キーなら表示言語の文に直し、本体の標準エラーの行はそのまま出す */}
                            {state.message && <p className="text-xs text-fg-muted break-all">{t(state.message)}</p>}
                        </>
                    )}
                </div>
                <div className="flex justify-end gap-2 px-5 py-3 border-t border-line-strong bg-surface">
                    {state?.status === 'failed' || startFailed ? (
                        <button onClick={requestClose} className="px-3 py-1.5 text-xs rounded bg-accent text-on-accent hover:brightness-110 transition-colors">
                            OK
                        </button>
                    ) : (
                        <button onClick={requestClose} className="px-3 py-1.5 text-xs rounded border border-line-strong text-fg hover:bg-surface-2 transition-colors">
                            {t(SYSTEM_DIAGNOSTICS_I18N_KEYS.museLoginCancel)}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};
