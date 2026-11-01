/**
 * muse.ts - Muse Code の推論の深さ（--effort）
 *
 * Claude の effort と同じ扱い。空は CLI 既定に任せる。
 * 選べる段階はモデルごとに本体のモデル一覧で決まり、サーバーが Model.efforts で配る（画面に段階を書き並べない）。
 * 本体の一覧は低い段階から並ぶ。
 */

/** 推論の深さ。空は CLI 既定 */
export type MuseEffort = string;

/** 形（前後の空白・大文字小文字）だけを整える。段階での検証は送信のときにサーバーが行う */
export const cleanMuseEffort = (value: unknown): MuseEffort => (
    typeof value === 'string' ? value.trim().toLowerCase() : ''
);

/** モデルで選べる段階（サーバー正本）。分からなければ空 */
export const museEffortsOf = (model: { efforts?: string[] } | undefined): string[] => model?.efforts ?? [];

/** 選択肢の並び。先頭に CLI 既定（空）を置く */
export const museEffortOptions = (efforts: readonly string[]): MuseEffort[] => ['', ...efforts];

/** 値を、そのモデルで選べる段階に収める。段階に無い値・段階が分からないときは空（CLI 既定） */
export const normalizeMuseEffort = (value: unknown, efforts: readonly string[]): MuseEffort => {
    const cleaned = cleanMuseEffort(value);
    return efforts.includes(cleaned) ? cleaned : '';
};

/** 別モデル再生成で使う深さ。CLI 既定（空）は使わず、段階に無いときは一番低い段階（先頭）にする */
export const normalizeRegenerateMuseEffort = (value: unknown, efforts: readonly string[]): MuseEffort => {
    const cleaned = cleanMuseEffort(value);
    return efforts.includes(cleaned) ? cleaned : (efforts[0] ?? '');
};
