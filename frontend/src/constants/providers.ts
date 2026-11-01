/**
 * providers.ts - 画面に出す AI（プロバイダ）の一覧と表示名の正本
 *
 * 一覧と表示名は画面ごとに書かず、ここから引く。新しい AI を足すときはここだけを変える。
 * CLI で動かす AI の名前は製品名なので訳さない。API（OpenAI 互換）の名前は製品名ではないので、
 * 表示言語の文言表から引く。
 */
import { resolveMessage, type I18NCatalog } from '../api/i18n';
import { CHAT_INPUT_I18N_KEYS, CHAT_INPUT_TEXT_FALLBACK_JA, SETTINGS_I18N_KEYS } from './i18n';

/**
 * AI の識別名の正本で、画面に並べる順。会話の入力欄・再生成・設定画面のすべてで同じ並びにする。
 * 識別名の型（ModelProvider）もここから作る（型に識別名を書き並べない）。
 */
export const MODEL_PROVIDERS = ['antigravity', 'claude', 'muse', 'gemini', 'openai_compat'] as const;

export type ModelProvider = (typeof MODEL_PROVIDERS)[number];

/** 値が AI の識別名か */
export const isModelProvider = (value: unknown): value is ModelProvider => (
    typeof value === 'string' && (MODEL_PROVIDERS as readonly string[]).includes(value)
);

/** 実行ファイルを持つ AI（設定自動生成・一時キャラクター・CLI パスの対象） */
export const CLI_PROVIDERS: ModelProvider[] = ['antigravity', 'claude', 'muse', 'gemini'];

export type CLIProvider = (typeof CLI_PROVIDERS)[number];

// CLI で動かす AI の表示名。会話の入力欄の「使う AI」と同じ表記にする（値は識別名のまま）
export const CLI_PROVIDER_LABELS: Partial<Record<ModelProvider, string>> = {
    antigravity: 'Antigravity',
    claude: 'Claude',
    muse: 'Muse Code',
    gemini: 'Gemini',
};

/**
 * AI ごとの値の表を、正本の並びから作る（欄を AI ごとに書き並べない）。
 * 例：providerRecord(MODEL_PROVIDERS, () => '') → { antigravity: '', claude: '', ... }
 */
export const providerRecord = <K extends string, V>(providers: readonly K[], value: (provider: K) => V): Record<K, V> => (
    Object.fromEntries(providers.map(p => [p, value(p)])) as Record<K, V>
);

/**
 * 設定「CLI 実行ファイルパス」の行の名前（文言キー）。
 * Muse Code だけはインストール先のフォルダーを入れる（本体の名前が更新で変わるため）。
 */
export const CLI_PATH_LABEL_KEYS: Partial<Record<ModelProvider, string>> = {
    antigravity: SETTINGS_I18N_KEYS.cliPathsAntigravityLabel,
    claude: SETTINGS_I18N_KEYS.cliPathsClaudeLabel,
    muse: SETTINGS_I18N_KEYS.cliPathsMuseLabel,
    gemini: SETTINGS_I18N_KEYS.cliPathsGeminiLabel,
};

/** 表示名が無い識別名は、そのまま返す */
export const cliProviderLabel = (provider: ModelProvider): string => CLI_PROVIDER_LABELS[provider] ?? provider;

/** API（OpenAI互換）の表示名。製品名ではないので、表示言語の文言表から引く */
export const openAICompatLabel = (catalog: I18NCatalog | null): string => resolveMessage(
    catalog,
    CHAT_INPUT_I18N_KEYS.providerOpenAICompat,
    CHAT_INPUT_TEXT_FALLBACK_JA[CHAT_INPUT_I18N_KEYS.providerOpenAICompat],
);

/** どの AI でも使える表示名。API は文言表、それ以外は製品名 */
export const providerLabel = (provider: ModelProvider, catalog: I18NCatalog | null): string => (
    provider === 'openai_compat' ? openAICompatLabel(catalog) : cliProviderLabel(provider)
);

/** 選択肢の並び（値と表示名）。filter で絞れる */
export const providerOptions = (
    catalog: I18NCatalog | null,
    filter?: (provider: ModelProvider) => boolean,
): { value: ModelProvider; label: string }[] => (
    MODEL_PROVIDERS
        .filter(p => (filter ? filter(p) : true))
        .map(p => ({ value: p, label: providerLabel(p, catalog) }))
);
