// サインイン分類：AlSlime の画面からサインインできる CLI の状態と操作。
// 今は Muse Code だけが対象で、他の CLI は端末でサインインする。
// 下書きを持たない（押した時点で動く操作だけ）。
import React, { useEffect, useState } from 'react';
import { LogIn, LogOut } from 'lucide-react';
import { resolveMessage, type I18NCatalog } from '../../../api/i18n';
import { BACKEND_URL } from '../../../api/base-url';
import { fetchCLIStatus, signOutMuse, type AuthStatus, type CheckStatus } from '../../../api/system';
import { getGlobalSettings, updateGlobalSettings } from '../../../api/global-settings';
import { COMMON_I18N_KEYS, COMMON_TEXT_FALLBACK_JA, SETTINGS_I18N_KEYS, SETTINGS_TEXT_FALLBACK_JA } from '../../../constants/i18n';
import { Badge, Button, Modal, SettingRow, Toggle } from '../../ui';
import { MuseLoginModal } from '../../MuseLoginModal';
import { SettingsGroup } from './parts';

interface SignInSectionProps {
    uiCatalog: I18NCatalog | null;
}

/** Muse Code の起動可否と認証状態（cli-status の muse 行）。null は読み込み中・取得失敗 */
interface MuseSignInState {
    cli: CheckStatus;
    auth: AuthStatus | undefined;
}

export const SignInSection: React.FC<SignInSectionProps> = ({ uiCatalog }) => {
    const t = (key: string) => resolveMessage(uiCatalog, key, SETTINGS_TEXT_FALLBACK_JA[key] || COMMON_TEXT_FALLBACK_JA[key] || key);
    const [muse, setMuse] = useState<MuseSignInState | null>(null);
    const [loginOpen, setLoginOpen] = useState(false);
    const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
    const [signingOut, setSigningOut] = useState(false);
    const [signOutError, setSignOutError] = useState<string | null>(null);
    // Muse Code の Contributor Mode（null は読み込み中）。「AI と接続」と同じ設定を読み書きする
    const [contributorMode, setContributorMode] = useState<boolean | null>(null);
    const [contributorSaving, setContributorSaving] = useState(false);
    // Muse Code の応答をファイルで受け取るか（null は読み込み中）。「AI と接続」と同じ設定を読み書きする
    const [responseViaFile, setResponseViaFile] = useState<boolean | null>(null);
    const [responseModeSaving, setResponseModeSaving] = useState(false);

    const load = async () => {
        try {
            const res = await fetchCLIStatus(BACKEND_URL);
            const row = res.clis.find(c => c.id === 'muse');
            setMuse(row ? { cli: row.status, auth: row.authStatus } : { cli: 'unknown', auth: undefined });
        } catch {
            setMuse({ cli: 'unknown', auth: undefined });
        }
    };

    // 開いたときに一度だけ読む
    useEffect(() => {
        void load();
        getGlobalSettings(BACKEND_URL)
            .then(s => {
                setContributorMode(s.museContributorMode === true);
                setResponseViaFile(s.museResponseMode === 'file');
            })
            .catch(() => {
                setContributorMode(false);
                setResponseViaFile(false);
            });
    }, []);

    // この区画は下書きを持たないので、押した時点で保存する。失敗したら元へ戻す
    const handleContributorMode = async (on: boolean) => {
        const before = contributorMode;
        setContributorMode(on);
        setContributorSaving(true);
        try {
            await updateGlobalSettings(BACKEND_URL, { museContributorMode: on });
        } catch {
            setContributorMode(before);
        } finally {
            setContributorSaving(false);
        }
    };

    // 受け取り方も押した時点で保存する。失敗したら元へ戻す
    const handleResponseViaFile = async (on: boolean) => {
        const before = responseViaFile;
        setResponseViaFile(on);
        setResponseModeSaving(true);
        try {
            await updateGlobalSettings(BACKEND_URL, { museResponseMode: on ? 'file' : 'stdout' });
        } catch {
            setResponseViaFile(before);
        } finally {
            setResponseModeSaving(false);
        }
    };

    const cliReady = !!muse && muse.cli === 'ok';
    const signedIn = cliReady && muse?.auth === 'ok';

    // 見出しの横に出す状態の札（小さな説明文ではなく、ひと目で分かる印にする）
    const badge = (() => {
        if (!muse) return <Badge>{t(SETTINGS_I18N_KEYS.signInStatusLoading)}</Badge>;
        if (!cliReady) return <Badge tone="danger">{t(SETTINGS_I18N_KEYS.signInBadgeUnknown)}</Badge>;
        if (muse.auth === 'ok') return <Badge tone="ok">{t(SETTINGS_I18N_KEYS.signInBadgeSignedIn)}</Badge>;
        if (muse.auth === 'missing') return <Badge tone="warn">{t(SETTINGS_I18N_KEYS.signInBadgeNotSignedIn)}</Badge>;
        return <Badge>{t(SETTINGS_I18N_KEYS.signInBadgeUnknown)}</Badge>;
    })();

    const description = (() => {
        if (!muse) return undefined;
        if (!cliReady) return t(SETTINGS_I18N_KEYS.signInCliMissing);
        if (muse.auth === 'ok') return undefined;
        if (muse.auth === 'missing') return t(SETTINGS_I18N_KEYS.signInStatusMissing);
        return t(SETTINGS_I18N_KEYS.signInStatusUnknown);
    })();

    const handleSignOut = async () => {
        setSigningOut(true);
        setSignOutError(null);
        try {
            await signOutMuse(BACKEND_URL);
            setSignOutConfirmOpen(false);
            await load();
        } catch {
            setSignOutError(t(SETTINGS_I18N_KEYS.signInSignOutFailed));
        } finally {
            setSigningOut(false);
        }
    };

    return (
        <div className="space-y-6">
            <SettingsGroup title={t(SETTINGS_I18N_KEYS.signInTitle)} note={t(SETTINGS_I18N_KEYS.signInDescription)}>
                <SettingRow
                    title={(
                        <span className="inline-flex items-center gap-2">
                            {t(SETTINGS_I18N_KEYS.signInMuseLabel)}
                            {badge}
                        </span>
                    )}
                    description={description}
                    compactControl
                >
                    {/* サインイン済みならサインアウトだけ、そうでなければサインインだけを出す */}
                    {signedIn ? (
                        <Button size="sm" variant="secondary" onClick={() => setSignOutConfirmOpen(true)}>
                            <LogOut size={14} />
                            {t(SETTINGS_I18N_KEYS.signInSignOut)}
                        </Button>
                    ) : (
                        <Button size="sm" disabled={!cliReady} onClick={() => setLoginOpen(true)}>
                            <LogIn size={14} />
                            {t(SETTINGS_I18N_KEYS.signInButton)}
                        </Button>
                    )}
                </SettingRow>
                <SettingRow
                    title={t(SETTINGS_I18N_KEYS.museContributorModeLabel)}
                    description={t(SETTINGS_I18N_KEYS.museContributorModeDescription)}
                    compactControl
                >
                    <Toggle
                        checked={contributorMode === true}
                        disabled={contributorMode === null || contributorSaving}
                        onChange={(on) => void handleContributorMode(on)}
                    />
                </SettingRow>
                <SettingRow
                    title={t(SETTINGS_I18N_KEYS.museResponseViaFileLabel)}
                    description={t(SETTINGS_I18N_KEYS.museResponseViaFileDescription)}
                    compactControl
                >
                    <Toggle
                        checked={responseViaFile === true}
                        disabled={responseViaFile === null || responseModeSaving}
                        onChange={(on) => void handleResponseViaFile(on)}
                    />
                </SettingRow>
            </SettingsGroup>

            {/* サインインの小窓。表示のたびに作り直し、終わったら状態を読み直す */}
            {loginOpen && (
                <MuseLoginModal
                    onClose={() => setLoginOpen(false)}
                    backendUrl={BACKEND_URL}
                    uiCatalog={uiCatalog}
                    onDone={() => { void load(); }}
                />
            )}

            {/* サインアウトの確認 */}
            <Modal
                open={signOutConfirmOpen}
                onClose={() => { if (!signingOut) setSignOutConfirmOpen(false); }}
                title={t(SETTINGS_I18N_KEYS.signInSignOut)}
                size="sm"
                closeLabel={t(COMMON_I18N_KEYS.close)}
                footer={(
                    <div className="flex justify-end gap-2">
                        <Button size="sm" variant="ghost" disabled={signingOut} onClick={() => setSignOutConfirmOpen(false)}>
                            {t(COMMON_I18N_KEYS.cancel)}
                        </Button>
                        <Button size="sm" variant="danger" disabled={signingOut} onClick={() => void handleSignOut()}>
                            {t(SETTINGS_I18N_KEYS.signInSignOut)}
                        </Button>
                    </div>
                )}
            >
                <p className="text-sm text-fg">{t(SETTINGS_I18N_KEYS.signInSignOutConfirm)}</p>
                {signOutError && <p className="mt-2 text-sm text-danger">{signOutError}</p>}
            </Modal>
        </div>
    );
};
