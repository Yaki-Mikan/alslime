package coreapi

// MuseUsage は Muse Code の利用状況（送信のたびに本体が返す使用率）の境界 DTO。
//
// Muse Code には利用状況だけを問い合わせる手段が無いため、core 側のエンジンが送信結果から
// 拾って公開側（CoreDeps.RecordMuseUsage）へ渡し、公開側が保存して画面へ出す。
// 使用率は百分率（100 を超えることがある）。時刻はミリ秒の UNIX 時刻。
type MuseUsage struct {
	WindowUsedPercent float64 `json:"windowUsedPercent"`
	WindowResetsAtMs  int64   `json:"windowResetsAtMs"`
	WeeklyUsedPercent float64 `json:"weeklyUsedPercent"`
	WeeklyResetsAtMs  int64   `json:"weeklyResetsAtMs"`
	ObservedAtMs      int64   `json:"observedAtMs"`
}
