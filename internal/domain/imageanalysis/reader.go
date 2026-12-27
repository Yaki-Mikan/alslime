package imageanalysis

import (
	"encoding/json"
	"errors"
	"os"

	"alslime/internal/config"
	"alslime/internal/coreapi"
	"alslime/internal/storage/jsonstore"
	"alslime/internal/storage/paths"
	"alslime/internal/storage/safename"
)

// Reader は保持ファイルを読み、チャットバブルに AI 分析結果が保持されているかを返す。
//
// サイドカーモードの本体は画像生成側を持たないため、画像生成の受付で保持の有無を見るときに
// 使う。ファイルの形は画像生成側の保持ファイル（messages[メッセージID][チャットバブルの鍵][保持の区分]）。
type Reader struct {
	resolver *paths.Resolver
}

// NewReader は Reader を作る。
func NewReader(resolver *paths.Resolver) *Reader {
	return &Reader{resolver: resolver}
}

type storedFile struct {
	Messages map[string]map[string]map[string]json.RawMessage `json:"messages"`
}

// Has は、チャットバブルに指定した区分（coreapi.ImageAnalysisSide の値）の保持があるかを
// 返す。未知の区分は ComfyUI 連携として扱う。ファイルが無ければ false。
func (r *Reader) Has(sessionID, messageID, turnID string, turnIndex *int, side string) (bool, error) {
	if messageID == "" {
		return false, nil
	}
	id, err := safename.Validate(sessionID)
	if err != nil {
		return false, err
	}
	path, err := r.resolver.ResolveLexical(config.ImageAnalysisDir + "/" + id + ".json")
	if err != nil {
		return false, err
	}
	var data storedFile
	if err := jsonstore.ReadJSON(path, &data); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return false, nil
		}
		return false, err
	}
	if side != coreapi.ImageAnalysisSideAPI && side != coreapi.ImageAnalysisSideAPIV45 {
		side = coreapi.ImageAnalysisSideComfyUI
	}
	_, ok := data.Messages[messageID][coreapi.ImageAnalysisTurnKey(turnID, turnIndex)][side]
	return ok, nil
}
