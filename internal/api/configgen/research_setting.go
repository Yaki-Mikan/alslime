package configgen

import (
	"errors"
	"os"

	"alslime/internal/domain/configeditor"
	"alslime/internal/domain/configgenjobs"
	"alslime/internal/storage/paths"
)

const (
	researchSettingCreated = "created"
	researchSettingMissing = "missing"
	researchSettingUnknown = "unknown"
)

// researchSetting は生成時と同じ保存規則で、現在の設定ファイルを確認する。
// メモの所在フォルダではなくキャラクター名から設定の保存先を求める。
func researchSetting(resolver *paths.Resolver, category configeditor.Category, name string) (string, *configgenjobs.ResultFile) {
	rel := configgenjobs.SettingRelPathFor(category.IsCharacter, category.Dir, name)
	abs, err := resolver.ResolveLexical(rel)
	if err != nil {
		return researchSettingUnknown, nil
	}
	info, err := os.Stat(abs)
	if errors.Is(err, os.ErrNotExist) {
		return researchSettingMissing, nil
	}
	if err != nil || !info.Mode().IsRegular() {
		return researchSettingUnknown, nil
	}
	if _, err := resolver.ResolveExisting(rel); err != nil {
		return researchSettingUnknown, nil
	}
	return researchSettingCreated, &configgenjobs.ResultFile{
		Kind: "setting", CategoryID: category.ID, DirName: name, FileName: name, RelPath: rel,
	}
}
