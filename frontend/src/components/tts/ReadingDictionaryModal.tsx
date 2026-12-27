/**
 * ReadingDictionaryModal.tsx - 読み上げの読み仮名辞書の窓
 *
 * 登録した文字列を、読み上げのときに読み仮名へ置き換えて送るための辞書。
 * どの読み上げに当てるかは1件ごとのチェックで決め、一覧のチェックはその場で保存する。
 * 上で検索し、下の固定欄から追加し、行のゴミ箱・選択した行の一括削除で消す（どちらも確認を挟む）。
 * クイック設定の音声読み上げと、素材づくりの声のタブから開く。
 * 値の正本はサーバーの辞書で、追加・削除の応答（辞書全体）で一覧を置き換える。
 * 一括選択は画面に見えている行だけを対象にし、検索で見えなくなった行の選択は外す
 * （見えていない登録を一括削除で消さないため）。
 */
import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { BookA, Loader2, Plus, Trash2 } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { TextField } from '../ui/TextField';
import { addReadingDictionaryEntry, deleteReadingDictionaryEntries, fetchReadingDictionary, type ReadingDictionaryEntry, type ReadingDictionaryTargets } from '../../api/tts';
import { resolveMessage, type I18NCatalog } from '../../api/i18n';

interface Props {
    open: boolean;
    onClose: () => void;
    backendUrl: string;
    uiCatalog?: I18NCatalog | null;
}

// サーバーが入力不正のときに返す文言キーと、カタログに無いときの日本語。
const INPUT_ERROR_FALLBACK_JA: Record<string, string> = {
    'error.ttsDictionaryKeyRequired': '置き換える文字列を入力してください。',
    'error.ttsDictionaryReadingRequired': '読み仮名を入力してください。',
    'error.ttsDictionaryKeyInvalid': '置き換える文字列に改行やタブは使えません。',
    'error.ttsDictionaryTooLong': '文字数が多すぎます（文字列は100文字、読み仮名は200文字まで）。',
};

const fill = (text: string, values: Record<string, string | number>) =>
    text.replace(/\{\{(\w+)\}\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));

// 言葉をどの読み上げに当てるかのチェックの組（一覧の各行と追加の欄で共用する）。
const TargetChecks: React.FC<{
    value: ReadingDictionaryTargets;
    onToggle: (target: keyof ReadingDictionaryTargets, checked: boolean) => void;
    disabled: boolean;
    // 読み上げソフト向けの名前の頭に付ける語（どの言葉のチェックか）
    name: string;
    className?: string;
}> = ({ value, onToggle, disabled, name, className = '' }) => (
    <span className={`shrink-0 flex text-xs text-fg-muted ${className}`}>
        {([['irodori', 'Irodori-TTS'], ['fish', 'Fish Audio']] as const).map(([target, label]) => (
            <label key={target} className="flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap">
                <input
                    type="checkbox"
                    checked={value[target]}
                    onChange={e => onToggle(target, e.target.checked)}
                    disabled={disabled}
                    aria-label={`${name}: ${label}`}
                    className="accent-accent"
                />
                {label}
            </label>
        ))}
    </span>
);

const matches = (entry: ReadingDictionaryEntry, query: string) =>
    query === '' || entry.key.includes(query) || entry.reading.includes(query);

// 閉じている間は中身を持たない（開くたびに検索・選択・入力欄が空の状態から始まる）。
export const ReadingDictionaryModal: React.FC<Props> = (props) => (props.open ? <ReadingDictionaryModalBody {...props} /> : null);

const ReadingDictionaryModalBody: React.FC<Props> = ({ onClose, backendUrl, uiCatalog = null }) => {
    const t = (key: string, fallback: string) => resolveMessage(uiCatalog, key, fallback);
    const [entries, setEntries] = useState<ReadingDictionaryEntry[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadFailed, setLoadFailed] = useState(false);
    const [query, setQuery] = useState('');
    const [selected, setSelected] = useState<Set<string>>(() => new Set());
    const [newKey, setNewKey] = useState('');
    const [newReading, setNewReading] = useState('');
    // 追加の欄のチェック。null は触っていない（登録済みの言葉なら今の印、新しい言葉なら両方入）
    const [newTargets, setNewTargets] = useState<ReadingDictionaryTargets | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    // 削除の確認に出しているキー（1件ならゴミ箱、複数なら一括削除）。null は確認を出していない
    const [confirmKeys, setConfirmKeys] = useState<string[] | null>(null);
    const keyInputRef = useRef<HTMLInputElement>(null);
    const listEndRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        let cancelled = false;
        fetchReadingDictionary(backendUrl)
            .then(list => {
                if (!cancelled) setEntries(list);
            })
            .catch(err => {
                console.error('[ReadingDictionaryModal] load failed:', err);
                if (!cancelled) setLoadFailed(true);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => { cancelled = true; };
    }, [backendUrl]);

    const trimmedQuery = query.trim();
    const visible = entries.filter(e => matches(e, trimmedQuery));
    const selectedVisibleKeys = visible.filter(e => selected.has(e.key)).map(e => e.key);
    const allChecked = visible.length > 0 && selectedVisibleKeys.length === visible.length;
    const someChecked = selectedVisibleKeys.length > 0 && !allChecked;

    const trimmedKey = newKey.trim();
    const trimmedReading = newReading.trim();
    const canAdd = trimmedKey !== '' && trimmedReading !== '' && !saving;
    const existing = trimmedKey === '' ? undefined : entries.find(e => e.key === trimmedKey);
    const willReplace = existing !== undefined;
    // 印を返さない古い読み上げモジュールでは、チェックを出さない
    const targetsSupported = entries.every(e => e.irodori !== undefined);
    const addTargets = newTargets ?? { irodori: existing?.irodori ?? true, fish: existing?.fish ?? true };

    const saveFailedText = () => t('tts.dictionary.saveFailed', '辞書を保存できませんでした');
    const addErrorText = (err: unknown) => {
        if (axios.isAxiosError(err) && err.response?.status === 400 && typeof err.response.data === 'string') {
            const key = err.response.data.trim();
            if (key in INPUT_ERROR_FALLBACK_JA) return t(key, INPUT_ERROR_FALLBACK_JA[key]);
        }
        return saveFailedText();
    };

    // 検索を変えたら、見えなくなった行の選択を外す。
    const handleQueryChange = (value: string) => {
        setQuery(value);
        const nextQuery = value.trim();
        setSelected(prev => {
            const next = new Set<string>();
            for (const e of entries) {
                if (prev.has(e.key) && matches(e, nextQuery)) next.add(e.key);
            }
            return next;
        });
    };

    const toggleOne = (key: string) => {
        setSelected(prev => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    };

    const toggleAll = () => {
        setSelected(allChecked ? new Set() : new Set(visible.map(e => e.key)));
    };

    const handleAdd = async () => {
        if (!canAdd) return;
        const isNew = !willReplace;
        setSaving(true);
        setError('');
        try {
            const list = await addReadingDictionaryEntry(backendUrl, trimmedKey, trimmedReading, newTargets ?? {});
            setEntries(list);
            setNewKey('');
            setNewReading('');
            setNewTargets(null);
            keyInputRef.current?.focus();
            // 新しい登録は一覧の末尾に入るので、描画後に末尾まで送る。
            if (isNew) requestAnimationFrame(() => listEndRef.current?.scrollIntoView?.({ block: 'nearest' }));
        } catch (err) {
            console.error('[ReadingDictionaryModal] add failed:', err);
            setError(addErrorText(err));
        } finally {
            setSaving(false);
        }
    };

    const handleTargetToggle = async (entry: ReadingDictionaryEntry, target: keyof ReadingDictionaryTargets, checked: boolean) => {
        setSaving(true);
        setError('');
        try {
            setEntries(await addReadingDictionaryEntry(backendUrl, entry.key, entry.reading, { [target]: checked }));
        } catch (err) {
            console.error('[ReadingDictionaryModal] target change failed:', err);
            setError(saveFailedText());
        } finally {
            setSaving(false);
        }
    };

    const handleConfirmDelete = async () => {
        if (!confirmKeys) return;
        const keys = confirmKeys;
        setConfirmKeys(null);
        setSaving(true);
        setError('');
        try {
            const list = await deleteReadingDictionaryEntries(backendUrl, keys);
            setEntries(list);
            setSelected(prev => {
                const next = new Set(prev);
                for (const k of keys) next.delete(k);
                return next;
            });
        } catch (err) {
            console.error('[ReadingDictionaryModal] delete failed:', err);
            setError(saveFailedText());
        } finally {
            setSaving(false);
        }
    };

    const keyLabel = t('tts.dictionary.key', '置き換える文字列');
    const readingLabel = t('tts.dictionary.reading', '読み仮名');
    const closeLabel = t('tts.dictionary.close', '閉じる');
    const countText = trimmedQuery === ''
        ? fill(t('tts.dictionary.count', '{{count}} 件'), { count: entries.length })
        : fill(t('tts.dictionary.countFiltered', '{{shown}} / {{count}} 件'), { shown: visible.length, count: entries.length });

    return (
        <>
            <Modal
                open
                onClose={onClose}
                title={t('tts.dictionary.title', '読み仮名辞書')}
                icon={<BookA size={18} className="text-accent" />}
                size="lg"
                closeOnOverlay={false}
                closeLabel={closeLabel}
                className="h-[min(80vh,720px)]"
                footer={
                    <div className="w-full space-y-1.5">
                        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
                        <div className="flex flex-col sm:flex-row gap-2">
                            <TextField
                                ref={keyInputRef}
                                value={newKey}
                                onChange={e => setNewKey(e.target.value)}
                                placeholder={keyLabel}
                                aria-label={keyLabel}
                                className="sm:flex-1"
                            />
                            <TextField
                                value={newReading}
                                onChange={e => setNewReading(e.target.value)}
                                onKeyDown={e => {
                                    // 変換の確定の Enter では追加しない。
                                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                        e.preventDefault();
                                        void handleAdd();
                                    }
                                }}
                                placeholder={readingLabel}
                                aria-label={readingLabel}
                                className="sm:flex-1"
                            />
                            <Button variant="primary" onClick={() => void handleAdd()} disabled={!canAdd}>
                                {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                                {t('tts.dictionary.add', '追加')}
                            </Button>
                        </div>
                        {targetsSupported && (
                            <TargetChecks
                                value={addTargets}
                                onToggle={(target, checked) => setNewTargets({ ...addTargets, [target]: checked })}
                                disabled={saving}
                                name={t('tts.dictionary.add', '追加')}
                                className="gap-4"
                            />
                        )}
                        {willReplace && (
                            <p className="text-xs text-fg-muted">{t('tts.dictionary.replaceNotice', '登録済みの読み仮名を置き換えます')}</p>
                        )}
                    </div>
                }
            >
                <div className="sticky top-0 z-10 bg-panel-solid border-b border-line px-4 pt-3 pb-2 space-y-2">
                    <div className="flex items-center gap-2">
                        <TextField
                            type="search"
                            value={query}
                            onChange={e => handleQueryChange(e.target.value)}
                            placeholder={t('tts.dictionary.search', '検索（文字列・読み仮名）')}
                            aria-label={t('tts.dictionary.search', '検索（文字列・読み仮名）')}
                            className="flex-1 min-w-0"
                        />
                        <Button
                            variant="danger"
                            onClick={() => setConfirmKeys(selectedVisibleKeys)}
                            disabled={selectedVisibleKeys.length === 0 || saving}
                        >
                            <Trash2 size={14} />
                            {fill(t('tts.dictionary.deleteSelected', '選択した {{count}} 件を削除'), { count: selectedVisibleKeys.length })}
                        </Button>
                    </div>
                    <p className="text-xs text-fg-muted">
                        {t('tts.dictionary.hint', '読み上げのとき、登録した文字列を読み仮名に置き換えて送ります。長い文字列が優先されます。置き換えは、チェックを付けた読み上げにだけ使います。')}
                    </p>
                    <div className="flex items-center gap-3 px-2 text-xs text-fg-muted">
                        <input
                            type="checkbox"
                            ref={el => { if (el) el.indeterminate = someChecked; }}
                            checked={allChecked}
                            onChange={toggleAll}
                            disabled={visible.length === 0}
                            aria-label={t('tts.dictionary.selectAll', 'すべて選択')}
                            className="accent-accent"
                        />
                        <span className="flex-1 min-w-0">{keyLabel}</span>
                        <span className="flex-1 min-w-0">{readingLabel}</span>
                        <span className="w-20 shrink-0 text-right tabular-nums">{countText}</span>
                    </div>
                </div>
                <div className="px-4 py-2">
                    {loading ? (
                        <div className="flex items-center justify-center gap-2 py-6 text-sm text-fg-muted">
                            <Loader2 size={16} className="animate-spin" />
                            {t('tts.dictionary.loading', '読み込み中...')}
                        </div>
                    ) : loadFailed ? (
                        <p className="py-6 text-center text-sm text-danger">{t('tts.dictionary.loadFailed', '辞書を読み込めませんでした')}</p>
                    ) : visible.length === 0 ? (
                        <p className="py-6 text-center text-sm text-fg-muted">
                            {entries.length === 0
                                ? t('tts.dictionary.empty', '登録がありません')
                                : t('tts.dictionary.noMatch', '一致する登録がありません')}
                        </p>
                    ) : (
                        <ul className="divide-y divide-line">
                            {visible.map(entry => (
                                <li key={entry.key} className="flex items-center gap-3 px-2 py-1.5">
                                    <input
                                        type="checkbox"
                                        checked={selected.has(entry.key)}
                                        onChange={() => toggleOne(entry.key)}
                                        aria-label={entry.key}
                                        className="accent-accent"
                                    />
                                    <span className="flex-1 min-w-0 text-sm text-fg break-all">{entry.key}</span>
                                    <span className="flex-1 min-w-0 text-sm text-fg-muted break-all">{entry.reading}</span>
                                    {entry.irodori !== undefined && (
                                        <TargetChecks
                                            value={{ irodori: entry.irodori, fish: entry.fish ?? false }}
                                            onToggle={(target, checked) => void handleTargetToggle(entry, target, checked)}
                                            disabled={saving}
                                            name={entry.key}
                                            className="flex-col gap-0.5"
                                        />
                                    )}
                                    <span className="w-20 shrink-0 flex justify-end">
                                        <IconButton
                                            size="sm"
                                            label={t('tts.dictionary.delete', '削除')}
                                            onClick={() => setConfirmKeys([entry.key])}
                                            disabled={saving}
                                            className="hover:text-danger"
                                        >
                                            <Trash2 size={14} />
                                        </IconButton>
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                    <div ref={listEndRef} />
                </div>
            </Modal>
            {/* 削除の確認。辞書の窓の上に重ねて開く（Esc では確認だけが閉じる） */}
            <Modal
                open={confirmKeys !== null}
                onClose={() => setConfirmKeys(null)}
                title={t('tts.dictionary.confirmTitle', '削除の確認')}
                size="sm"
                closeLabel={closeLabel}
                footer={
                    <>
                        <Button variant="ghost" onClick={() => setConfirmKeys(null)}>
                            {t('tts.dictionary.cancel', 'キャンセル')}
                        </Button>
                        <Button variant="dangerSolid" onClick={() => void handleConfirmDelete()}>
                            {t('tts.dictionary.confirmDelete', '削除する')}
                        </Button>
                    </>
                }
            >
                <p className="px-5 py-4 text-sm text-fg-muted whitespace-pre-line break-all">
                    {confirmKeys !== null && confirmKeys.length === 1
                        ? fill(t('tts.dictionary.confirmOne', '『{{key}}』を辞書から削除します。'), { key: confirmKeys[0] })
                        : fill(t('tts.dictionary.confirmMany', '選択した {{count}} 件を辞書から削除します。'), { count: confirmKeys?.length ?? 0 })}
                </p>
            </Modal>
        </>
    );
};
