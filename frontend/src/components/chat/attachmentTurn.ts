/**
 * attachmentTurn.ts - 生成した画像を、応答のどのバブルに付けるかを決める
 *
 * 応答を作り直しても前の画像の記録は残るため、前の応答の画像を新しい応答へ付けないようここで見分ける。
 * 縮小画像と背景画像の両方が使う。
 */
import type { ImageAttachment } from '../../api/comfyui';

export interface AttachmentTurn {
    turnId?: string | null;
    index: number;
}

/** 決まったバブルの index を返す。'last' は末尾に付ける、null は今の応答の画像ではないので出さない */
export const resolveAttachmentTurn = (
    att: Pick<ImageAttachment, 'turnId' | 'turnIndex' | 'createdAt'>,
    turns: AttachmentTurn[],
    responseTimestamp?: string,
): number | 'last' | null => {
    // 画像にも応答にもバブルの番号があれば、番号が同じものだけに付ける
    if (att.turnId && turns.some(turn => turn.turnId)) {
        return turns.find(turn => turn.turnId === att.turnId)?.index ?? null;
    }
    // 番号で見分けられないものは、応答より前に作られた画像を除く
    const created = Date.parse(att.createdAt ?? '');
    const responded = Date.parse(responseTimestamp ?? '');
    if (created < responded) return null;
    if (typeof att.turnIndex === 'number' && turns.some(turn => turn.index === att.turnIndex)) return att.turnIndex;
    return 'last';
};
