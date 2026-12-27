/**
 * 画像生成 API サービスの使用モデルの変更通知。
 *
 * 設定画面で使用モデルを切り替えたときに、開いているチャット画面が保持済みの AI 分析結果の
 * 有無を取り直すためのアプリ内イベント（保持はモデルの世代ごとに分かれている）。
 */

export const IMAGE_MODEL_CHANGED_EVENT = 'alslime:image-model-changed';

/** 使用モデルの変更を全画面へ通知する。 */
export function notifyImageModelChanged(): void {
    window.dispatchEvent(new Event(IMAGE_MODEL_CHANGED_EVENT));
}
