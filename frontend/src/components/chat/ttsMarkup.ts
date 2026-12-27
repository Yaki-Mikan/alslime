// Irodori-TTS v5 用のタグ（読み上げの演技指示）を、表示用の文字列から取り除く。
//
// 規則は Go 側（alslime-core/emojistyle の StripTags）と同じにする。両方に同じ例の
// テストを置いて、ずれを防いでいる。

// 角括弧の演技指示。括弧の中が英小文字で始まり、半角の英字・空白・「,」「-」「'」だけで
// できているものに限る。日本語の入った角括弧や、大文字で始まる角括弧
// （[CurrentDateTime] などのシステムの印）は本文として残す。
const FREE_FORM_TAG = /\[[a-z][A-Za-z ,'-]*\]/g;

// stripTTSTags は範囲を囲むタグ（<名前> と </名前>）と角括弧の演技指示を取り除く。
// タグで囲まれた本文は残す。tags は範囲を囲むタグの名前の一覧で、空なら何も取り除かない
// （一覧は読み上げの機能が使えるときだけ取得するため、使えない利用者の本文には触れない）。
export const stripTTSTags = (text: string, tags: string[]): string => {
    if (!tags.length || !text) return text;
    let out = text;
    for (const name of tags) {
        out = out.split(`<${name}>`).join('').split(`</${name}>`).join('');
    }
    return out.replace(FREE_FORM_TAG, '');
};
