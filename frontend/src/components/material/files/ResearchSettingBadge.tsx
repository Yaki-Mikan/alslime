import type { ResearchMemoEntry } from '../../../api/config-gen';
import { CONFIG_GEN_I18N_KEYS } from '../../../constants/i18n';
import { Badge } from '../../ui';

/** 色と文言の両方で設定の存在を示す。取得できなかった状態を未作成と混同しない。 */
export function ResearchSettingBadge({ memo, t }: { memo: ResearchMemoEntry; t: (key: string) => string }) {
    const created = memo.settingStatus === 'created';
    const missing = memo.settingStatus === 'missing';
    return <Badge tone={created ? 'ok' : missing ? 'warn' : 'default'}>{t(created ? CONFIG_GEN_I18N_KEYS.settingCreated : missing ? CONFIG_GEN_I18N_KEYS.settingMissing : CONFIG_GEN_I18N_KEYS.settingUnknown)}</Badge>;
}
