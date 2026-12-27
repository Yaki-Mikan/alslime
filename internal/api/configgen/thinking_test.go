package configgen

import (
	"alslime/internal/domain/configgenjobs"
	"alslime/internal/domain/models"
	"testing"
)

func TestGenerationThinkingLevel_実行経路とモデル形式に対応する(t *testing.T) {
	for _, tc := range []struct {
		model, thinking, claude, muse, want string
		kind                                models.Kind
	}{
		{"antigravity:Gemini 4 Hydrogen", "xhigh", "", "", "xhigh", models.KindAntigravity},
		{"antigravity:Gemini 3.5 Flash (High)", "low", "", "", "high", models.KindAntigravity},
		{"antigravity:Gemini 4 Carbon", "xhigh", "", "", "low", models.KindAntigravity},
		{"antigravity", "high", "", "", "", models.KindAntigravity},
		{"", "", "max", "", "max", models.KindClaude},
		{"muse", "", "", "high", "high", models.KindMuse},
	} {
		got := generationThinkingLevel(configgenjobs.Payload{Model: tc.model, AntigravityThinking: tc.thinking, ClaudeEffort: tc.claude, MuseEffort: tc.muse}, tc.kind)
		if got != tc.want {
			t.Errorf("%s: got=%q want=%q", tc.model, got, tc.want)
		}
	}
}
