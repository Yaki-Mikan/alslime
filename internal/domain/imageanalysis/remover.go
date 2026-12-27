// Package imageanalysis は画像生成の AI 分析結果の保持ファイルと、人物の呼び方のファイルを、
// 本体側から扱う。
//
// 保持の読み書きは画像生成側が行い、ここはセッション削除時の連動削除と、画像生成の受付で
// 保持の有無を見る読み取りだけを持つ。
package imageanalysis

import (
	"errors"
	"os"

	"alslime/internal/config"
	"alslime/internal/storage/paths"
	"alslime/internal/storage/safename"
)

// Remover はセッションの保持ファイルと呼び方のファイルを消す。
type Remover struct {
	resolver *paths.Resolver
}

// New は Remover を作る。
func New(resolver *paths.Resolver) *Remover {
	return &Remover{resolver: resolver}
}

// DeleteSession はセッションの保持ファイルと呼び方のファイルを消す。ファイルが無ければ何もしない。
// ファイル名は画像生成側と同じく、検査で正規化したセッションIDで組む。
func (r *Remover) DeleteSession(sessionID string) error {
	id, err := safename.Validate(sessionID)
	if err != nil {
		return err
	}
	var firstErr error
	for _, dir := range []string{config.ImageAnalysisDir, config.ImageCastDir} {
		path, err := r.resolver.ResolveLexical(dir + "/" + id + ".json")
		if err == nil {
			if err = os.Remove(path); errors.Is(err, os.ErrNotExist) {
				err = nil
			}
		}
		if err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}
