/**
 * TTSSettingsPanel.tsx - 設定画面「画像生成・読み上げ」の読み上げ
 *
 * 読み上げの種類（Irodori-TTS・Fish Audio）の選択、接続（接続先・API キー・待ち時間）、エンジンの管理、声の登録（一覧・試聴・削除・参照音声からの登録）、
 * 読み上げ方（範囲・ナレーター・間）、絵文字による感情表現。
 * 接続の項目は下書きを持ち、設定画面の保存の帯から保存する。ほかの項目はその場で保存する。
 * part='voices' のときは声の登録と読み上げテストだけを出す（素材づくりの声のタブ）。設定画面では出さない。
 * キャラごとの声の紐づけは、素材づくりのキャラのタブにある。
 */
import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { subscribeConfigFilesChanged } from '../../../../lib/configFilesChanged';
import { BookA, ChevronDown, ChevronRight, Cpu, Download, Loader2, Mic, Play, Plug, Smile, Square, Trash2, Upload, Wand2 } from 'lucide-react';
import { useIsWideScreen } from '../../../../hooks/useIsWideScreen';
import { deleteTTSModel, deleteTTSVoice, encodeTTSLatent, fetchIrodoriServerStatus, fetchTTSHealth, fetchTTSModelDownloadStatus, fetchTTSRuntimeModels, fetchTTSRuntimeProfiles, fetchTTSVoices, getTTSCharacterConfig, getTTSConfig, getTTSServerCapabilities, previewTTS, restartTTSRuntime, saveTTSConfig, setIrodoriServerDir, setTTSProvider, setTTSRuntimeModel, setTTSRuntimeProfile, startIrodoriServer, startIrodoriServerDownload, startTTSModelDownload, stopIrodoriServer, testTTSConnection, unloadTTSRuntimeModel, uploadTTSVoice } from '../../../../api/tts';
import { useTTSModelInfo } from '../../../tts/useTTSModelInfo';
import { characterVoiceIdOf, narratorVoiceIdOf, narratorVoicePatch, notifyTTSProviderChanged, requestProviderOf, subscribeTTSProviderChanged, TTS_PROVIDER_LABELS, ttsProviderOf, voiceLabel } from '../../../tts/ttsProvider';
import type { TTSConfig, TTSConnectionTestResult, TTSIrodoriServerStatus, TTSModelDownloadState, TTSProvider, TTSReadTarget, TTSResponseFormat, TTSRuntimeCodecState, TTSRuntimeModel, TTSRuntimeModelsResult, TTSRuntimeProfilesResult, TTSRuntimeState, TTSServerCapabilitiesResult, TTSVoice } from '../../../../api/tts';
import { getCharacterTags } from '../../../../api/files';
import type { CharacterTagInfo } from '../../../../api/files';
import { fetchCharacterVoiceSummary } from '../../../../api/material';
import { resolveMessage, type I18NCatalog } from '../../../../api/i18n';
import { ConfirmDialog } from '../../../ConfirmDialog';
import { ToggleSwitch } from '../../../common/ToggleSwitch';
import { Button } from '../../../ui/Button';
import { Select } from '../../../ui/Select';
import { ReadingDictionaryModal } from '../../../tts/ReadingDictionaryModal';
import type { SectionHandle } from '../sectionTypes';

// 読み上げテストで「キャラの声」を選んだときの値の頭（後ろにキャラのフォルダ名が続く）
const CHARACTER_TEST_PREFIX = 'character:';

interface Props {
    backendUrl: string;
    uiCatalog?: I18NCatalog | null;
    // 表示しているか。true になったときに設定を読む
    active: boolean;
    // 接続の項目に保存していない変更があるかを知らせる
    onDirtyChange?: (dirty: boolean) => void;
    // 設定画面の保存の帯から保存・元に戻すを呼ぶ口
    handleRef?: React.Ref<SectionHandle>;
    // 出す区画。settings＝設定画面（声の登録以外）、voices＝素材づくりの声のタブ（声の登録だけ）
    part?: 'settings' | 'voices';
}

export const TTSSettingsPanel: React.FC<Props> = ({
    backendUrl,
    uiCatalog = null,
    active,
    onDirtyChange,
    handleRef,
    part = 'settings',
}) => {
    const t = (key: string, fallback: string) => resolveMessage(uiCatalog, key, fallback);

    const isWideScreen = useIsWideScreen();
    const [config, setConfig] = useState<TTSConfig | null>(null);
    const [apiKeyInput, setApiKeyInput] = useState('');
    const [clearApiKey, setClearApiKey] = useState(false);
    const [isDirty, setIsDirty] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [notice, setNotice] = useState('');
    const [isConnectionOpen, setIsConnectionOpen] = useState(true);
    const [isTesting, setIsTesting] = useState(false);
    const [testResult, setTestResult] = useState<TTSConnectionTestResult | null>(null);
    // 設定を読めなかった（刷新前と同じく、読めなかったことを出す）
    const [configLoadFailed, setConfigLoadFailed] = useState(false);
    // 選んでいる読み上げの種類。設定を読み終えるまでは、種類ごとの問い合わせを始めない
    const provider = ttsProviderOf(config);
    const requestProvider = requestProviderOf(config);
    const providerKnown = config !== null || configLoadFailed;
    const isIrodori = provider === 'irodori';
    const irodoriReady = active && providerKnown && isIrodori;
    const [providerBusy, setProviderBusy] = useState(false);
    // エンジン管理セクション（P3#5: runtime系APIを持つサーバーのみ。要件8章）。
    const [isEngineOpen, setIsEngineOpen] = useState(false);
    // null=未確認 / false=接続先が runtime系API 非対応（404等）/ true=利用可能。
    const [engineSupported, setEngineSupported] = useState<boolean | null>(null);
    const [engineModels, setEngineModels] = useState<TTSRuntimeModel[]>([]);
    const [engineRuntime, setEngineRuntime] = useState<TTSRuntimeState>({});
    const [engineModelSel, setEngineModelSel] = useState('');
    // 接続先のモデルの世代など。モデルを切り替えたあとは modelInfoKey を進めて取り直す。
    const [modelInfoKey, setModelInfoKey] = useState(0);
    const { info: modelInfo } = useTTSModelInfo(backendUrl, modelInfoKey, irodoriReady);
    const [engineProfiles, setEngineProfiles] = useState<TTSRuntimeProfilesResult | null>(null);
    const [engineProfileSel, setEngineProfileSel] = useState('');
    const [enginePrecisionSel, setEnginePrecisionSel] = useState('');
    const [engineBusy, setEngineBusy] = useState(false);
    const [engineNotice, setEngineNotice] = useState('');
    const [isRestartConfirmOpen, setIsRestartConfirmOpen] = useState(false);
    // モデルのダウンロード・削除（AlSlime 用サーバーだけが一覧に状態を返す）
    const [engineCodec, setEngineCodec] = useState<TTSRuntimeCodecState | null>(null);
    const [engineDownloadedCount, setEngineDownloadedCount] = useState<number | null>(null);
    const [engineDownload, setEngineDownload] = useState<TTSModelDownloadState | null>(null);
    const [deleteModelTarget, setDeleteModelTarget] = useState<TTSRuntimeModel | null>(null);
    const downloadPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
    // ボイス管理セクション（P2#1）。
    const [isVoicesOpen, setIsVoicesOpen] = useState(part === 'voices');
    const [voices, setVoices] = useState<TTSVoice[]>([]);
    const [voicesLoading, setVoicesLoading] = useState(false);
    // 登録Voice一覧の開閉（既定は閉）と検索。数百件規模になりうるため、開いた時だけ
    // 描画し、検索で絞り込み、10件分程度の高さを上限にスクロールさせる。
    const [isVoiceListOpen, setIsVoiceListOpen] = useState(false);
    const [voiceSearch, setVoiceSearch] = useState('');
    const [voicesLoaded, setVoicesLoaded] = useState(false);
    // 声の一覧の問い合わせの番号。種類を切り替えたあとに届いた、前の種類の応答を捨てるため
    const voicesRequestRef = useRef(0);
    const [voicesGeneration, setVoicesGeneration] = useState(0);
    // 直近に登録したVoice ID（音声アップロード・Latent登録の直後に試聴できるよう一覧の上に出す）。
    const [recentVoiceId, setRecentVoiceId] = useState<string | null>(null);
    // 読み上げテストと試聴で読み上げる文。null は未編集（表示時にカタログの既定文へ解決する）
    const [previewText, setPreviewText] = useState<string | null>(null);
    const effectivePreviewText = previewText ?? t('tts.voicePanel.previewText', 'こんにちは。音声のテストです。');
    // 読み上げテスト（声のタブ）。実行中の再押下はリクエスト中断でキャンセル
    const [testTarget, setTestTarget] = useState('');
    const [testBusy, setTestBusy] = useState(false);
    const [testElapsed, setTestElapsed] = useState(0);
    const [testAudioUrl, setTestAudioUrl] = useState<string | null>(null);
    const testAbortRef = useRef<AbortController | null>(null);
    const testTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    // 読み仮名辞書の窓（声のタブの読み上げテストから開く）
    const [isReadingDictionaryOpen, setIsReadingDictionaryOpen] = useState(false);
    const [previewingId, setPreviewingId] = useState<string | null>(null);
    const [uploadVoiceId, setUploadVoiceId] = useState('');
    const [uploadFile, setUploadFile] = useState<File | null>(null);
    const [isUploading, setIsUploading] = useState(false);
    // 接続先の Voice ファイル API 拡張能力（フォーク版判定。null=未判定）。
    const [serverCaps, setServerCaps] = useState<TTSServerCapabilitiesResult | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
    // 削除対象Voiceを使用中のキャラクター名一覧（null=確認中。要件5.1）。
    const [deleteUsedBy, setDeleteUsedBy] = useState<string[] | null>(null);
    const previewAudioRef = useRef<HTMLAudioElement | null>(null);
    // Latent生成エリア（P2#2）。
    const [latentVoiceId, setLatentVoiceId] = useState('');
    const [latentDisplayName, setLatentDisplayName] = useState('');
    const [latentAudioFile, setLatentAudioFile] = useState<File | null>(null);
    const [latentAudioDuration, setLatentAudioDuration] = useState<number | null>(null);
    const [latentStart, setLatentStart] = useState('0');
    const [latentEnd, setLatentEnd] = useState('');
    const [latentNormDb, setLatentNormDb] = useState('-16');
    const [latentDevice, setLatentDevice] = useState('cpu');
    const [latentPrecision, setLatentPrecision] = useState('fp32');
    const [latentBusy, setLatentBusy] = useState(false);
    // D&D で投下された既存 latent（.pt/.pth）。設定時は生成系ボタンを隠し保存/取り消しへ切り替える。
    const [droppedLatent, setDroppedLatent] = useState<File | null>(null);
    const [isDragOver, setIsDragOver] = useState(false);
    // ナレーター設定セクション（設計04の2章）。
    const [isNarratorOpen, setIsNarratorOpen] = useState(false);
    // 文体指示（絵文字）セクション（要件9.8: トグルは設定画面と準備・調整欄の両方へ配置）。
    const [isEmojiStyleOpen, setIsEmojiStyleOpen] = useState(false);
    // Irodori-TTS 本体（同じ PC）の取得・起動・停止。接続先がこの PC のときだけ区画を出す
    const [irodoriStatus, setIrodoriStatus] = useState<TTSIrodoriServerStatus | null>(null);
    const [irodoriBusy, setIrodoriBusy] = useState(false);
    const [irodoriStarting, setIrodoriStarting] = useState(false);
    // パス欄の入力中の値。null は未編集（保存済みの値を出す）
    const [irodoriDirInput, setIrodoriDirInput] = useState<string | null>(null);
    const [irodoriNotice, setIrodoriNotice] = useState('');
    const [isIrodoriLogOpen, setIsIrodoriLogOpen] = useState(false);
    const irodoriPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const irodoriStartAbortRef = useRef(false);
    // 声の削除のときに、その声を使っているキャラを調べるためのキャラ一覧
    const [ttsCharacters, setTtsCharacters] = useState<CharacterTagInfo[]>([]);
    // 声を紐づけてあるキャラ（読み上げテストで、そのキャラの紐づけの設定で試すため）
    const [voiceCharacters, setVoiceCharacters] = useState<{ dirName: string; name: string }[]>([]);
    const loadVoiceCharacters = async () => {
        const [summary, tags] = await Promise.all([
            fetchCharacterVoiceSummary(backendUrl),
            getCharacterTags().catch(() => ({ characters: [] as CharacterTagInfo[] })),
        ]);
        const nameByDir = new Map<string, string>();
        for (const c of tags.characters) if (!nameByDir.has(c.dirName)) nameByDir.set(c.dirName, c.name);
        setVoiceCharacters((summary ?? [])
            .filter(s => s.voiceId)
            .map(s => ({ dirName: s.dirName, name: nameByDir.get(s.dirName) ?? s.dirName })));
    };
    // 設定ファイルが増えた・消えた・書き換わったら、控えておいたキャラ一覧を捨てる（次に使うときに読み直す）
    useEffect(() => subscribeConfigFilesChanged(() => setTtsCharacters([])), []);

    // 開くたびに設定を読み直す（閉じている間の外部変更を拾う）。
    useEffect(() => {
        if (!active) return;
        let cancelled = false;
        (async () => {
            try {
                const cfg = await getTTSConfig(backendUrl);
                if (cancelled) return;
                setConfig(cfg);
                setConfigLoadFailed(false);
                setApiKeyInput('');
                setClearApiKey(false);
                setIsDirty(false);
            } catch (error) {
                console.error('[TTSSettingsPanel] config load failed:', error);
                if (!cancelled) setConfigLoadFailed(true);
            }
        })();
        return () => { cancelled = true; };
    }, [active, backendUrl]);

    // Irodori-TTS だけの問い合わせ。ほかの種類を選んでいるときは行わない。
    useEffect(() => {
        if (!irodoriReady) return;
        let cancelled = false;
        // 接続先の Voice ファイル API 拡張能力（フォーク版判定）。
        // 判定できない間（checked=false）はガードせず、操作結果のエラーに任せる。
        (async () => {
            try {
                const caps = await getTTSServerCapabilities(backendUrl);
                if (!cancelled) setServerCaps(caps);
            } catch {
                if (!cancelled) setServerCaps(null);
            }
        })();
        // runtime系API（エンジン管理）の対応判定。応答があるサーバー（燈版）のみ
        // エンジン管理セクションを表示する（公式・未対応サーバーではセクション自体を出さない）。
        (async () => {
            try {
                await fetchTTSRuntimeProfiles(backendUrl);
                if (!cancelled) setEngineSupported(true);
            } catch {
                if (!cancelled) setEngineSupported(false);
            }
        })();
        return () => { cancelled = true; };
    }, [irodoriReady, backendUrl]);

    // 種類の切り替え（この画面からも、ほかの画面からも）。保存していない接続の入力を
    // 消さないよう、設定は読み直さず種類の値だけを差し替える。
    useEffect(() => subscribeTTSProviderChanged(next => {
        setConfig(prev => (prev ? { ...prev, provider: next } : prev));
    }), []);
    const handleProviderChange = async (next: TTSProvider) => {
        if (providerBusy || next === provider) return;
        setProviderBusy(true);
        try {
            await setTTSProvider(backendUrl, next);
            notifyTTSProviderChanged(next);
        } catch (error) {
            console.error('[TTSSettingsPanel] provider change failed:', error);
            showNotice(t('tts.provider.changeFailed', 'TTSの種類を切り替えられませんでした'));
        } finally {
            setProviderBusy(false);
        }
    };
    // 種類が替わったら、前の種類の声と確認の結果を捨てる。
    const shownProviderRef = useRef(provider);
    useEffect(() => {
        if (shownProviderRef.current === provider) return;
        shownProviderRef.current = provider;
        voicesRequestRef.current += 1;
        setVoices([]);
        setVoicesLoaded(false);
        setVoicesLoading(false);
        setVoicesGeneration(n => n + 1);
        setRecentVoiceId(null);
        setDeleteTarget(null);
        setTestTarget('');
        setVoiceCharacters([]);
        setTestResult(null);
    }, [provider]);

    const showNotice = (message: string) => {
        setNotice(message);
        setTimeout(() => setNotice(''), 2500);
    };

    // エンジン管理: 開いた時・再読込時にモデル一覧とプロファイルを取得する。
    // runtime系API を持たないサーバー（404等）は「未対応」として案内表示に切り替える。
    const loadEngineInfo = async () => {
        setEngineBusy(true);
        try {
            const [modelsRes, profilesRes] = await Promise.all([
                fetchTTSRuntimeModels(backendUrl),
                fetchTTSRuntimeProfiles(backendUrl),
            ]);
            setEngineSupported(true);
            applyRuntimeModels(modelsRes);
            setEngineModelSel(prev => (
                prev && modelsRes.models.some(m => m.checkpoint === prev)
                    ? prev
                    : modelsRes.runtime.selected_checkpoint ?? modelsRes.models[0]?.checkpoint ?? ''
            ));
            setEngineProfiles(profilesRes);
            setEngineProfileSel(profilesRes.selectedProfile || profilesRes.profiles[0]?.id || '');
            setEnginePrecisionSel(profilesRes.selectedPrecision || profilesRes.precisions[0]?.id || '');
        } catch (error) {
            console.error('[TTSSettingsPanel] engine info load failed:', error);
            setEngineSupported(false);
        } finally {
            setEngineBusy(false);
        }
    };

    // 一覧の応答（取得と削除で同じ形）を状態へ写す。ダウンロードが進行中なら進み具合の取得を続ける
    const applyRuntimeModels = (res: TTSRuntimeModelsResult) => {
        setEngineModels(res.models);
        setEngineRuntime(res.runtime);
        setEngineCodec(res.codec ?? null);
        setEngineDownloadedCount(typeof res.downloadedCount === 'number' ? res.downloadedCount : null);
        setEngineDownload(res.download ?? null);
        if (res.download?.active) {
            startDownloadPolling();
        } else {
            stopDownloadPolling();
        }
    };

    const stopDownloadPolling = () => {
        if (downloadPollRef.current) {
            clearInterval(downloadPollRef.current);
            downloadPollRef.current = null;
        }
    };

    // 1秒ごとに進み具合を取り、終わったら一覧を取り直す
    const startDownloadPolling = () => {
        if (downloadPollRef.current) return;
        downloadPollRef.current = setInterval(async () => {
            try {
                const state = await fetchTTSModelDownloadStatus(backendUrl);
                if (state.active) {
                    setEngineDownload(state);
                    return;
                }
                stopDownloadPolling();
                if (state.phase === 'done') {
                    setEngineDownload(null);
                    showEngineNotice(t('tts.engine.downloadDone', 'ダウンロードが完了しました'));
                } else {
                    setEngineDownload(state);
                    showEngineNotice(t('tts.engine.downloadFailed', 'ダウンロードに失敗しました'));
                }
                void loadEngineInfo();
            } catch (error) {
                console.error('[TTSSettingsPanel] download status failed:', error);
                // 一時的な通信失敗では監視を続け、復旧後の完了・失敗を反映する。
            }
        }, 1000);
    };
    useEffect(() => stopDownloadPolling, []);

    const handleEngineModelDownload = async () => {
        if (!engineModelSel || engineBusy || engineDownload?.active) return;
        setEngineBusy(true);
        try {
            const res = await startTTSModelDownload(backendUrl, engineModelSel);
            if (res.status === 'started') {
                setEngineDownload(res.download);
                showEngineNotice(t('tts.engine.downloadStarted', 'ダウンロードを始めました'));
                startDownloadPolling();
            } else {
                showEngineNotice(t('tts.engine.downloadAlready', 'このモデルはダウンロード済みです'));
                void loadEngineInfo();
            }
        } catch (error) {
            console.error('[TTSSettingsPanel] model download failed:', error);
            showEngineNotice(t('tts.engine.downloadStartFailed', 'ダウンロードを始められませんでした'));
        } finally {
            setEngineBusy(false);
        }
    };

    const handleEngineModelDelete = async () => {
        const target = deleteModelTarget;
        setDeleteModelTarget(null);
        if (!target || engineBusy) return;
        setEngineBusy(true);
        showEngineNotice(t('tts.engine.deleting', 'モデルを削除しています...'));
        try {
            const res = await deleteTTSModel(backendUrl, target.checkpoint);
            applyRuntimeModels(res);
            showEngineNotice(t('tts.engine.deleteDone', 'モデルを削除しました'));
        } catch (error) {
            console.error('[TTSSettingsPanel] model delete failed:', error);
            showEngineNotice(t('tts.engine.deleteFailed', 'モデルを削除できませんでした'));
        } finally {
            setEngineBusy(false);
        }
    };

    // 選択欄の1行。「名前（約 3.1 GB・ダウンロード済み）」。古い形の一覧（状態なし）は名前だけ
    const modelOptionLabel = (model: TTSRuntimeModel): string => {
        if (model.custom) return `${model.name}（${t('tts.engine.stateCustom', '手動指定')}）`;
        if (typeof model.downloaded !== 'boolean') return model.name;
        const size = typeof model.approx_size_gb === 'number'
            ? `${t('tts.engine.approxSize', '約')} ${model.approx_size_gb} GB・`
            : '';
        const state = model.downloaded
            ? t('tts.engine.stateDownloaded', 'ダウンロード済み')
            : t('tts.engine.stateNotDownloaded', '未ダウンロード');
        return `${model.name}（${size}${state}）`;
    };
    const formatMB = (bytes: number) => Math.round(bytes / (1024 * 1024)).toLocaleString();
    const selectedEngineModel = engineModels.find(m => m.checkpoint === engineModelSel) ?? null;
    // 状態を返さない古い一覧や手動指定は、ダウンロード済みとして扱う
    const selectedModelDownloaded = selectedEngineModel?.downloaded !== false;
    // ロード・オフロードの応答で更新される現在の状態を使う。一覧の loaded は取得時点の値。
    const selectedModelInUse = selectedEngineModel !== null
        && engineRuntime.selected_checkpoint === selectedEngineModel.checkpoint
        && (engineRuntime.loaded === true || engineRuntime.loading === true);
    const downloadActive = engineDownload?.active === true;

    // 接続確認でモデルが無いと分かったときに、エンジン管理を開く
    const openEngineSection = () => {
        setEngineSupported(true);
        setIsEngineOpen(true);
        if (engineModels.length === 0) void loadEngineInfo();
    };

    const toggleEngineSection = () => {
        setIsEngineOpen(prev => {
            const next = !prev;
            if (next && engineModels.length === 0) void loadEngineInfo();
            return next;
        });
    };

    const showEngineNotice = (message: string) => {
        setEngineNotice(message);
    };

    // モデル切替＋ロード（旧モデルの解放→選択モデルのロードはサーバー側が行う。要件8.2）。
    const handleEngineModelLoad = async () => {
        if (!engineModelSel || engineBusy) return;
        setEngineBusy(true);
        showEngineNotice(t('tts.engine.loading', 'モデルをロードしています...'));
        try {
            const runtime = await setTTSRuntimeModel(backendUrl, engineModelSel, true);
            setEngineRuntime(runtime);
            setModelInfoKey(prev => prev + 1);
            showEngineNotice(t('tts.engine.loadDone', 'モデルのロードが完了しました'));
        } catch (error) {
            console.error('[TTSSettingsPanel] model load failed:', error);
            showEngineNotice(t('tts.engine.loadFailed', 'モデルを読み込めませんでした'));
        } finally {
            setEngineBusy(false);
        }
    };

    const handleEngineUnload = async () => {
        if (engineBusy) return;
        setEngineBusy(true);
        showEngineNotice(t('tts.engine.unloading', 'モデルをメモリから解放しています...'));
        try {
            const runtime = await unloadTTSRuntimeModel(backendUrl);
            setEngineRuntime(runtime);
            showEngineNotice(t('tts.engine.unloadDone', 'モデルを解放しました'));
        } catch (error) {
            console.error('[TTSSettingsPanel] model unload failed:', error);
            showEngineNotice(t('tts.engine.unloadFailed', 'モデルをメモリから解放できませんでした'));
        } finally {
            setEngineBusy(false);
        }
    };

    const handleEngineProfileApply = async () => {
        if (!engineProfileSel || engineBusy) return;
        setEngineBusy(true);
        try {
            await setTTSRuntimeProfile(
                backendUrl,
                engineProfileSel,
                (engineProfiles?.precisions.length ?? 0) > 0 ? enginePrecisionSel : undefined,
            );
            const profilesRes = await fetchTTSRuntimeProfiles(backendUrl);
            setEngineProfiles(profilesRes);
            showEngineNotice(profilesRes.restartRequired
                ? t('tts.engine.profileNeedsRestart', 'プロファイルを保存しました。反映にはサーバーの再起動が必要です。')
                : t('tts.engine.profileApplied', 'プロファイルを適用しました'));
        } catch (error) {
            console.error('[TTSSettingsPanel] profile apply failed:', error);
            showEngineNotice(t('tts.engine.profileApplyFailed', '動作モードを適用できませんでした'));
        } finally {
            setEngineBusy(false);
        }
    };

    // サーバー再起動（要件12章: 確認操作あり）。復帰は /health の応答回復で検知する。
    const handleEngineRestart = async () => {
        setIsRestartConfirmOpen(false);
        setEngineBusy(true);
        showEngineNotice(t('tts.engine.restarting', 'サーバーを再起動しています...'));
        try {
            await restartTTSRuntime(backendUrl);
        } catch {
            // 再起動でプロセスが落ちると要求自体がエラーになることがあるため無視して復帰を待つ。
        }
        const deadline = Date.now() + 120000;
        let recovered = false;
        while (Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 3000));
            try {
                const health = await fetchTTSHealth(backendUrl);
                if ((health as { status?: string }).status === 'ok') {
                    recovered = true;
                    break;
                }
            } catch {
                // 再起動中は接続エラーが正常。
            }
        }
        setEngineBusy(false);
        if (recovered) {
            showEngineNotice(t('tts.engine.restartDone', '再起動が完了しました'));
            void loadEngineInfo();
        } else {
            showEngineNotice(t('tts.engine.restartTimeout', '再起動の完了を確認できませんでした。接続確認をお試しください。'));
        }
    };

    // 公式サーバーの voice_id 制約（英数字・ハイフン・アンダースコアのみ）。
    // フォーク版（voice_api_capabilities あり）は日本語等も使える。
    const officialVoiceIdOk = (id: string) => /^[A-Za-z0-9_-]*$/.test(id.trim());
    // 判定済みで能力なしのときだけガードする（未判定＝接続不可時は操作結果のエラーに任せる）。
    const unicodeIdBlocked = (id: string) =>
        serverCaps?.checked === true && !serverCaps.capabilities.unicodeVoiceId && !officialVoiceIdOk(id);
    // Latent 系機能（Latent生成・Latent直接アップロード）は、Latent登録に対応した
    // AlSlime 対応フォーク版サーバーへ接続しているときのみ表示する。
    const latentFeaturesAvailable = serverCaps?.checked === true && serverCaps.capabilities.latentUpload;

    const updateConfig = <K extends keyof TTSConfig>(key: K, value: TTSConfig[K]) => {
        setConfig(prev => (prev ? { ...prev, [key]: value } : prev));
        setIsDirty(true);
    };

    // 設定の保存は 1 件ずつ順に行う（先の保存を後の保存が古い値で戻さないようにする）
    const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve());
    const enqueueSave = <T,>(run: () => Promise<T>): Promise<T> => {
        const next = saveQueueRef.current.then(run);
        saveQueueRef.current = next.catch(() => undefined);
        return next;
    };

    const handleSave = async (): Promise<boolean> => {
        if (!config || isSaving) return false;
        setIsSaving(true);
        try {
            const { apiKeySet: _apiKeySet, ...rest } = config;
            void _apiKeySet;
            const res = await enqueueSave(() => saveTTSConfig(backendUrl, {
                ...rest,
                apiKey: clearApiKey ? '' : apiKeyInput,
                clearApiKey,
            }));
            if (res.success) {
                const cfg = await getTTSConfig(backendUrl);
                setConfig(cfg);
                setApiKeyInput('');
                setClearApiKey(false);
                setIsDirty(false);
                showNotice(t('tts.settings.saved', '保存しました'));
                if (part === 'settings' && ttsProviderOf(cfg) === 'irodori') {
                    await loadIrodoriStatus();
                    await loadEngineInfo();
                }
                return true;
            }
            showNotice(t('tts.settings.saveFailed', '保存に失敗しました'));
            return false;
        } catch (error) {
            console.error('[TTSSettingsPanel] config save failed:', error);
            showNotice(t('tts.settings.saveFailed', '保存に失敗しました'));
            return false;
        } finally {
            setIsSaving(false);
        }
    };

    // 接続の項目の変更を設定画面へ知らせ、保存の帯からの保存・元に戻すを受け持つ
    useEffect(() => {
        onDirtyChange?.(isDirty);
    }, [isDirty, onDirtyChange]);
    useImperativeHandle(handleRef, () => ({
        save: async () => (!isDirty || (await handleSave()) ? [] : [t('tts.settings.connectionSection', '接続設定')]),
        revert: () => {
            getTTSConfig(backendUrl).then(cfg => {
                setConfig(cfg);
                setApiKeyInput('');
                setClearApiKey(false);
                setIsDirty(false);
            }).catch(() => {});
        },
    }));

    const handleConnectionTest = async () => {
        if (isTesting || !config) return;
        setIsTesting(true);
        setTestResult(null);
        try {
            // 保存済み設定ではなく、入力中の値で確認する。
            const result = await testTTSConnection(backendUrl, {
                ...(requestProvider ? { provider: requestProvider } : {}),
                connectionUrl: config.connectionUrl,
                connectTimeoutSeconds: config.connectTimeoutSeconds,
                apiKey: clearApiKey ? '' : apiKeyInput,
                clearApiKey,
            });
            setTestResult(result);
        } catch (error) {
            console.error('[TTSSettingsPanel] connection test failed:', error);
            setTestResult({
                success: false,
                message: t('tts.connection.requestFailed', 'Irodori-TTS Server との接続を確認できませんでした'),
                checks: {},
            });
        } finally {
            setIsTesting(false);
        }
    };

    // ---- Irodori-TTS 本体（同じ PC） ----

    const stopIrodoriPolling = () => {
        if (irodoriPollRef.current) {
            clearInterval(irodoriPollRef.current);
            irodoriPollRef.current = null;
        }
    };

    const loadIrodoriStatus = async (): Promise<TTSIrodoriServerStatus | null> => {
        try {
            const st = await fetchIrodoriServerStatus(backendUrl);
            setIrodoriStatus(st);
            if (st.download.active) startIrodoriDownloadPolling();
            return st;
        } catch (error) {
            console.error('[TTSSettingsPanel] irodori status failed:', error);
            setIrodoriStatus(null);
            return null;
        }
    };
    useEffect(() => {
        if (irodoriReady && part === 'settings') void loadIrodoriStatus();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [irodoriReady, part]);
    useEffect(() => () => {
        stopIrodoriPolling();
        irodoriStartAbortRef.current = true;
    }, []);

    // 本体のダウンロード中は1秒ごとに進み具合を取る。取り終えたらその場所を保存する（要件6）
    const startIrodoriDownloadPolling = () => {
        if (irodoriPollRef.current) return;
        irodoriPollRef.current = setInterval(async () => {
            try {
                const st = await fetchIrodoriServerStatus(backendUrl);
                setIrodoriStatus(st);
                if (st.download.active) return;
                stopIrodoriPolling();
                if (st.download.phase === 'done') {
                    setIrodoriNotice(t('tts.server.downloadDone', 'ダウンロードが完了しました'));
                    try {
                        const saved = await setIrodoriServerDir(backendUrl, st.dir);
                        setIrodoriStatus(saved);
                        setIrodoriDirInput(null);
                        setConfig(prev => (prev ? { ...prev, irodoriServerDir: st.dir } : prev));
                    } catch (error) {
                        console.error('[TTSSettingsPanel] irodori dir save after download failed:', error);
                    }
                } else {
                    setIrodoriNotice(t('tts.server.downloadFailed', 'ダウンロードに失敗しました。もう一度ダウンロードしてください'));
                }
            } catch (error) {
                console.error('[TTSSettingsPanel] irodori download status failed:', error);
                stopIrodoriPolling();
            }
        }, 1000);
    };

    const handleIrodoriDownload = async () => {
        if (irodoriBusy) return;
        setIrodoriBusy(true);
        setIrodoriNotice('');
        try {
            const st = await startIrodoriServerDownload(backendUrl);
            setIrodoriStatus(st);
            startIrodoriDownloadPolling();
        } catch (error) {
            console.error('[TTSSettingsPanel] irodori download failed:', error);
            setIrodoriNotice(t('tts.server.downloadStartFailed', 'ダウンロードを始められませんでした'));
        } finally {
            setIrodoriBusy(false);
        }
    };

    const handleIrodoriDirSave = async () => {
        if (irodoriDirInput === null || irodoriBusy) return;
        const next = irodoriDirInput;
        setIrodoriBusy(true);
        try {
            const st = await setIrodoriServerDir(backendUrl, next);
            setIrodoriStatus(st);
            setIrodoriDirInput(null);
            setConfig(prev => (prev ? { ...prev, irodoriServerDir: next.trim() } : prev));
            setIrodoriNotice(t('tts.server.dirSaved', '保存場所を保存しました'));
        } catch (error) {
            console.error('[TTSSettingsPanel] irodori dir save failed:', error);
            setIrodoriNotice(t('tts.server.dirSaveFailed', '保存場所を保存できませんでした'));
        } finally {
            setIrodoriBusy(false);
        }
    };

    // 起動スクリプトを起動し、/health が応えるまで3秒ごとに待つ。初回準備中は20分まで待つ
    const handleIrodoriStart = async () => {
        if (irodoriBusy || irodoriStarting) return;
        setIrodoriBusy(true);
        setIrodoriNotice(t('tts.server.starting', '起動しています'));
        let started: TTSIrodoriServerStatus;
        try {
            started = await startIrodoriServer(backendUrl);
            setIrodoriStatus(started);
        } catch (error) {
            console.error('[TTSSettingsPanel] irodori start failed:', error);
            setIrodoriNotice(t('tts.server.startFailed', '起動できませんでした'));
            setIrodoriBusy(false);
            return;
        }
        setIrodoriBusy(false);
        setIrodoriStarting(true);
        irodoriStartAbortRef.current = false;
        const deadline = Date.now() + (started.prepared ? 120000 : 20 * 60000);
        let healthy = false;
        while (Date.now() < deadline && !irodoriStartAbortRef.current) {
            await new Promise(resolve => setTimeout(resolve, 3000));
            try {
                const health = await fetchTTSHealth(backendUrl);
                if ((health as { status?: string }).status === 'ok') {
                    healthy = true;
                    break;
                }
            } catch {
                // 起動中は接続エラーが正常
            }
            try {
                const cur = await fetchIrodoriServerStatus(backendUrl);
                setIrodoriStatus(cur);
                if (!cur.running) break;
            } catch {
                // 状態が取れなくても待ち続ける
            }
        }
        setIrodoriStarting(false);
        if (!irodoriStartAbortRef.current) {
            setIrodoriNotice(healthy
                ? t('tts.server.startDone', '起動しました')
                : t('tts.server.startFailed', '起動できませんでした'));
            if (healthy) await loadEngineInfo();
        }
        void loadIrodoriStatus();
    };

    const handleIrodoriStop = async () => {
        if (irodoriBusy) return;
        setIrodoriBusy(true);
        irodoriStartAbortRef.current = true;
        try {
            const st = await stopIrodoriServer(backendUrl);
            setIrodoriStatus(st);
            setIrodoriNotice(t('tts.server.stopDone', '停止しました'));
        } catch (error) {
            console.error('[TTSSettingsPanel] irodori stop failed:', error);
            setIrodoriNotice(t('tts.server.stopFailed', '停止できませんでした'));
        } finally {
            setIrodoriBusy(false);
        }
    };

    const irodoriStateLabel = (st: TTSIrodoriServerStatus): string => {
        if (st.running) return t('tts.server.stateRunning', '起動中');
        if (st.externalRunning) return t('tts.server.stateExternal', 'AlSlime の外で起動中');
        if (!st.installed) return t('tts.server.stateNotInstalled', '未導入');
        if (!st.prepared) return t('tts.server.stateNotPrepared', '導入済み（初回準備がまだ）');
        return t('tts.server.stateStopped', '停止中');
    };

    const loadVoices = async (): Promise<TTSVoice[] | null> => {
        const requestId = ++voicesRequestRef.current;
        const isCurrent = () => voicesRequestRef.current === requestId;
        setVoicesLoading(true);
        try {
            const list = await fetchTTSVoices(backendUrl, requestProvider);
            if (!isCurrent()) return null;
            setVoices(list);
            setVoicesLoaded(true);
            return list;
        } catch (error) {
            if (!isCurrent()) return null;
            console.error('[TTSSettingsPanel] voices load failed:', error);
            showNotice(t('tts.voices.loadFailed', 'Voice一覧の取得に失敗しました'));
            return null;
        } finally {
            if (isCurrent()) setVoicesLoading(false);
        }
    };

    // 登録前のVoice ID集合。一覧未読込なら取得して基準にする（失敗時は空扱い）。
    const snapshotVoiceIds = async (): Promise<Set<string>> => {
        if (voicesLoaded) return new Set(voices.map(voice => voice.id));
        try {
            return new Set((await fetchTTSVoices(backendUrl, requestProvider)).map(voice => voice.id));
        } catch {
            return new Set();
        }
    };

    // 登録前後の一覧差分から新規Voice IDを特定して「直近の登録音声」に控える。
    // 差分が取れない（同名上書き等）場合は入力したIDを使う。
    const markRecentVoice = (before: Set<string>, after: TTSVoice[] | null, fallback: string) => {
        const added = after?.find(voice => !before.has(voice.id));
        const id = added?.id ?? fallback.trim();
        setRecentVoiceId(id || null);
    };

    const stopPreview = () => {
        if (previewAudioRef.current) {
            previewAudioRef.current.pause();
            previewAudioRef.current = null;
        }
        setPreviewingId(null);
    };

    const handlePreview = async (voiceId: string) => {
        const wasPlaying = previewingId === voiceId;
        stopPreview();
        if (wasPlaying) return;
        setPreviewingId(voiceId);
        try {
            const blob = await previewTTS(backendUrl, { text: effectivePreviewText, voiceId, ...(requestProvider ? { provider: requestProvider } : {}) });
            const url = URL.createObjectURL(blob);
            const audio = new Audio(url);
            audio.onended = () => {
                URL.revokeObjectURL(url);
                setPreviewingId(current => (current === voiceId ? null : current));
            };
            previewAudioRef.current = audio;
            await audio.play();
        } catch (error) {
            console.error('[TTSSettingsPanel] preview failed:', error);
            setPreviewingId(null);
            showNotice(t('tts.voices.previewFailed', '試聴に失敗しました'));
        }
    };

    const handleUpload = async () => {
        if (!uploadVoiceId.trim() || !uploadFile || isUploading) return;
        setIsUploading(true);
        try {
            const before = await snapshotVoiceIds();
            const newId = uploadVoiceId.trim();
            await uploadTTSVoice(backendUrl, newId, uploadFile);
            setUploadVoiceId('');
            setUploadFile(null);
            showNotice(t('tts.voices.uploaded', 'Voiceを登録しました'));
            markRecentVoice(before, await loadVoices(), newId);
        } catch (error) {
            console.error('[TTSSettingsPanel] voice upload failed:', error);
            showNotice(t('tts.voices.uploadFailed', 'Voiceの登録に失敗しました'));
        } finally {
            setIsUploading(false);
        }
    };

    // 削除確認を開き、対象Voiceを使用中のキャラクターを非同期で調べる（要件5.1）。
    const openDeleteConfirm = (voiceId: string) => {
        setDeleteTarget(voiceId);
        setDeleteUsedBy(null);
        void (async () => {
            try {
                let chars = ttsCharacters;
                if (chars.length === 0) {
                    chars = (await getCharacterTags()).characters;
                    setTtsCharacters(chars);
                }
                const configs = await Promise.all(chars.map(async c => {
                    try {
                        return await getTTSCharacterConfig(backendUrl, c.dirName);
                    } catch {
                        return null;
                    }
                }));
                setDeleteUsedBy(chars.filter((_c, i) => {
                    const assigned = configs[i];
                    return assigned !== null && characterVoiceIdOf(assigned, provider) === voiceId;
                }).map(c => c.name));
            } catch (error) {
                console.error('[TTSSettingsPanel] voice usage check failed:', error);
                setDeleteUsedBy([]);
            }
        })();
    };

    const handleDelete = async () => {
        const target = deleteTarget;
        setDeleteTarget(null);
        if (!target) return;
        try {
            await deleteTTSVoice(backendUrl, target);
            if (recentVoiceId === target) setRecentVoiceId(null);
            await loadVoices();
        } catch (error) {
            console.error('[TTSSettingsPanel] voice delete failed:', error);
            showNotice(t('tts.voices.deleteFailed', 'Voiceの削除に失敗しました'));
        }
    };

    const toggleVoicesSection = () => {
        setIsVoicesOpen(prev => {
            const next = !prev;
            if (next && !voicesLoaded && !voicesLoading) {
                void loadVoices();
            }
            return next;
        });
    };

    // 読み上げテスト。実行中にもう一度押すと中断する
    const handleTestSynthesize = async () => {
        if (testBusy) {
            testAbortRef.current?.abort();
            return;
        }
        if (!effectivePreviewText.trim() || !testTarget) return;
        stopPreview();
        setTestBusy(true);
        setTestElapsed(0);
        const startedAt = Date.now();
        testTimerRef.current = setInterval(() => {
            setTestElapsed((Date.now() - startedAt) / 1000);
        }, 100);
        const ctrl = new AbortController();
        testAbortRef.current = ctrl;
        try {
            // キャラの声を選んだときは、そのキャラの紐づけの設定（声・声の説明・細かい設定）で読む
            const body = testTarget.startsWith(CHARACTER_TEST_PREFIX)
                ? { text: effectivePreviewText, characterName: testTarget.slice(CHARACTER_TEST_PREFIX.length) }
                : { text: effectivePreviewText, voiceId: testTarget };
            const blob = await previewTTS(backendUrl, { ...body, ...(requestProvider ? { provider: requestProvider } : {}) }, ctrl.signal);
            if (testAudioUrl) URL.revokeObjectURL(testAudioUrl);
            const url = URL.createObjectURL(blob);
            setTestAudioUrl(url);
            const audio = new Audio(url);
            previewAudioRef.current = audio;
            await audio.play();
        } catch (error) {
            if (!ctrl.signal.aborted) {
                console.error('[TTSSettingsPanel] test synthesize failed:', error);
                showNotice(t('tts.voices.previewFailed', '試聴に失敗しました'));
            }
        } finally {
            if (testTimerRef.current !== null) {
                clearInterval(testTimerRef.current);
                testTimerRef.current = null;
            }
            setTestBusy(false);
        }
    };

    // 作ったテスト音声をもう一度聞く
    const handleTestReplay = () => {
        if (!testAudioUrl) return;
        stopPreview();
        const audio = new Audio(testAudioUrl);
        previewAudioRef.current = audio;
        void audio.play();
    };

    // 声のタブとナレーターの欄では、開いたときと種類が替わったときに声の一覧を読む
    const wantsVoices = part === 'voices' || isNarratorOpen;
    useEffect(() => {
        if (!wantsVoices || !active || !providerKnown || voicesLoaded || voicesLoading) return;
        void loadVoices();
        // 一覧の読み込みは、開いたときと種類が替わったときに一度だけ
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [wantsVoices, active, providerKnown, voicesLoaded, voicesGeneration]);

    // 参照音声の選択。合計秒数表示のため duration を測る。
    const setLatentAudio = (file: File | null) => {
        setLatentAudioFile(file);
        setLatentAudioDuration(null);
        if (!file) return;
        const url = URL.createObjectURL(file);
        const audio = new Audio(url);
        audio.onloadedmetadata = () => {
            setLatentAudioDuration(Number.isFinite(audio.duration) ? audio.duration : null);
            URL.revokeObjectURL(url);
        };
        audio.onerror = () => URL.revokeObjectURL(url);
    };

    // 「使用する秒数」の実効合計（終了が空・総時間超えは末尾まで。要件5.2）。
    const latentRangeSeconds = (): number | null => {
        if (latentAudioDuration === null) return null;
        const start = Math.max(0, Number(latentStart) || 0);
        const endRaw = Number(latentEnd);
        const end = latentEnd.trim() !== '' && Number.isFinite(endRaw) && endRaw > 0
            ? Math.min(endRaw, latentAudioDuration)
            : latentAudioDuration;
        return Math.max(0, end - start);
    };

    const latentParams = () => ({
        voiceId: latentVoiceId.trim(),
        displayName: latentDisplayName.trim(),
        startSeconds: Math.max(0, Number(latentStart) || 0),
        endSeconds: latentEnd.trim() !== '' ? Math.max(0, Number(latentEnd) || 0) : 0,
        normalizeDb: latentNormDb.trim() !== '' ? Number(latentNormDb) : null,
        device: latentDevice,
        precision: latentPrecision,
    });

    // Latent生成（register=生成して登録 / download=生成してダウンロード）。
    const handleLatentGenerate = async (mode: 'register' | 'download') => {
        if (!latentAudioFile || latentBusy) return;
        setLatentBusy(true);
        try {
            const before = mode === 'register' ? await snapshotVoiceIds() : new Set<string>();
            const blob = await encodeTTSLatent(backendUrl, { ...latentParams(), file: latentAudioFile, mode });
            if (mode === 'download' && blob) {
                const name = latentDisplayName.trim() || latentVoiceId.trim() || 'latent';
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${name}.pt`;
                a.click();
                URL.revokeObjectURL(url);
                showNotice(t('tts.latent.downloaded', 'Latentをダウンロードしました'));
            } else {
                showNotice(t('tts.latent.registered', 'LatentをVoiceとして登録しました'));
                markRecentVoice(before, await loadVoices(), latentVoiceId);
            }
        } catch (error) {
            console.error('[TTSSettingsPanel] latent encode failed:', error);
            showNotice(t('tts.latent.failed', 'Latent変換に失敗しました'));
        } finally {
            setLatentBusy(false);
        }
    };

    // D&D された既存 latent（.pt/.pth）の登録（保存）。
    const handleLatentRegisterExisting = async () => {
        if (!droppedLatent || latentBusy) return;
        setLatentBusy(true);
        try {
            const before = await snapshotVoiceIds();
            await encodeTTSLatent(backendUrl, { ...latentParams(), file: droppedLatent, mode: 'register' });
            showNotice(t('tts.latent.registered', 'LatentをVoiceとして登録しました'));
            setDroppedLatent(null);
            markRecentVoice(before, await loadVoices(), latentVoiceId);
        } catch (error) {
            console.error('[TTSSettingsPanel] latent register failed:', error);
            showNotice(t('tts.latent.failed', 'Latent変換に失敗しました'));
        } finally {
            setLatentBusy(false);
        }
    };

    // グローバル設定の一部項目（ナレーター設定など）は即時保存する。
    // 画面には書きかけの接続先が残っていることがあるため、保存済みの設定を読み直して変えた項目だけを差し替える。
    const persistConfigPatch = async (patch: Partial<TTSConfig>) => {
        if (!config) return;
        setConfig(prev => (prev ? { ...prev, ...patch } : prev));
        try {
            await enqueueSave(async () => {
                const { apiKeySet: _apiKeySet, ...saved } = await getTTSConfig(backendUrl);
                void _apiKeySet;
                await saveTTSConfig(backendUrl, { ...saved, ...patch, apiKey: '', clearApiKey: false });
            });
        } catch (error) {
            console.error('[TTSSettingsPanel] config patch save failed:', error);
        }
    };

    const toggleNarratorSection = () => setIsNarratorOpen(prev => !prev);

    // D&D エリア。音声（wav）と latent（.pt/.pth）の両対応（設計04の2章）。
    const handleLatentDrop = (e: React.DragEvent) => {
        e.preventDefault();
        setIsDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (!file) return;
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.pt') || lower.endsWith('.pth')) {
            setDroppedLatent(file);
        } else if (lower.endsWith('.wav')) {
            setLatentAudio(file);
        } else {
            showNotice(t('tts.latent.dropUnsupported', '.wav、.pt、.pth のいずれかのファイルをドラッグ＆ドロップしてください。'));
        }
    };

    if (!active) return null;

    // 接続テスト結果からサーバー情報の要点を取り出す（health 応答は Irodori-TTS の生 JSON）。
    const health = (testResult?.health ?? null) as { model?: { id?: string }; runtime?: { loaded?: boolean; loading?: boolean }; voices?: { files?: number } } | null;

    return (
        <div>
            {notice && <p className="mb-3 text-xs text-accent">{notice}</p>}
            {part === 'settings' && configLoadFailed && !config && (
                <p className="mb-3 text-xs text-danger">{t('tts.drawer.loadFailed', '設定を読み込めませんでした')}</p>
            )}
            {/* 声のタブでは、広い画面は左に声の登録・右に読み上げテスト、狭い画面は縦に積む */}
            <div className={part === 'voices' ? 'grid gap-4 lg:grid-cols-2 items-start' : 'space-y-4'}>
                        {part === 'settings' && (<>
                        {/* 読み上げの種類。選べるものが1つだけのときは出さない */}
                        {(config?.availableProviders?.length ?? 0) > 1 && (
                        <div className="flex flex-wrap items-center gap-2 px-1">
                            <label className="text-sm font-medium text-fg" htmlFor="tts-provider">
                                {t('tts.provider.label', 'TTSの種類')}
                            </label>
                            <Select
                                id="tts-provider"
                                value={provider}
                                options={(config?.availableProviders ?? []).map(p => ({
                                    value: p,
                                    label: t(TTS_PROVIDER_LABELS[p].key, TTS_PROVIDER_LABELS[p].fallback),
                                }))}
                                onChange={value => void handleProviderChange(value as TTSProvider)}
                                disabled={providerBusy}
                                className="w-auto min-w-48"
                            />
                        </div>
                        )}

                        {/* 接続設定セクション（Irodori-TTS） */}
                        {isIrodori && (
                        <div className="border border-line-strong rounded-lg overflow-hidden">
                            <button
                                onClick={() => setIsConnectionOpen(prev => !prev)}
                                className="w-full flex items-center gap-2 px-4 py-3 bg-surface hover:bg-surface text-sm font-medium text-accent transition-colors"
                            >
                                {isConnectionOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                <Plug size={16} className="text-accent" />
                                {t('tts.settings.connectionSection', '接続設定')}
                            </button>
                            {isConnectionOpen && config && (
                                <div className="p-4 space-y-4">
                                    <div>
                                        <label className="block text-xs text-fg-muted mb-1">
                                            {t('tts.settings.connectionUrl', 'エンドポイントURL')}
                                        </label>
                                        <div className={isWideScreen ? 'flex items-center gap-2' : 'flex flex-col gap-2'}>
                                            <input
                                                type="text"
                                                value={config.connectionUrl}
                                                onChange={e => updateConfig('connectionUrl', e.target.value)}
                                                placeholder="http://127.0.0.1:8088"
                                                className="flex-1 w-full min-w-0 bg-surface border border-line-strong text-fg text-sm rounded px-3 py-2 outline-none focus:border-accent"
                                            />
                                            <button
                                                onClick={handleConnectionTest}
                                                disabled={isTesting}
                                                className="shrink-0 px-4 py-2 text-sm bg-accent hover:brightness-110 text-on-accent rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                            >
                                                {isTesting ? t('tts.connection.testing', '確認中...') : t('tts.connection.test', '接続を確認')}
                                            </button>
                                        </div>
                                        <p className="mt-1 text-xs text-fg-muted">
                                            {t('tts.settings.connectionUrlHint', 'Irodori-TTS-Server の接続先。別PC上のサーバーも指定できます。')}
                                        </p>
                                        {testResult && (
                                            <div className="mt-2 space-y-2 text-sm border border-line-strong rounded p-3">
                                                <div className={testResult.success ? 'text-ok' : 'text-danger'}>
                                                    {testResult.success
                                                        ? t('tts.connection.ok', '接続できました')
                                                        : t('tts.connection.failed', '接続できませんでした')}
                                                </div>
                                                <div className="text-xs text-fg-muted space-y-1">
                                                    {(['health', 'models', 'voices'] as const).map(key => (
                                                        <div key={key} className="flex items-center gap-2">
                                                            <span className={testResult.checks[key] ? 'text-ok' : 'text-danger'}>
                                                                {testResult.checks[key] ? '✓' : '✗'}
                                                            </span>
                                                            <span>
                                                                {key === 'health' && t('tts.connection.checkHealth', 'サーバー応答')}
                                                                {key === 'models' && t('tts.connection.checkModels', 'モデル一覧')}
                                                                {key === 'voices' && t('tts.connection.checkVoices', 'Voice一覧')}
                                                            </span>
                                                        </div>
                                                    ))}
                                                    {/* AlSlime 用サーバーだけ、ダウンロード済みのモデル数も出す */}
                                                    {testResult.runtimeApi && (
                                                        <div className="flex items-center gap-2">
                                                            <span className={(testResult.downloadedModels ?? -1) > 0 ? 'text-ok' : 'text-warn'}>
                                                                {(testResult.downloadedModels ?? -1) > 0 ? '✓' : '!'}
                                                            </span>
                                                            <span>
                                                                {t('tts.connection.checkDownloaded', 'ダウンロード済みのモデル')}: {(testResult.downloadedModels ?? -1) < 0 ? '?' : testResult.downloadedModels}
                                                            </span>
                                                        </div>
                                                    )}
                                                </div>
                                                {testResult.runtimeApi && testResult.downloadedModels === 0 && (
                                                    <div className="text-xs text-warn border-t border-line-strong pt-2 space-y-1">
                                                        <p>{t('tts.connection.noModelsNotice', 'モデルがまだダウンロードされていません。エンジン管理からモデルを選んでダウンロードしてください。')}</p>
                                                        <button
                                                            onClick={openEngineSection}
                                                            className="px-2 py-1 text-xs border border-warn rounded hover:bg-warn/10 transition-colors"
                                                        >
                                                            {t('tts.connection.openEngine', 'エンジン管理を開く')}
                                                        </button>
                                                    </div>
                                                )}
                                                {health && (
                                                    <div className="text-xs text-fg-muted border-t border-line-strong pt-2 space-y-0.5">
                                                        {health.model?.id && (
                                                            <div>{t('tts.connection.modelId', 'モデル')}: {health.model.id}</div>
                                                        )}
                                                        <div>
                                                            {t('tts.connection.modelState', 'モデル状態')}: {health.runtime?.loading
                                                                ? t('tts.connection.stateLoading', 'ロード中')
                                                                : health.runtime?.loaded
                                                                    ? t('tts.connection.stateLoaded', 'ロード済み')
                                                                    : t('tts.connection.stateUnloaded', '未ロード')}
                                                        </div>
                                                        {typeof health.voices?.files === 'number' && (
                                                            <div>{t('tts.connection.voiceCount', '登録Voice数')}: {health.voices.files}</div>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                    <div>
                                        <label className="block text-xs text-fg-muted mb-1">
                                            {t('tts.settings.apiKey', 'APIキー（リモート接続時のみ）')}
                                        </label>
                                        <input
                                            type="password"
                                            value={apiKeyInput}
                                            onChange={e => {
                                                setApiKeyInput(e.target.value);
                                                setClearApiKey(false);
                                                setIsDirty(true);
                                            }}
                                            placeholder={config.apiKeySet
                                                ? t('tts.settings.apiKeySetPlaceholder', '設定済み（変更する場合のみ入力）')
                                                : t('tts.settings.apiKeyUnsetPlaceholder', '未設定')}
                                            className="w-full bg-surface border border-line-strong text-fg text-sm rounded px-3 py-2 outline-none focus:border-accent"
                                        />
                                        {config.apiKeySet && (
                                            <label className="mt-1.5 flex items-center gap-2 text-xs text-fg-muted cursor-pointer select-none">
                                                <input
                                                    type="checkbox"
                                                    checked={clearApiKey}
                                                    onChange={e => {
                                                        setClearApiKey(e.target.checked);
                                                        if (e.target.checked) setApiKeyInput('');
                                                        setIsDirty(true);
                                                    }}
                                                    className="accent-accent"
                                                />
                                                <span>{t('tts.settings.clearApiKey', '保存時に API キーを削除する')}</span>
                                            </label>
                                        )}
                                    </div>
                                    <div>
                                        <label className="block text-xs text-fg-muted mb-1">
                                            {t('tts.settings.connectTimeout', '接続タイムアウト（秒）')}
                                        </label>
                                        <input
                                            type="number"
                                            min={1}
                                            max={60}
                                            value={config.connectTimeoutSeconds}
                                            onChange={e => updateConfig('connectTimeoutSeconds', Number(e.target.value))}
                                            className="w-24 bg-surface border border-line-strong text-fg text-sm rounded px-3 py-2 outline-none focus:border-accent"
                                        />
                                    </div>
                                    {/* Irodori-TTS 本体（このPC）。接続先がこの PC のときだけ出す */}
                                    {irodoriStatus && (irodoriStatus.localHost || irodoriStatus.running) && (
                                        <div className="border-t border-line-strong pt-3 space-y-2">
                                            <div className="flex flex-wrap items-center gap-2 text-sm">
                                                <span className="font-medium text-fg">{t('tts.server.section', 'Irodori-TTS本体（このPC）')}</span>
                                                <span className={irodoriStatus.running ? 'text-xs text-ok' : 'text-xs text-fg-muted'}>{irodoriStateLabel(irodoriStatus)}</span>
                                                <button
                                                    onClick={() => void loadIrodoriStatus()}
                                                    disabled={irodoriBusy}
                                                    className="px-2 py-1 text-xs border border-line-strong rounded text-fg-muted hover:bg-surface-2 transition-colors disabled:opacity-50"
                                                >
                                                    {t('tts.voices.reload', '再読込')}
                                                </button>
                                            </div>
                                            {!irodoriStatus.installed && !irodoriStatus.download.active && (
                                                <p className="text-xs text-warn">
                                                    {t('tts.server.notInstalledNotice', 'このPCに Irodori-TTS がまだありません。下のボタンでダウンロードできます（本体のみ。モデルは別途エンジン管理から）')}
                                                </p>
                                            )}
                                            <div className="flex flex-wrap items-center gap-2">
                                                <button
                                                    onClick={() => void handleIrodoriDownload()}
                                                    disabled={irodoriBusy || irodoriStatus.running || irodoriStatus.externalRunning || irodoriStatus.download.active}
                                                    className="flex items-center gap-1.5 px-3 py-2 text-sm bg-accent hover:brightness-110 text-on-accent rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                >
                                                    {irodoriStatus.download.active ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                                                    {irodoriStatus.installed ? t('tts.server.redownload', '再ダウンロード（更新）') : t('tts.server.download', 'ダウンロード')}
                                                </button>
                                                {irodoriStatus.download.phase === 'downloading' && (
                                                    <span className="text-xs text-fg-muted">
                                                        {irodoriStatus.download.totalBytes > 0
                                                            ? `${t('tts.server.downloading', '取得中')} ${Math.min(100, Math.round(irodoriStatus.download.downloadedBytes * 100 / irodoriStatus.download.totalBytes))}%`
                                                            : `${t('tts.server.downloading', '取得中')} ${formatMB(irodoriStatus.download.downloadedBytes)} MB`}
                                                    </span>
                                                )}
                                                {irodoriStatus.download.phase === 'extracting' && (
                                                    <span className="text-xs text-fg-muted">{t('tts.server.extracting', '展開中')}</span>
                                                )}
                                                {irodoriStatus.download.phase === 'error' && (
                                                    <span className="text-xs text-danger">
                                                        {t('tts.server.downloadFailed', 'ダウンロードに失敗しました。もう一度ダウンロードしてください')}{irodoriStatus.download.error ? `: ${irodoriStatus.download.error}` : ''}
                                                    </span>
                                                )}
                                            </div>
                                            {irodoriStatus.download.active && (
                                                <div className="h-1.5 w-full rounded bg-surface-2 overflow-hidden">
                                                    <div
                                                        className={irodoriStatus.download.totalBytes > 0 ? 'h-full bg-accent transition-all' : 'h-full w-1/3 bg-accent animate-pulse'}
                                                        style={irodoriStatus.download.totalBytes > 0 ? { width: `${Math.min(100, irodoriStatus.download.downloadedBytes * 100 / irodoriStatus.download.totalBytes)}%` } : undefined}
                                                    />
                                                </div>
                                            )}
                                            <div>
                                                <label className="block text-xs text-fg-muted mb-1">
                                                    {t('tts.server.dir', '保存場所')}
                                                </label>
                                                <div className={isWideScreen ? 'flex items-center gap-2' : 'flex flex-col gap-2'}>
                                                    <input
                                                        type="text"
                                                        value={irodoriDirInput ?? (config.irodoriServerDir || '')}
                                                        placeholder={irodoriStatus.dirDefault}
                                                        onChange={e => setIrodoriDirInput(e.target.value)}
                                                        disabled={irodoriBusy || irodoriStatus.running || irodoriStatus.download.active}
                                                        className="flex-1 w-full min-w-0 bg-surface border border-line-strong text-fg text-sm rounded px-3 py-2 outline-none focus:border-accent disabled:opacity-50"
                                                    />
                                                    <button
                                                        onClick={() => void handleIrodoriDirSave()}
                                                        disabled={irodoriDirInput === null || irodoriBusy || irodoriStatus.running || irodoriStatus.download.active}
                                                        className="shrink-0 px-3 py-2 text-sm border border-accent/60 text-accent hover:bg-accent-soft rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                    >
                                                        {t('tts.server.dirSave', '保存')}
                                                    </button>
                                                    <button
                                                        onClick={() => setIrodoriDirInput('')}
                                                        disabled={irodoriBusy || irodoriStatus.running || irodoriStatus.download.active}
                                                        className="shrink-0 px-3 py-2 text-sm border border-line-strong text-fg-muted hover:bg-surface-2 rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                    >
                                                        {t('tts.server.dirReset', '既定に戻す')}
                                                    </button>
                                                </div>
                                                <p className="mt-1 text-xs text-fg-muted">
                                                    {t('tts.server.dirHint', '空のときは既定の場所になります。いまの場所')}: {irodoriStatus.dir}
                                                </p>
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2">
                                                <button
                                                    onClick={() => void handleIrodoriStart()}
                                                    disabled={irodoriBusy || irodoriStarting || !irodoriStatus.installed || irodoriStatus.running || irodoriStatus.externalRunning || irodoriStatus.download.active}
                                                    className="flex items-center gap-1.5 px-3 py-2 text-sm bg-accent hover:brightness-110 text-on-accent rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                >
                                                    {irodoriStarting ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                                                    {t('tts.server.start', '起動')}
                                                </button>
                                                <button
                                                    onClick={() => void handleIrodoriStop()}
                                                    disabled={irodoriBusy || !irodoriStatus.running}
                                                    className="flex items-center gap-1.5 px-3 py-2 text-sm border border-danger text-danger hover:bg-danger/10 rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                >
                                                    <Square size={14} />
                                                    {t('tts.server.stop', '停止')}
                                                </button>
                                            </div>
                                            {irodoriStatus.installed && !irodoriStatus.prepared && (
                                                <p className="text-xs text-fg-muted">{t('tts.server.firstRunNotice', '初回は準備に時間がかかります（数GBの取得）')}</p>
                                            )}
                                            {irodoriStatus.externalRunning && (
                                                <p className="text-xs text-warn">{t('tts.server.externalNotice', 'AlSlime の外で起動しています。止めるときは手で終了してください')}</p>
                                            )}
                                            {irodoriStatus.os === 'linux' && (
                                                <p className="text-xs text-warn">{t('tts.server.linuxNotice', 'Linux では動作未確認です')}</p>
                                            )}
                                            {irodoriNotice && <p className="text-xs text-accent">{irodoriNotice}</p>}
                                            {!irodoriStatus.running && irodoriStatus.lastExit !== null && irodoriStatus.lastExit !== 0 && irodoriStatus.lastLog.length > 0 && (
                                                <div>
                                                    <button
                                                        onClick={() => setIsIrodoriLogOpen(prev => !prev)}
                                                        className="text-xs text-fg-muted underline"
                                                    >
                                                        {t('tts.server.log', '直近の出力')}（{t('tts.server.exitCode', '終了コード')} {irodoriStatus.lastExit}）
                                                    </button>
                                                    {isIrodoriLogOpen && (
                                                        <pre className="mt-1 max-h-40 overflow-auto text-xs bg-surface-2 rounded p-2 whitespace-pre-wrap">{irodoriStatus.lastLog.join('\n')}</pre>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                        )}

                        {/* 文体指示（読み上げへ感情を乗せる演技指示の ON/OFF）。刷新前と同じく接続設定のすぐ下に置く */}
                        <div className="border border-line-strong rounded-lg overflow-hidden">
                            <button
                                onClick={() => setIsEmojiStyleOpen(prev => !prev)}
                                className="w-full flex items-center gap-2 px-4 py-3 bg-surface hover:bg-surface text-sm font-medium text-accent transition-colors"
                            >
                                {isEmojiStyleOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                <Smile size={16} className="text-accent" />
                                {t('tts.emojiStyle.section', '文体指示（絵文字・タグによる感情表現）')}
                            </button>
                            {isEmojiStyleOpen && config && (
                                <div className="p-4 space-y-3">
                                    <ToggleSwitch
                                        checked={config.emojiStyleEnabled}
                                        onChange={value => void persistConfigPatch({ emojiStyleEnabled: value })}
                                        label={t('tts.emojiStyle.enabled', '読み上げ用の文体指示')}
                                        labelPosition="right"
                                        accent="orange"
                                    />
                                    <p className="text-xs text-fg-muted">
                                        {t('tts.emojiStyle.hint', '有効にすると、AIが読み上げ用の演技指示を文へ添えて応答し、読み上げ音声へ感情が乗ります。v4のモデルでは対応絵文字、v5のモデルでは演技指示のタグを使います。絵文字とタグは画面表示と画像生成では常に取り除かれ、音声生成にだけ使われます。変更は即時保存されます。')}
                                    </p>
                                </div>
                            )}
                        </div>

                        {/* エンジン管理セクション（P3#5: モデル選択・ロード／オフロード・プロファイル・再起動。要件8章）。
                            runtime系API 対応サーバー（燈版）と判定できたときだけセクションごと表示する。 */}
                        {isIrodori && engineSupported === true && (
                        <div className="border border-line-strong rounded-lg overflow-hidden">
                            <button
                                onClick={toggleEngineSection}
                                className="w-full flex items-center gap-2 px-4 py-3 bg-surface hover:bg-surface text-sm font-medium text-accent transition-colors"
                            >
                                {isEngineOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                <Cpu size={16} className="text-accent" />
                                {t('tts.engine.section', 'エンジン管理')}
                            </button>
                            {isEngineOpen && (
                                <div className="p-4 space-y-3">
                                    {engineBusy && engineModels.length === 0 && (
                                        <div className="flex items-center gap-2 text-xs text-fg-muted">
                                            <Loader2 size={14} className="animate-spin" />
                                            {t('tts.drawer.loading', '設定を読み込み中...')}
                                        </div>
                                    )}
                                    {engineModels.length > 0 && (
                                        <>
                                            {engineDownloadedCount !== null && (
                                                <p className="text-xs text-fg-muted">
                                                    {t('tts.engine.summary', 'ダウンロード済みのモデル')}: {engineDownloadedCount} / {engineModels.filter(m => !m.custom).length}
                                                    {engineCodec && !engineCodec.downloaded && (
                                                        <> ・ {t('tts.engine.codecLine', '音声変換部品（約430MB）')}: {t('tts.engine.stateNotDownloaded', '未ダウンロード')}</>
                                                    )}
                                                </p>
                                            )}
                                            <div className="flex flex-wrap items-center gap-2">
                                                <label className="text-xs text-fg-muted">
                                                    {t('tts.engine.model', 'モデル')}
                                                </label>
                                                <select
                                                    value={engineModelSel}
                                                    onChange={e => setEngineModelSel(e.target.value)}
                                                    className="min-w-0 max-w-full bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                                >
                                                    {engineModels.map(model => (
                                                        <option key={model.checkpoint} value={model.checkpoint}>{modelOptionLabel(model)}</option>
                                                    ))}
                                                </select>
                                                <button
                                                    onClick={() => void loadEngineInfo()}
                                                    disabled={engineBusy}
                                                    className="px-2 py-1 text-xs border border-line-strong rounded text-fg-muted hover:bg-surface-2 transition-colors disabled:opacity-50"
                                                >
                                                    {t('tts.voices.reload', '再読込')}
                                                </button>
                                            </div>
                                            {/* 選んだモデルが未ダウンロードなら、ロードの代わりにダウンロードを出す */}
                                            {!selectedModelDownloaded && (
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <button
                                                        onClick={() => void handleEngineModelDownload()}
                                                        disabled={engineBusy || downloadActive}
                                                        className="flex items-center gap-1.5 px-3 py-2 text-sm bg-accent hover:brightness-110 text-on-accent rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                    >
                                                        <Download size={14} />
                                                        {t('tts.engine.download', 'ダウンロード')}
                                                    </button>
                                                    {engineCodec && !engineCodec.downloaded && (
                                                        <span className="text-xs text-fg-muted">+ {t('tts.engine.codecLine', '音声変換部品（約430MB）')}</span>
                                                    )}
                                                </div>
                                            )}
                                            {/* ダウンロードの進み具合（進行中と、失敗の直後） */}
                                            {engineDownload && engineDownload.phase !== 'idle' && engineDownload.phase !== 'done' && (
                                                <div className="space-y-1">
                                                    <div className="flex flex-wrap items-center gap-2 text-xs">
                                                        {engineDownload.active && <Loader2 size={12} className="animate-spin text-accent" />}
                                                        <span className={engineDownload.phase === 'error' ? 'text-danger' : 'text-fg-muted'}>
                                                            {engineDownload.phase === 'error'
                                                                ? `${t('tts.engine.downloadFailed', 'ダウンロードに失敗しました')}${engineDownload.error ? `: ${engineDownload.error}` : ''}`
                                                                : engineDownload.phase === 'codec'
                                                                    ? t('tts.engine.downloadCodec', '音声変換部品（約430MB）を取得中')
                                                                    : typeof engineDownload.percent === 'number'
                                                                        ? `${t('tts.engine.downloading', 'ダウンロード中')} ${engineDownload.percent}%（${formatMB(engineDownload.downloaded_bytes)} / ${formatMB(engineDownload.total_bytes)} MB）`
                                                                        : `${t('tts.engine.downloading', 'ダウンロード中')}（${formatMB(engineDownload.downloaded_bytes)} MB ${t('tts.engine.downloadedBytes', '取得済み')}）`}
                                                        </span>
                                                        {engineDownload.checkpoint && (
                                                            <span className="text-xs text-fg-muted">{engineModels.find(m => m.checkpoint === engineDownload.checkpoint)?.name ?? engineDownload.checkpoint}</span>
                                                        )}
                                                    </div>
                                                    {engineDownload.active && (
                                                        <div className="h-1.5 w-full rounded bg-surface-2 overflow-hidden">
                                                            <div
                                                                className={typeof engineDownload.percent === 'number' ? 'h-full bg-accent transition-all' : 'h-full w-1/3 bg-accent animate-pulse'}
                                                                style={typeof engineDownload.percent === 'number' ? { width: `${Math.min(100, Math.max(0, engineDownload.percent))}%` } : undefined}
                                                            />
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                            <div className="flex flex-wrap items-center gap-2">
                                                <button
                                                    onClick={() => void handleEngineModelLoad()}
                                                    disabled={engineBusy || !engineModelSel || !selectedModelDownloaded}
                                                    className="flex items-center gap-1.5 px-3 py-2 text-sm bg-accent hover:brightness-110 text-on-accent rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                >
                                                    {engineBusy ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                                                    {t('tts.engine.load', '選択モデルをロード')}
                                                </button>
                                                <button
                                                    onClick={() => void handleEngineUnload()}
                                                    disabled={engineBusy}
                                                    className="px-3 py-2 text-sm border border-accent/60 text-accent hover:bg-accent-soft rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                >
                                                    {t('tts.engine.unload', 'オフロード')}
                                                </button>
                                                {selectedEngineModel && selectedEngineModel.downloaded === true && !selectedEngineModel.custom && (
                                                    <button
                                                        onClick={() => setDeleteModelTarget(selectedEngineModel)}
                                                        disabled={engineBusy || selectedModelInUse || downloadActive}
                                                        title={selectedModelInUse ? t('tts.engine.deleteBlocked', '先にオフロードしてください') : undefined}
                                                        className="flex items-center gap-1.5 px-3 py-2 text-sm border border-danger text-danger hover:bg-danger/10 rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                    >
                                                        <Trash2 size={14} />
                                                        {t('tts.engine.delete', '削除')}
                                                    </button>
                                                )}
                                                <span className="text-xs text-fg-muted">
                                                    {engineRuntime.loading
                                                        ? t('tts.connection.stateLoading', 'ロード中')
                                                        : engineRuntime.loaded
                                                            ? t('tts.connection.stateLoaded', 'ロード済み')
                                                            : t('tts.connection.stateUnloaded', '未ロード')}
                                                </span>
                                            </div>
                                            {selectedModelInUse && selectedEngineModel?.downloaded === true && !selectedEngineModel.custom && (
                                                <p className="text-xs text-fg-muted">{t('tts.engine.deleteBlocked', '先にオフロードしてください')}</p>
                                            )}
                                            <div className="flex flex-wrap items-center gap-2 border-t border-line-strong pt-3">
                                                <label className="text-xs text-fg-muted">
                                                    {t('tts.engine.profile', '動作モード')}
                                                </label>
                                                <select
                                                    value={engineProfileSel}
                                                    onChange={e => setEngineProfileSel(e.target.value)}
                                                    className="bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                                >
                                                    {(engineProfiles?.profiles ?? []).map(profile => (
                                                        <option key={profile.id} value={profile.id}>{t(`tts.engine.profileLabel.${profile.id}`, profile.label)}</option>
                                                    ))}
                                                </select>
                                                {/* 計算精度の切り替えに対応したサーバーのときだけ出す */}
                                                {(engineProfiles?.precisions.length ?? 0) > 0 && (
                                                    <>
                                                        <label className="text-xs text-fg-muted">
                                                            {t('tts.engine.precision', '計算精度')}
                                                        </label>
                                                        <select
                                                            value={enginePrecisionSel}
                                                            onChange={e => setEnginePrecisionSel(e.target.value)}
                                                            className="bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                                        >
                                                            {(engineProfiles?.precisions ?? []).map(precision => (
                                                                <option key={precision.id} value={precision.id}>{t(`tts.engine.precisionLabel.${precision.id}`, precision.label)}</option>
                                                            ))}
                                                        </select>
                                                    </>
                                                )}
                                                <button
                                                    onClick={() => void handleEngineProfileApply()}
                                                    disabled={engineBusy || !engineProfileSel}
                                                    className="px-3 py-2 text-sm bg-accent hover:brightness-110 text-on-accent rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                >
                                                    {t('tts.engine.applyProfile', '適用')}
                                                </button>
                                                {engineProfiles && (
                                                    <span className="text-xs text-fg-muted">
                                                        {t('tts.engine.activeProfile', '稼働中')}: {engineProfiles.activeProfile || t('tts.charAssign.voiceNone', '（未設定）')}
                                                        {engineProfiles.activePrecision && ` / ${engineProfiles.activePrecision}`}
                                                    </span>
                                                )}
                                            </div>
                                            {engineProfiles?.restartRequired && (
                                                <p className="text-xs text-warn">
                                                    {t('tts.engine.restartRequired', '設定の反映にはサーバーの再起動が必要です。')}
                                                </p>
                                            )}
                                            <div className="border-t border-line-strong pt-3">
                                                <button
                                                    onClick={() => setIsRestartConfirmOpen(true)}
                                                    disabled={engineBusy}
                                                    className="px-3 py-2 text-sm border border-danger text-danger hover:bg-danger/10 rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                >
                                                    {t('tts.engine.restart', 'サーバーを再起動')}
                                                </button>
                                            </div>
                                        </>
                                    )}
                                    {engineNotice && (
                                        <p className="text-xs text-accent">{engineNotice}</p>
                                    )}
                                </div>
                            )}
                        </div>
                        )}

                        </>)}

                        {part === 'voices' && (
                        /* ボイス管理セクション（P2#1: 一覧・試聴・削除・アップロード） */
                        <div className="border border-line-strong rounded-lg overflow-hidden">
                            <button
                                onClick={toggleVoicesSection}
                                className="w-full flex items-center gap-2 px-4 py-3 bg-surface hover:bg-surface text-sm font-medium text-accent transition-colors"
                            >
                                {isVoicesOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                <Mic size={16} className="text-accent" />
                                {t('tts.voices.section', 'ボイス登録・管理')}
                            </button>
                            {isVoicesOpen && (
                                <div className="p-4 space-y-4">
                                    {/* 直近の登録音声（登録直後に一覧から探さず試聴するための1件表示） */}
                                    <div className="space-y-1.5">
                                        <span className="block text-xs text-fg-muted">{t('tts.voices.recent', '直近の登録音声')}</span>
                                        {recentVoiceId ? (
                                            <div className="flex items-center gap-2 px-3 py-2 bg-surface border border-line-strong rounded">
                                                <span className="text-sm text-fg truncate">{recentVoiceId}</span>
                                                <button
                                                    onClick={() => void handlePreview(recentVoiceId)}
                                                    className="ml-auto shrink-0 flex items-center gap-1.5 px-2.5 py-1 text-xs text-accent hover:text-fg bg-accent-soft hover:bg-accent-soft border border-line-strong rounded transition-colors"
                                                    title={previewingId === recentVoiceId ? t('tts.button.stop', '停止') : t('tts.voices.preview', '試聴')}
                                                >
                                                    {previewingId === recentVoiceId ? <Square size={13} /> : <Play size={13} />}
                                                    <span>{previewingId === recentVoiceId ? t('tts.button.stop', '停止') : t('tts.voices.preview', '試聴')}</span>
                                                </button>
                                            </div>
                                        ) : (
                                            <p className="text-xs text-fg-muted px-1">{t('tts.voices.recentNone', 'なし')}</p>
                                        )}
                                    </div>
                                    <div className="space-y-1.5">
                                        {/* 見出し行＝開閉ボタン（既定は閉。数百件規模でも開くまで一覧を描画しない） */}
                                        <div className="flex items-center gap-2">
                                            <button
                                                onClick={() => setIsVoiceListOpen(prev => !prev)}
                                                className="flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg transition-colors"
                                            >
                                                {isVoiceListOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                                <span>{t('tts.voices.list', '登録Voice一覧')}</span>
                                                {voicesLoaded && (
                                                    <span className="text-fg-muted">({voices.length})</span>
                                                )}
                                            </button>
                                            <button
                                                onClick={() => void loadVoices()}
                                                disabled={voicesLoading}
                                                className="ml-auto px-2 py-1 text-xs border border-line-strong rounded text-fg-muted hover:bg-surface-2 transition-colors disabled:opacity-50"
                                            >
                                                {t('tts.voices.reload', '再読込')}
                                            </button>
                                        </div>
                                        {isVoiceListOpen && (() => {
                                            const query = voiceSearch.trim().toLowerCase();
                                            const filtered = query
                                                ? voices.filter(voice => voiceLabel(voice).toLowerCase().includes(query))
                                                : voices;
                                            return (
                                                <>
                                                    {/* 検索欄（Voice ID の部分一致・大文字小文字は区別しない） */}
                                                    <input
                                                        type="text"
                                                        value={voiceSearch}
                                                        onChange={e => setVoiceSearch(e.target.value)}
                                                        placeholder={t('tts.voices.searchPlaceholder', 'Voice IDで検索')}
                                                        className="w-full bg-surface border border-line-strong text-fg text-sm rounded px-3 py-1.5 outline-none focus:border-accent"
                                                    />
                                                    {voicesLoading ? (
                                                        <div className="flex items-center gap-2 text-xs text-fg-muted px-1 py-2">
                                                            <Loader2 size={14} className="animate-spin" />
                                                            {t('tts.voices.loading', '読込中...')}
                                                        </div>
                                                    ) : voices.length === 0 ? (
                                                        <p className="text-xs text-fg-muted px-1 py-2">
                                                            {t('tts.voices.empty', '登録Voiceがありません。Irodori-TTSへの接続と登録状況を確認してください。')}
                                                        </p>
                                                    ) : filtered.length === 0 ? (
                                                        <p className="text-xs text-fg-muted px-1 py-2">
                                                            {t('tts.voices.searchNoMatch', '検索に一致するVoiceがありません')}
                                                        </p>
                                                    ) : (
                                                        <>
                                                            {query && (
                                                                <p className="text-xs text-fg-muted px-1">
                                                                    {filtered.length} / {voices.length}
                                                                </p>
                                                            )}
                                                            {/* 10件分程度（1行約38px＋間隔）を上限に、超えた分は縦スクロール */}
                                                            <div className="max-h-[27.5rem] overflow-y-auto custom-scrollbar space-y-1.5 pr-1">
                                                                {filtered.map(voice => (
                                                                    <div key={voice.id} className="flex items-center gap-2 px-3 py-2 bg-surface border border-line-strong rounded">
                                                                        <span className="text-sm text-fg truncate">{voiceLabel(voice)}</span>
                                                                        <button
                                                                            onClick={() => void handlePreview(voice.id)}
                                                                            className="ml-auto shrink-0 flex items-center gap-1.5 px-2.5 py-1 text-xs text-accent hover:text-fg bg-accent-soft hover:bg-accent-soft border border-line-strong rounded transition-colors"
                                                                            title={previewingId === voice.id ? t('tts.button.stop', '停止') : t('tts.voices.preview', '試聴')}
                                                                        >
                                                                            {previewingId === voice.id ? <Square size={13} /> : <Play size={13} />}
                                                                            <span>{previewingId === voice.id ? t('tts.button.stop', '停止') : t('tts.voices.preview', '試聴')}</span>
                                                                        </button>
                                                                        {isIrodori && <button
                                                                            onClick={() => openDeleteConfirm(voice.id)}
                                                                            className="shrink-0 p-1.5 text-fg-muted hover:text-danger hover:bg-danger/10 rounded transition-colors"
                                                                            title={t('tts.voices.delete', '削除')}
                                                                        >
                                                                            <Trash2 size={13} />
                                                                        </button>}
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        </>
                                                    )}
                                                </>
                                            );
                                        })()}
                                    </div>
                                    {/* Latent生成エリア（P2#2: 要件5.2・設計04の2章。
                                        Latent登録対応（AlSlime対応フォーク版）サーバー接続時のみ表示する） */}
                                    {isIrodori && latentFeaturesAvailable && (
                                    <div className="border-t border-line-strong pt-3 space-y-2">
                                        <label className="block text-xs text-fg-muted">
                                            {t('tts.latent.section', 'Latent生成')}
                                        </label>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <input
                                                type="text"
                                                value={latentVoiceId}
                                                onChange={e => setLatentVoiceId(e.target.value)}
                                                placeholder={t('tts.voices.uploadIdPlaceholder', 'Voice ID（半角英数）')}
                                                className="w-44 bg-surface border border-line-strong text-fg text-sm rounded px-3 py-2 outline-none focus:border-accent"
                                            />
                                            <input
                                                type="text"
                                                value={latentDisplayName}
                                                onChange={e => setLatentDisplayName(e.target.value)}
                                                placeholder={t('tts.latent.displayNamePlaceholder', '表示名')}
                                                className="w-44 bg-surface border border-line-strong text-fg text-sm rounded px-3 py-2 outline-none focus:border-accent"
                                            />
                                            <label className="cursor-pointer max-w-[220px] truncate px-3 py-2 text-sm border border-accent/60 text-accent hover:bg-accent-soft rounded transition-colors">
                                                {latentAudioFile ? latentAudioFile.name : t('tts.voices.chooseFile', 'ファイルを選択')}
                                                <input
                                                    type="file"
                                                    accept=".wav,audio/wav"
                                                    onChange={e => setLatentAudio(e.target.files?.[0] ?? null)}
                                                    className="hidden"
                                                />
                                            </label>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                                            <span>{t('tts.latent.rangeStart', '開始秒')}</span>
                                            <input
                                                type="number"
                                                min={0}
                                                step={0.1}
                                                value={latentStart}
                                                onChange={e => setLatentStart(e.target.value)}
                                                className="w-20 bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                            />
                                            <span>{t('tts.latent.rangeEnd', '終了秒（空欄で末尾まで）')}</span>
                                            <input
                                                type="number"
                                                min={0}
                                                step={0.1}
                                                value={latentEnd}
                                                onChange={e => setLatentEnd(e.target.value)}
                                                className="w-20 bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                            />
                                            {latentRangeSeconds() !== null && (
                                                <span className="text-accent">
                                                    {t('tts.latent.rangeTotal', '合計')}: {latentRangeSeconds()!.toFixed(1)}{t('tts.latent.seconds', '秒')}
                                                </span>
                                            )}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                                            <span>{t('tts.latent.device', '変換デバイス')}</span>
                                            <select
                                                value={latentDevice}
                                                onChange={e => setLatentDevice(e.target.value)}
                                                className="bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                            >
                                                <option value="cpu">CPU</option>
                                            </select>
                                            <span>{t('tts.latent.precision', '変換精度')}</span>
                                            <select
                                                value={latentPrecision}
                                                onChange={e => setLatentPrecision(e.target.value)}
                                                className="bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                            >
                                                <option value="fp32">fp32</option>
                                            </select>
                                            <span>{t('tts.latent.normalizeDb', '音量正規化dB（空欄で無効）')}</span>
                                            <input
                                                type="number"
                                                step={0.5}
                                                value={latentNormDb}
                                                onChange={e => setLatentNormDb(e.target.value)}
                                                className="w-20 bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                            />
                                        </div>
                                        {droppedLatent === null ? (
                                            <div className="flex flex-wrap items-center gap-2">
                                                <button
                                                    onClick={() => void handleLatentGenerate('register')}
                                                    disabled={!latentVoiceId.trim() || !latentAudioFile || latentBusy}
                                                    className="flex items-center gap-1.5 px-3 py-2 text-sm bg-accent hover:brightness-110 text-on-accent rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                >
                                                    {latentBusy ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
                                                    {t('tts.latent.generateRegister', 'Latentを生成して登録')}
                                                </button>
                                                <button
                                                    onClick={() => void handleLatentGenerate('download')}
                                                    disabled={!latentAudioFile || latentBusy}
                                                    className="flex items-center gap-1.5 px-3 py-2 text-sm border border-accent/60 text-accent hover:bg-accent-soft rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                >
                                                    <Download size={14} />
                                                    {t('tts.latent.generateDownload', 'Latentを生成してダウンロード')}
                                                </button>
                                            </div>
                                        ) : (
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="text-xs text-accent">{droppedLatent.name}</span>
                                                <button
                                                    onClick={() => void handleLatentRegisterExisting()}
                                                    disabled={!latentVoiceId.trim() || latentBusy}
                                                    className="flex items-center gap-1.5 px-3 py-2 text-sm bg-accent hover:brightness-110 text-on-accent rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                                >
                                                    {latentBusy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                                                    {t('tts.latent.registerExisting', 'このLatentをVoice登録')}
                                                </button>
                                                <button
                                                    onClick={() => setDroppedLatent(null)}
                                                    disabled={latentBusy}
                                                    className="px-3 py-2 text-sm border border-line-strong text-fg-muted hover:bg-surface-2 rounded transition-colors disabled:opacity-50"
                                                >
                                                    {t('common.cancel', '取り消し')}
                                                </button>
                                            </div>
                                        )}
                                        <div
                                            onDragOver={e => { e.preventDefault(); setIsDragOver(true); }}
                                            onDragLeave={() => setIsDragOver(false)}
                                            onDrop={handleLatentDrop}
                                            className={`flex items-center justify-center h-16 border-2 border-dashed rounded text-xs transition-colors ${
                                                isDragOver
                                                    ? 'border-accent bg-accent-soft text-fg'
                                                    : 'border-line-strong text-fg-muted'
                                            }`}
                                        >
                                            {t('tts.latent.dropHint', '参照音声（.wav）または Latent ファイル（.pt、.pth）をドラッグ＆ドロップしてください。')}
                                        </div>
                                        <p className="text-xs text-fg-muted">
                                            {t('tts.latent.hint', 'Latent への変換には .wav 形式の参照音声を使用します。作成済みの Latent ファイル（.pt、.pth）は変換せずに登録します。')}
                                        </p>
                                    </div>
                                    )}

                                    {/* アップロード（Irodori-TTS だけ。フォーク版接続時はLatentも直接アップロード可能。位置はLatent生成の下） */}
                                    {isIrodori && (
                                    <div className="border-t border-line-strong pt-3 space-y-2">
                                        <label className="block text-xs text-fg-muted">
                                            {latentFeaturesAvailable
                                                ? t('tts.voices.uploadDirect', '参照音声・Latentの直接アップロード')
                                                : t('tts.voices.upload', '参照音声のアップロード')}
                                        </label>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <input
                                                type="text"
                                                value={uploadVoiceId}
                                                onChange={e => setUploadVoiceId(e.target.value)}
                                                placeholder={t('tts.voices.uploadIdPlaceholder', 'Voice ID（半角英数）')}
                                                className="w-44 bg-surface border border-line-strong text-fg text-sm rounded px-3 py-2 outline-none focus:border-accent"
                                            />
                                            <label className="cursor-pointer max-w-[220px] truncate px-3 py-2 text-sm border border-accent/60 text-accent hover:bg-accent-soft rounded transition-colors">
                                                {uploadFile ? uploadFile.name : t('tts.voices.chooseFile', 'ファイルを選択')}
                                                <input
                                                    type="file"
                                                    accept={latentFeaturesAvailable
                                                        ? '.wav,.flac,.mp3,.m4a,.ogg,.opus,.aac,.webm,.pt,.pth,audio/*'
                                                        : '.wav,.flac,.mp3,.m4a,.ogg,.opus,.aac,.webm,audio/*'}
                                                    onChange={e => setUploadFile(e.target.files?.[0] ?? null)}
                                                    className="hidden"
                                                />
                                            </label>
                                            <button
                                                onClick={() => void handleUpload()}
                                                disabled={!uploadVoiceId.trim() || !uploadFile || isUploading || unicodeIdBlocked(uploadVoiceId)}
                                                className="px-4 py-2 text-sm bg-accent hover:brightness-110 text-on-accent rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                            >
                                                {isUploading ? t('tts.voices.uploading', '登録中...') : t('tts.voices.register', '登録')}
                                            </button>
                                        </div>
                                        {unicodeIdBlocked(uploadVoiceId) && (
                                            <p className="text-xs text-warn">
                                                {t('tts.voices.serverAsciiIdOnly', '接続中のサーバーのVoice IDは英数字・ハイフン・アンダースコアのみ対応です。日本語のVoice IDにはAlSlime対応フォーク版のIrodori-TTS-Serverが必要です。')}
                                            </p>
                                        )}
                                        <p className="text-xs text-fg-muted">
                                            {latentFeaturesAvailable
                                                ? t('tts.voices.uploadHintDirect', '対応形式: wav / flac / mp3 / m4a / ogg / opus / aac / webm / pt / pth。参照音声は合計120秒まで（v4 Small・v5 Small）。')
                                                : t('tts.voices.uploadHint', '対応形式: wav / flac / mp3 / m4a / ogg / opus / aac / webm。参照音声は合計120秒まで（v4 Small・v5 Small）。')}
                                        </p>
                                    </div>
                                    )}
                                </div>
                            )}
                        </div>
                        )}

                        {/* 読み上げテスト（声のタブ）。文章は声の一覧の試聴にも使う */}
                        {part === 'voices' && (
                        <div className="border border-line-strong rounded-lg p-4 space-y-3">
                            <div className="flex items-center gap-2 text-sm font-medium text-accent">
                                <Play size={15} className="text-accent" />
                                {t('tts.test.section', '読み上げテスト')}
                                {/* 試聴ですぐ辞書の効きを確かめられるよう、読み上げテストの見出しに置く */}
                                <Button size="sm" className="ml-auto" onClick={() => setIsReadingDictionaryOpen(true)}>
                                    <BookA size={13} />
                                    {t('tts.dictionary.open', '読み仮名辞書')}
                                </Button>
                            </div>
                            <div>
                                <label className="block text-xs text-fg-muted mb-1" htmlFor="tts-test-text">
                                    {t('tts.test.text', 'テスト用テキスト')}
                                </label>
                                <textarea
                                    id="tts-test-text"
                                    value={effectivePreviewText}
                                    onChange={e => setPreviewText(e.target.value)}
                                    rows={4}
                                    className="w-full bg-surface border border-line-strong text-fg text-sm rounded px-3 py-2 outline-none focus:border-accent resize-y"
                                />
                            </div>
                            <div>
                                <label className="block text-xs text-fg-muted mb-1" htmlFor="tts-test-voice">
                                    {t('tts.test.voice', 'テストする音声')}
                                </label>
                                <select
                                    id="tts-test-voice"
                                    value={testTarget}
                                    onChange={e => setTestTarget(e.target.value)}
                                    onFocus={() => {
                                        if (!voicesLoaded && !voicesLoading) void loadVoices();
                                        // 紐づけは別の画面で変わるので、開くたびに読み直す
                                        void loadVoiceCharacters();
                                    }}
                                    className="w-full bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                >
                                    <option value="">{t('tts.test.selectVoice', '音声を選択')}</option>
                                    {voiceCharacters.length > 0 && (
                                        <optgroup label={t('tts.test.characterVoices', 'キャラの声')}>
                                            {voiceCharacters.map(c => (
                                                <option key={c.dirName} value={`${CHARACTER_TEST_PREFIX}${c.dirName}`}>{c.name}</option>
                                            ))}
                                        </optgroup>
                                    )}
                                    {voices.map(voice => (
                                        <option key={voice.id} value={voice.id}>{voiceLabel(voice)}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => void handleTestSynthesize()}
                                    disabled={!testBusy && (!effectivePreviewText.trim() || !testTarget)}
                                    className={`flex items-center gap-1.5 px-4 py-2 text-sm rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${testBusy
                                        ? 'bg-danger hover:brightness-110 text-on-accent'
                                        : 'bg-accent hover:brightness-110 text-on-accent'}`}
                                >
                                    {testBusy ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                                    {testBusy ? t('tts.test.cancel', 'キャンセル') : t('tts.test.run', 'テスト')}
                                </button>
                                <button
                                    onClick={handleTestReplay}
                                    disabled={!testAudioUrl || testBusy}
                                    className="flex items-center gap-1.5 px-3 py-2 text-sm border border-accent text-accent hover:bg-accent-soft rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    <Play size={14} />
                                    {t('tts.test.replay', '再生')}
                                </button>
                                {(testBusy || testElapsed > 0) && (
                                    <span className="text-xs text-fg-muted">{testElapsed.toFixed(1)}{t('tts.latent.seconds', '秒')}</span>
                                )}
                            </div>
                        </div>
                        )}

                        {part === 'settings' && (<>
                        {/* 読み上げ範囲・ナレーター設定（要件4章: 読み上げ対象の二択と、地の文の読み方） */}
                        <div className="border border-line-strong rounded-lg overflow-hidden">
                            <button
                                onClick={toggleNarratorSection}
                                className="w-full flex items-center gap-2 px-4 py-3 bg-surface hover:bg-surface text-sm font-medium text-accent transition-colors"
                            >
                                {isNarratorOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                <Mic size={16} className="text-accent" />
                                {t('tts.narrator.section', '読み上げ範囲・ナレーター設定')}
                            </button>
                            {isNarratorOpen && config && (
                                <div className="p-4 space-y-3">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <label className="text-xs text-fg-muted">
                                            {t('tts.readTarget.label', '読み上げ範囲')}
                                        </label>
                                        <select
                                            value={config.readTarget}
                                            onChange={e => void persistConfigPatch({ readTarget: e.target.value as TTSReadTarget })}
                                            className="bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                        >
                                            <option value="dialogue">{t('tts.readTarget.dialogue', 'セリフのみ')}</option>
                                            <option value="dialogueAndNarration">{t('tts.readTarget.dialogueAndNarration', 'セリフ＋地の文')}</option>
                                        </select>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <label className="text-xs text-fg-muted">
                                            {t('tts.responseFormat.label', '音声形式')}
                                        </label>
                                        <select
                                            value={config.responseFormat}
                                            onChange={e => void persistConfigPatch({ responseFormat: e.target.value as TTSResponseFormat })}
                                            className="bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                        >
                                            <option value="wav">wav</option>
                                            <option value="mp3">mp3</option>
                                        </select>
                                    </div>
                                    {isIrodori && (
                                    <p className="text-xs text-fg-muted">
                                        {t('tts.responseFormat.hint', 'mp3はIrodori-TTS-Server側にmp3エンコーダー（FFmpeg）が必要です。変更は以後の生成から適用されます。')}
                                    </p>
                                    )}
                                    {/* 生成のステップ数（Irodori-TTS）。入力確定（blur / Enter）で保存する。 */}
                                    {isIrodori && (<>
                                    <label className="flex items-center gap-2 text-xs text-fg-muted">
                                        {t('tts.numSteps.label', '生成のステップ数')}
                                        <input
                                            type="number"
                                            min={1}
                                            max={100}
                                            step={1}
                                            defaultValue={config.numSteps}
                                            key={`steps-${config.numSteps}`}
                                            onBlur={e => {
                                                const v = Number(e.target.value);
                                                if (Number.isInteger(v) && v >= 1 && v <= 100 && v !== config.numSteps) void persistConfigPatch({ numSteps: v });
                                            }}
                                            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                                            className="w-20 bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                        />
                                    </label>
                                    <p className="text-xs text-fg-muted">
                                        {t('tts.numSteps.hint', '1〜100で指定します（既定は40）。少ないほど生成が速く、GPUの負荷も下がりますが、音質は落ちます。変更は以後の生成から適用されます。')}
                                    </p>
                                    {modelInfo?.meanflow && (
                                        <p className="text-xs text-warn">
                                            {t('tts.numSteps.meanflowHint', '選択中の高速モデルではこの値を使わず、モデルの既定（4）で生成します。')}
                                        </p>
                                    )}
                                    </>)}
                                    {/* 間の設定: チャンク間の無音（結合と逐次再生で同じ値）と TURN 間の間（通し再生で待つ）。
                                        入力確定（blur / Enter）で保存する。 */}
                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                                        <label className="flex items-center gap-2 text-xs text-fg-muted">
                                            {t('tts.gap.chunkSilence', '発言の分け目の無音（秒）')}
                                            <input
                                                type="number"
                                                min={0}
                                                max={10}
                                                step={0.1}
                                                defaultValue={config.chunkSilenceSeconds}
                                                key={`chunk-${config.chunkSilenceSeconds}`}
                                                onBlur={e => {
                                                    const v = Number(e.target.value);
                                                    if (Number.isFinite(v) && v >= 0 && v !== config.chunkSilenceSeconds) void persistConfigPatch({ chunkSilenceSeconds: v });
                                                }}
                                                onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                                                className="w-20 bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                            />
                                        </label>
                                        <label className="flex items-center gap-2 text-xs text-fg-muted">
                                            {t('tts.gap.turnGap', '発言・応答間の無音（秒）')}
                                            <input
                                                type="number"
                                                min={0}
                                                max={10}
                                                step={0.1}
                                                defaultValue={config.turnGapSeconds}
                                                key={`turn-${config.turnGapSeconds}`}
                                                onBlur={e => {
                                                    const v = Number(e.target.value);
                                                    if (Number.isFinite(v) && v >= 0 && v !== config.turnGapSeconds) void persistConfigPatch({ turnGapSeconds: v });
                                                }}
                                                onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                                                className="w-20 bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                            />
                                        </label>
                                    </div>
                                    <p className="text-xs text-fg-muted">
                                        {t('tts.gap.hint', '「発言の分け目の無音」は、長い発言を分けて作った音声どうしの間の長さです。変更内容は、以後に生成する音声へ適用されます。「発言・応答間の無音」は、全体読み上げ、自動再生、自動継続における音声間の間隔です。変更内容は次回の再生から適用されます。')}
                                    </p>
                                    <ToggleSwitch
                                        checked={config.narratorEnabled}
                                        onChange={value => void persistConfigPatch({ narratorEnabled: value })}
                                        label={t('tts.narrator.enabled', '地の文ナレーター読み')}
                                        labelPosition="right"
                                        accent="orange"
                                    />
                                    <div className="flex flex-wrap items-center gap-2">
                                        <label className="text-xs text-fg-muted">
                                            {t('tts.narrator.voice', 'ナレーター用Voice')}
                                        </label>
                                        <select
                                            value={narratorVoiceIdOf(config)}
                                            onChange={e => void persistConfigPatch(narratorVoicePatch(config, e.target.value))}
                                            className="bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                        >
                                            <option value="">{t('tts.charAssign.voiceNone', '（未設定）')}</option>
                                            {/* 保存済みの Voice が一覧に無い（サーバーで消えた・未接続など）ときも、未設定に見えないよう選択肢に残す */}
                                            {narratorVoiceIdOf(config) && !voices.some(voice => voice.id === narratorVoiceIdOf(config)) && (
                                                <option value={narratorVoiceIdOf(config)}>
                                                    {t('tts.narrator.voiceNotInList', '{{name}}（Voice一覧に無い）').split('{{name}}').join(narratorVoiceIdOf(config))}
                                                </option>
                                            )}
                                            {voices.map(voice => (
                                                <option key={voice.id} value={voice.id}>{voiceLabel(voice)}</option>
                                            ))}
                                        </select>
                                    </div>
                                    <p className="text-xs text-fg-muted">
                                        {t('tts.narrator.hint', '読み上げ範囲が「セリフ＋地の文」の場合に、地の文へ使用する音声を設定します。この設定を有効にすると、地の文にはナレーター用の音声が使用されます。無効の場合、またはナレーター用の音声が未設定の場合は、その発言を行ったキャラクターの音声が使用されます。変更内容は自動的に保存されます。')}
                                    </p>
                                    <div className="border-t border-line-strong pt-3 space-y-2">
                                        <ToggleSwitch
                                            checked={config.autoAdvanceEnabled}
                                            onChange={value => void persistConfigPatch({ autoAdvanceEnabled: value })}
                                            label={t('tts.autoAdvance.label', '続きを自動再生')}
                                            labelPosition="right"
                                            accent="orange"
                                        />
                                        <p className="text-xs text-fg-muted">
                                            {t('tts.autoAdvance.hint', '全体読み上げの通し再生で、応答の区切りを超えて、生成済みの次の音声を続けて再生します。変更は即時保存されます。')}
                                        </p>
                                        <div className="pt-1 space-y-1">
                                            <div className="flex items-center justify-between">
                                                <label className="text-xs text-fg-muted">
                                                    {t('tts.volume.label', '再生音量')}
                                                </label>
                                                <span className="text-xs text-fg-muted">{Math.round(config.volume * 100)}%</span>
                                            </div>
                                            {/* ドラッグ中はローカル反映のみ、離した時（キー操作後含む）に保存する。 */}
                                            <input
                                                type="range"
                                                min={0}
                                                max={1}
                                                step={0.05}
                                                value={config.volume}
                                                onChange={e => { const volume = Number(e.target.value); setConfig(prev => (prev ? { ...prev, volume } : prev)); }}
                                                onPointerUp={e => void persistConfigPatch({ volume: Number((e.target as HTMLInputElement).value) })}
                                                onKeyUp={e => void persistConfigPatch({ volume: Number((e.target as HTMLInputElement).value) })}
                                                className="w-full accent-accent"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                        </>)}
                </div>

            {part === 'settings' && (
            <div className="mt-4">
                        <p className="text-xs text-fg-muted">{t('settings.media.characterVoices', '声の登録は「素材づくり」の声のタブ、キャラごとの声の紐づけはキャラのタブで行います')}</p>
            </div>
            )}
            <ConfirmDialog
                isOpen={deleteTarget !== null}
                title={t('tts.voices.deleteTitle', 'Voiceの削除')}
                message={`${t('tts.voices.deleteMessage', '次のVoiceを削除します。よろしいですか？')}\n${deleteTarget ?? ''}\n${deleteUsedBy === null
                    ? t('tts.voices.usageChecking', '使用状況を確認中...')
                    : deleteUsedBy.length > 0
                        ? `${t('tts.voices.usedBy', '使用中のキャラクター')}: ${deleteUsedBy.join('、')}`
                        : t('tts.voices.usedByNone', '使用中のキャラクターはいません')}`}
                onYes={() => void handleDelete()}
                onNo={() => setDeleteTarget(null)}
                onCancel={() => setDeleteTarget(null)}
                uiCatalog={uiCatalog}
            />
            {/* サーバー再起動の確認（要件12章: 再起動には確認操作を設ける） */}
            <ConfirmDialog
                isOpen={isRestartConfirmOpen}
                title={t('tts.engine.restartTitle', 'サーバーの再起動')}
                message={t('tts.engine.restartMessage', 'Irodori-TTS-Serverを再起動します。実行中の音声生成は中断されます。よろしいですか？')}
                onYes={() => void handleEngineRestart()}
                onNo={() => setIsRestartConfirmOpen(false)}
                onCancel={() => setIsRestartConfirmOpen(false)}
                uiCatalog={uiCatalog}
            />
            {/* モデルの削除の確認（保存場所から消える。容量も示す） */}
            <ConfirmDialog
                isOpen={deleteModelTarget !== null}
                title={t('tts.engine.deleteTitle', 'モデルの削除')}
                message={`${t('tts.engine.deleteMessage', '次のモデルを保存場所から削除します。よろしいですか？')}\n${deleteModelTarget?.name ?? ''}${typeof deleteModelTarget?.approx_size_gb === 'number'
                    ? `\n${t('tts.engine.deleteFrees', '空く容量')}: ${t('tts.engine.approxSize', '約')} ${deleteModelTarget.approx_size_gb} GB`
                    : ''}`}
                onYes={() => void handleEngineModelDelete()}
                onNo={() => setDeleteModelTarget(null)}
                onCancel={() => setDeleteModelTarget(null)}
                uiCatalog={uiCatalog}
            />
            <ReadingDictionaryModal
                open={isReadingDictionaryOpen}
                onClose={() => setIsReadingDictionaryOpen(false)}
                backendUrl={backendUrl}
                uiCatalog={uiCatalog}
            />
        </div>
    );
};
