// Package imageanalysis は画像生成の AI 分析結果の保持ファイルを、セッション削除に合わせて消す。
//
// 保持の読み書きは画像生成側が行い、ここはセッション削除時の連動削除だけを持つ。
package imageanalysis

import (
	"errors"
	"os"

	"alslime/internal/config"
	"alslime/internal/storage/paths"
	"alslime/internal/storage/safename"
)

// Remover はセッションの保持ファイルを消す。
type Remover struct {
	resolver *paths.Resolver
}

// New は Remover を作る。
func New(resolver *paths.Resolver) *Remover {
	return &Remover{resolver: resolver}
}

// DeleteSession はセッションの保持ファイルを消す。ファイルが無ければ何もしない。
// ファイル名は画像生成側と同じく、検査で正規化したセッションIDで組む。
func (r *Remover) DeleteSession(sessionID string) error {
	id, err := safename.Validate(sessionID)
	if err != nil {
		return err
	}
	path, err := r.resolver.ResolveLexical(config.ImageAnalysisDir + "/" + id + ".json")
	if err != nil {
		return err
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}
