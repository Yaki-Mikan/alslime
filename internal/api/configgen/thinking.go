package configgen

import (
	"alslime/internal/domain/configgenjobs"
	"alslime/internal/domain/models"
	"strings"
)

// generationThinkingLevel はモデルに対応した実行指定を表示用に保存する。
// Antigravity はCLIと同じ変換を使い、旧形式のモデル名に含まれるレベルも反映する。
func generationThinkingLevel(payload configgenjobs.Payload, kind models.Kind) string {
	switch kind {
	case models.KindAntigravity:
		args := models.AntigravityCLIArgs(payload.Model, payload.AntigravityThinking, true)
		for i, arg := range args {
			if arg == "--effort" && i+1 < len(args) {
				return args[i+1]
			}
		}
	case models.KindClaude:
		return strings.TrimSpace(payload.ClaudeEffort)
	case models.KindMuse:
		return strings.TrimSpace(payload.MuseEffort)
	}
	return ""
}
