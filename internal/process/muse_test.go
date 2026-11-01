package process

import (
	"testing"

	"alslime/internal/domain/models"
)

func TestTryAcquire_Museは専用の枠とglobal枠を使う(t *testing.T) {
	m := NewManager()
	m.UpdateLimits(Limits{Global: 2, Gemini: 1, Claude: 1, Antigravity: 1, Muse: 1, OpenAICompat: 1, TTS: 1, ComfyUI: 1})
	if !m.TryAcquire(models.KindMuse) {
		t.Fatal("first muse acquire must succeed")
	}
	if m.TryAcquire(models.KindMuse) {
		t.Fatal("second muse acquire must fail at the kind limit")
	}
	// 別の種別は global に余りがあるので通る。
	if !m.TryAcquire(models.KindClaude) {
		t.Fatal("claude acquire must succeed")
	}
	// global が埋まったので gemini は通らない。
	if m.TryAcquire(models.KindGemini) {
		t.Fatal("gemini acquire must fail at the global limit")
	}
	if got := m.InUse(); got.Muse != 1 || got.Global != 2 {
		t.Fatalf("inUse=%#v", got)
	}
	m.Release(models.KindMuse)
	if got := m.InUse(); got.Muse != 0 || got.Global != 1 {
		t.Fatalf("inUse after release=%#v", got)
	}
}

func TestClampLimits_Museはglobal以下に収める(t *testing.T) {
	got := clampLimits(Limits{Global: 2, Muse: 5})
	if got.Muse != 2 {
		t.Fatalf("muse=%d", got.Muse)
	}
	got = clampLimits(Limits{Global: 2, Muse: 0})
	if got.Muse != 1 {
		t.Fatalf("muse=%d", got.Muse)
	}
	if DefaultLimits().Muse != 1 {
		t.Fatalf("default muse=%d", DefaultLimits().Muse)
	}
}
