// Package process は AI プロセスの同時実行数を 2 軸（全体 + 種別）で制御する。
//
// 現行 Node 版 ai-process-manager.ts の移植。全体の同時実行上限と、種別
// （gemini / claude / antigravity）ごとの上限の 2 軸でスロットを管理する。
// すべての AI 要求（チャット・再生成等）はこのマネージャでスロットを確保してから起動する。
//
// 種別の正本は domain/models.Kind。本パッケージは models.Kind を受け取る側に徹し、
// modelId からの種別判定（KindOf）は呼び出し側（API / service）が行う。
package process

import (
	"sync"

	"alslime/internal/domain/models"
)

// Limits は同時実行数の上限。global と各種別。
// TTS（外部サーバー送信）・ComfyUI（画像生成の投入と完了待ち）・画像 API サービス
// （外部画像生成 API への送信）は AI CLI を使わないため global 枠から独立した専用枠
// （global の消費なしで各上限のみで制御）。
type Limits struct {
	Global       int `json:"global"`
	Gemini       int `json:"gemini"`
	Claude       int `json:"claude"`
	Antigravity  int `json:"antigravity"`
	Muse         int `json:"muse"`
	OpenAICompat int `json:"openai_compat"`
	TTS          int `json:"tts"`
	ComfyUI      int `json:"comfyui"`
	ImageAPI     int `json:"image_api"`
}

// InUse は現在の使用中スロット数。
type InUse struct {
	Global       int `json:"global"`
	Gemini       int `json:"gemini"`
	Claude       int `json:"claude"`
	Antigravity  int `json:"antigravity"`
	Muse         int `json:"muse"`
	OpenAICompat int `json:"openai_compat"`
	TTS          int `json:"tts"`
	ComfyUI      int `json:"comfyui"`
	ImageAPI     int `json:"image_api"`
}

// DefaultLimits は既定の上限（現行 Node 版と同じく全て 1）。
func DefaultLimits() Limits {
	return Limits{Global: 1, Gemini: 1, Claude: 1, Antigravity: 1, Muse: 1, OpenAICompat: 1, TTS: 1, ComfyUI: 1, ImageAPI: 1}
}

// comfyUIMaxLimit は ComfyUI 枠の上限値の上限。2 以上にすると ComfyUI 側へ複数件が積まれ、
// 生成のタイムアウト起点が「投入時点」になる（前の生成完了とはずれる）。
const comfyUIMaxLimit = 4

// usesGlobalSlot は kind が global 枠を消費するかを返す。
// TTS・ComfyUI・画像 API サービスは AI CLI を使わないため専用枠だけで制御する。
func usesGlobalSlot(kind models.Kind) bool {
	return kind != models.KindTTS && kind != models.KindComfyUI && kind != models.KindImageAPI
}

// Manager は 2 軸セマフォ。sync.Mutex でカウンタを保護する。
type Manager struct {
	mu          sync.Mutex
	limits      Limits
	globalInUse int
	kindInUse   map[models.Kind]int
}

// NewManager は既定上限の Manager を生成する。
func NewManager() *Manager {
	return &Manager{
		limits: DefaultLimits(),
		kindInUse: map[models.Kind]int{
			models.KindGemini:       0,
			models.KindClaude:       0,
			models.KindAntigravity:  0,
			models.KindMuse:         0,
			models.KindOpenAICompat: 0,
			models.KindTTS:          0,
			models.KindComfyUI:      0,
			models.KindImageAPI:     0,
		},
	}
}

// TryAcquire は kind のスロットを確保する。
//
// global 空き > 0 かつ 種別空き > 0 の場合のみ確保して true を返す。
// 確保したら呼び出し側は必ず Release(kind) すること（defer 推奨）。
func (m *Manager) TryAcquire(kind models.Kind) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	usesGlobal := usesGlobalSlot(kind)
	if usesGlobal && m.globalInUse >= m.limits.Global {
		return false
	}
	if m.kindInUse[kind] >= m.limitOf(kind) {
		return false
	}
	if usesGlobal {
		m.globalInUse++
	}
	m.kindInUse[kind]++
	return true
}

// Release は kind のスロットを解放する。0 未満にはしない。
func (m *Manager) Release(kind models.Kind) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if usesGlobalSlot(kind) && m.globalInUse > 0 {
		m.globalInUse--
	}
	if m.kindInUse[kind] > 0 {
		m.kindInUse[kind]--
	}
}

// Limits は現在の上限の複製を返す。
func (m *Manager) Limits() Limits {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.limits
}

// InUse は現在の使用中スロット数を返す。
func (m *Manager) InUse() InUse {
	m.mu.Lock()
	defer m.mu.Unlock()
	return InUse{
		Global:       m.globalInUse,
		Gemini:       m.kindInUse[models.KindGemini],
		Claude:       m.kindInUse[models.KindClaude],
		Antigravity:  m.kindInUse[models.KindAntigravity],
		Muse:         m.kindInUse[models.KindMuse],
		OpenAICompat: m.kindInUse[models.KindOpenAICompat],
		TTS:          m.kindInUse[models.KindTTS],
		ComfyUI:      m.kindInUse[models.KindComfyUI],
		ImageAPI:     m.kindInUse[models.KindImageAPI],
	}
}

// GlobalAvailable は global スロットに空きがあるかを返す
// （TTS は global 枠外のため本判定の対象外）。
func (m *Manager) GlobalAvailable() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.globalInUse < m.limits.Global
}

// UpdateLimits は上限を更新し、適用後の上限を返す。
//
// クランプ: global は最低 1。各種別は 1 以上かつ global 以下。
// 現在実行中のスロットには影響しない（次回 TryAcquire から反映）。
func (m *Manager) UpdateLimits(next Limits) Limits {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.limits = clampLimits(next)
	return m.limits
}

// limitOf は kind の上限を返す。
func (m *Manager) limitOf(kind models.Kind) int {
	switch kind {
	case models.KindClaude:
		return m.limits.Claude
	case models.KindAntigravity:
		return m.limits.Antigravity
	case models.KindMuse:
		return m.limits.Muse
	case models.KindOpenAICompat:
		return m.limits.OpenAICompat
	case models.KindTTS:
		return m.limits.TTS
	case models.KindComfyUI:
		return m.limits.ComfyUI
	case models.KindImageAPI:
		return m.limits.ImageAPI
	default:
		return m.limits.Gemini
	}
}

// clampLimits は上限値をクランプする（global 最低 1・各種別 1〜global。
// TTS は global 枠外のため最低 1 のみ、ComfyUI は global 枠外のため 1〜4 でクランプする。
// 画像 API サービスは 1 アカウント 1 生成が原則のため常に 1 に固定する）。
func clampLimits(l Limits) Limits {
	global := l.Global
	if global < 1 {
		global = 1
	}
	clamp := func(v int) int {
		if v < 1 {
			v = 1
		}
		if v > global {
			v = global
		}
		return v
	}
	tts := l.TTS
	if tts < 1 {
		tts = 1
	}
	comfy := l.ComfyUI
	if comfy < 1 {
		comfy = 1
	}
	if comfy > comfyUIMaxLimit {
		comfy = comfyUIMaxLimit
	}
	return Limits{
		Global:       global,
		Gemini:       clamp(l.Gemini),
		Claude:       clamp(l.Claude),
		Antigravity:  clamp(l.Antigravity),
		Muse:         clamp(l.Muse),
		OpenAICompat: clamp(l.OpenAICompat),
		TTS:          tts,
		ComfyUI:      comfy,
		ImageAPI:     1,
	}
}
