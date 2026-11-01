import axios from '../lib/axios';
import type { ModelProvider } from '../constants/providers';

export type CheckStatus = 'ok' | 'warning' | 'error' | 'disabled' | 'unknown';

export interface CheckResult {
    id: string;
    status: CheckStatus;
    messageKey?: string;
    details?: Record<string, unknown>;
}

// EntitlementState は支援トークンの検証状態（backend coreapi.TokenState と対応）。
export type EntitlementState = 'none' | 'valid' | 'grace' | 'expired' | 'invalid';

// EntitlementStatus は支援状態のスナップショット。tier 等は valid / grace のときのみ。
// 表示専用で、最終判定は backend gate（features）が担う。
export interface EntitlementStatus {
    state: EntitlementState;
    tier?: string;
    channel?: string;
    expiresAt?: number;
    graceUntil?: number;
}

export interface HealthResponse {
    status: CheckStatus;
    version: string;
    buildMode: string;
    os: string;
    arch: string;
    workspaceRoot: string;
    host: string;
    port: number;
    features: Record<string, boolean>;
    entitlement: EntitlementStatus;
    checks: CheckResult[];
}

export interface FileCheckResult {
    locationId: string;
    path: string;
    status: CheckStatus;
    messageKey?: string;
}

export interface ConfigCheckResult {
    status: CheckStatus;
    files: FileCheckResult[];
}

// AuthStatus は CLI の認証状態。ok/missing/unknown の 3 値。
// missing は未認証（loginRequired 案内対象）、unknown は判定不能
// （Windows の Antigravity=OS 資格ストア等）。
export type AuthStatus = 'ok' | 'missing' | 'unknown';

export interface CLIStatusItem {
    id: string;
    label: string;
    // あれば表示言語の名前を引く文言キー（label はキーが引けないときの予備）
    labelKey?: string;
    status: CheckStatus;
    messageKey: string;
    command: string;
    // 認証の段階を持たない行（API）には無い
    authStatus?: AuthStatus;
    authMessageKey?: string;
    details?: Record<string, unknown>;
}

export interface CLIStatusResponse {
    status: CheckStatus;
    clis: CLIStatusItem[];
}

export interface CacheStatus {
    status: CheckStatus;
    messageKey: string;
    path: string;
    exists: boolean;
    fileCount: number;
    dirCount: number;
    sizeBytes: number;
}

export interface BackupInfo {
    name: string;
    path: string;
    sizeBytes: number;
    createdAt: string;
}

export interface BackupListResult {
    status: CheckStatus;
    messageKey: string;
    backups: BackupInfo[];
}

export interface DiagnosticsResponse {
    status: CheckStatus;
    health: HealthResponse;
    configCheck: ConfigCheckResult;
    cliStatus: CLIStatusResponse;
    cache: CacheStatus;
    backups: BackupListResult;
}

// AI 利用状況（GET /api/system/ai-usage）。取れた CLI の分だけが providers に入る。
export type AIUsageProvider = ModelProvider;
export type AIUsageWindowKind = '5h' | 'weekly';
// Antigravity は gemini / claude_gpt / argon / other、Claude は all（全モデル共通）/ model（モデル専用）。
export type AIUsageGroupKind = 'gemini' | 'claude_gpt' | 'argon' | 'other' | 'all' | 'model';

export interface AIUsageWindow {
    window: AIUsageWindowKind;
    /** 残りの割合（0〜1） */
    remaining: number;
    /** 全部回復する日時（UTC の RFC3339）。読めなかったときは無い */
    resetsAt?: string;
}

export interface AIUsageGroup {
    kind: AIUsageGroupKind;
    label: string;
    windows: AIUsageWindow[];
}

export interface AIUsageProviderResult {
    provider: AIUsageProvider;
    groups: AIUsageGroup[];
}

export interface AIUsageResult {
    providers: AIUsageProviderResult[];
}

export const fetchAIUsage = async (backendUrl: string): Promise<AIUsageResult> => {
    const response = await axios.get(`${backendUrl}/api/system/ai-usage`);
    return response.data;
};

// Muse Code のサインイン。本体を AlSlime の裏で起動し、開くページと確認コードを返す。
// サーバーは進行を 1 件だけ持ち、開始のたびに要求 ID を払い出す（進行中なら止めて始め直す）。
// 取り消しは要求 ID が一致するときだけ効く。
export type MuseLoginStatus = 'idle' | 'waiting' | 'done' | 'failed';

export interface MuseLoginState {
    /** 開始のたびに変わる要求 ID */
    id?: string;
    status: MuseLoginStatus;
    url?: string;
    code?: string;
    message?: string;
}

export const startMuseLogin = async (backendUrl: string): Promise<MuseLoginState> => {
    const response = await axios.post(`${backendUrl}/api/system/muse-login`);
    return response.data;
};

export const fetchMuseLoginStatus = async (backendUrl: string): Promise<MuseLoginState> => {
    const response = await axios.get(`${backendUrl}/api/system/muse-login`);
    return response.data;
};

export const cancelMuseLogin = async (backendUrl: string, id: string): Promise<MuseLoginState> => {
    const response = await axios.delete(`${backendUrl}/api/system/muse-login`, { params: { id } });
    return response.data;
};

// CLI の状態一覧（GET /api/system/cli-status）。設定画面のサインイン欄が Muse Code の認証状態を読むのに使う。
export const fetchCLIStatus = async (backendUrl: string): Promise<CLIStatusResponse> => {
    const response = await axios.get(`${backendUrl}/api/system/cli-status`);
    return response.data;
};

// Muse Code からサインアウトする（DELETE /api/system/muse-auth）。認証ファイルを消す。
export const signOutMuse = async (backendUrl: string): Promise<void> => {
    await axios.delete(`${backendUrl}/api/system/muse-auth`);
};

export const fetchSystemDiagnostics = async (backendUrl: string): Promise<DiagnosticsResponse> => {
    const response = await axios.get(`${backendUrl}/api/system/diagnostics`);
    return response.data;
};

export const fetchSystemHealth = async (backendUrl: string): Promise<HealthResponse> => {
    const response = await axios.get(`${backendUrl}/api/system/health`);
    return response.data;
};

export const scanSystemConfig = async (backendUrl: string): Promise<ConfigCheckResult> => {
    const response = await axios.post(`${backendUrl}/api/system/config-check`);
    return response.data;
};
