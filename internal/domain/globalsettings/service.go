// Package globalsettings は グローバル設定のユースケースを担う service 層。
//
// 現行 Node 版 /api/settings/global のうち、永続化（取得・部分更新）を移植する。
//
// 注意（今回の移植方針）:
// 現行は POST 時に antigravityDirectConnection / antigravityStreamOutput を読んで
// Antigravity エージェントのモードをランタイム切替する副作用を持つ。
// Go版では Antigravity エージェント実装が未着手のため、この副作用は「保留」する。
// 値はファイルへ永続化されるので、Antigravity 移植時にその値を読んで反映する分担とする。
package globalsettings

import "alslime/internal/storage/globalsettings"

// Service はグローバル設定のユースケースを提供する。
type Service struct {
	store *globalsettings.Store
}

// New は Service を生成する。
func New(store *globalsettings.Store) *Service {
	return &Service{store: store}
}

// Get は現在のグローバル設定を返す。未作成なら空マップ。
func (s *Service) Get() (map[string]any, error) {
	return s.store.Load()
}

// Update は patch を部分マージして保存し、保存後の全体を返す。
//
// Antigravity モード切替の副作用は本移植段階では持たない（パッケージ doc 参照）。
// 値の永続化のみ行う。
func (s *Service) Update(patch map[string]any) (map[string]any, error) {
	return s.store.Merge(patch)
}

// MuseContributorModeKey は Muse Code の Contributor Mode の ON/OFF を持つグローバル設定のキー。
const MuseContributorModeKey = "museContributorMode"

// MuseContributorMode は Muse Code の Contributor Mode を ON にするかを返す。
// 設定が無い・真偽値でない・読めないときは OFF（既定）。送った内容の学習利用に関わるため、
// 分からないときは ON に倒さない。
func (s *Service) MuseContributorMode() bool {
	settings, err := s.Get()
	if err != nil {
		return false
	}
	on, _ := settings[MuseContributorModeKey].(bool)
	return on
}

// MuseResponseModeKey は Muse Code の応答の受け取り方式を持つグローバル設定のキー。
// "file" のときだけ応答本文をファイルに書かせて受け取る。それ以外は標準出力で受け取る（既定）。
const MuseResponseModeKey = "museResponseMode"

// museResponseModeFile は応答本文をファイルに書かせて受け取る方式の値。
const museResponseModeFile = "file"

// MuseResponseViaFile は Muse Code の応答をファイル出力で受け取るかを返す。
// 設定が無い・"file" 以外・読めないときは偽（標準出力。既定）。
func (s *Service) MuseResponseViaFile() bool {
	settings, err := s.Get()
	if err != nil {
		return false
	}
	mode, _ := settings[MuseResponseModeKey].(string)
	return mode == museResponseModeFile
}

// AntigravityReadMethodKey は Antigravity へ設定を渡すときの読み込みツールの方式を持つ
// グローバル設定のキー。
const AntigravityReadMethodKey = "antigravityReadMethod"

// AntigravityReadMethod は設定された方式の名前を返す。設定が無い・読めないときは空（既定）。
// 名前の解釈は使う側が行い、知らない名前は既定として扱う。
func (s *Service) AntigravityReadMethod() string {
	settings, err := s.Get()
	if err != nil {
		return ""
	}
	method, _ := settings[AntigravityReadMethodKey].(string)
	return method
}
