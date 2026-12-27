/**
 * statusPanelMerge.ts - 状態パネルで変えたキャラクターの状態を、準備・調整の欄の内容へ足す
 *
 * 状態パネルは会話の設定を元に編集するため、結果をそのまま欄へ入れると欄の未反映の変更が消える。
 * 編集の前後で変わった値だけを取り出し、欄の内容へ重ねる。
 */

type Fields = Record<string, any>;

const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** before から after で変わった項目だけを current へ重ねる。merge に挙げた項目は中身ごとに重ねる */
const mergeFields = (before: Fields, after: Fields, current: Fields, merge: Record<string, (b: any, a: any, c: any) => any> = {}): Fields => {
    const out = { ...current };
    for (const [key, value] of Object.entries(after)) {
        if (isSame(before[key], value)) continue;
        out[key] = merge[key] && current[key] ? merge[key](before[key], value, current[key]) : value;
    }
    return out;
};

/** 識別子で並びの要素を突き合わせて重ねる。欄で外された要素は戻さない */
const mergeList = (idKey: string, merge?: Record<string, (b: any, a: any, c: any) => any>) => (before: Fields[] | undefined, after: Fields[], current: Fields[]): Fields[] => {
    const find = (list: Fields[] | undefined, id: unknown) => list?.find(item => item[idKey] === id);
    const out = current.map(item => {
        const next = find(after, item[idKey]);
        return next ? mergeFields(find(before, item[idKey]) ?? {}, next, item, merge) : item;
    });
    return [...out, ...after.filter(item => !find(before, item[idKey]) && !find(current, item[idKey]))];
};

const mergeDetail = (before: Fields, after: Fields, current: Fields) => mergeFields(before, after, current, {
    parameterGroups: mergeList('id', { values: (b, a, c) => mergeFields(b ?? {}, a, c) }),
    correlations: mergeList('targetId'),
});

/** before は編集前の会話の設定、after は状態パネルの編集結果、current は準備・調整の欄の今の内容 */
export const mergeStatusPanelDetails = (before: Fields | null | undefined, after: Fields, current: Fields | null | undefined): Fields => {
    const out: Fields = { ...(current ?? {}) };
    for (const [charPath, detail] of Object.entries(after)) {
        const previous = before?.[charPath];
        if (isSame(previous, detail)) continue;
        if (out[charPath]) {
            out[charPath] = mergeDetail(previous ?? {}, detail, out[charPath]);
        } else if (!previous) {
            out[charPath] = detail;
        }
    }
    return out;
};
