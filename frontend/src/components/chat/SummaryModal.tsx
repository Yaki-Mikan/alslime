import React, { useState } from 'react';
import type { ConversationSummary } from '../../api/summary';
import { Button, Modal, TextArea } from '../ui';
import { CHAT_VIEW_I18N_KEYS, COMMON_I18N_KEYS } from '../../constants/i18n';

interface SummaryModalProps {
    summary: ConversationSummary;
    /** 送信や要約の途中は書き直しと取り消しを止める */
    busy: boolean;
    onClose: () => void;
    /** 書き直しの保存。成功したら true */
    onSave: (content: string) => Promise<boolean>;
    onUndo: () => void;
    t: (key: string) => string;
}

/** 要約文を読む・書き直す・取り消す窓。 */
export const SummaryModal: React.FC<SummaryModalProps> = ({ summary, busy, onClose, onSave, onUndo, t }) => {
    const [draft, setDraft] = useState(summary.content);
    const [saving, setSaving] = useState(false);

    const save = async () => {
        setSaving(true);
        try {
            if (await onSave(draft)) onClose();
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            open
            onClose={onClose}
            size="lg"
            closeOnOverlay={false}
            title={t(CHAT_VIEW_I18N_KEYS.summaryViewTitle)}
            closeLabel={t(COMMON_I18N_KEYS.close)}
            footer={(
                <>
                    <Button variant="ghost" className="mr-auto" disabled={busy || saving} onClick={onUndo}>
                        {t(CHAT_VIEW_I18N_KEYS.summaryUndo)}
                    </Button>
                    <Button variant="ghost" onClick={onClose}>{t(COMMON_I18N_KEYS.cancel)}</Button>
                    <Button
                        variant="primary"
                        disabled={busy || saving || !draft.trim() || draft === summary.content}
                        onClick={() => void save()}
                    >
                        {t(COMMON_I18N_KEYS.save)}
                    </Button>
                </>
            )}
        >
            <div className="p-5 space-y-3">
                <p className="text-xs text-fg-muted">{t(CHAT_VIEW_I18N_KEYS.summaryViewNote)}</p>
                <TextArea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    rows={16}
                    aria-label={t(CHAT_VIEW_I18N_KEYS.summaryViewTitle)}
                />
            </div>
        </Modal>
    );
};
