package configeditor

import (
	"errors"
	"fmt"
	"strings"

	storage "alslime/internal/storage/configeditor"
	"alslime/internal/storage/safename"
)

const (
	errKeyUnknownCategory             = "error.unknownCategory"
	errKeyUnknownProviderInstruction  = "error.unknownProviderInstruction"
	errKeyUnknownComfyDirective       = "error.unknownComfyDirective"
	errKeyUnknownConfigGenInstruction = "error.unknownConfigGenInstruction"
)

// ErrUnknownCategory は未知の categoryId が指定された場合に返る（handler が 400 へ）。
var ErrUnknownCategory = errors.New(errKeyUnknownCategory)

// ErrUnknownProviderInstruction は未知のプロバイダ指示ファイル id が指定された場合に返る。
var ErrUnknownProviderInstruction = errors.New(errKeyUnknownProviderInstruction)

// ErrUnknownComfyDirective は未知のタグ判定指示ファイル id が指定された場合に返る。
var ErrUnknownComfyDirective = errors.New(errKeyUnknownComfyDirective)

// ErrUnknownConfigGenInstruction は未知の設定自動生成指示ファイル id が指定された場合に返る。
var ErrUnknownConfigGenInstruction = errors.New(errKeyUnknownConfigGenInstruction)

// validateTemplateName はテンプレート名を safename で検証する。
// SaveDefault の非空 templateName 事前検証に使う（保存系と同じ規則）。
func validateTemplateName(name string) (string, error) {
	return safename.Validate(name)
}

// Service は Config Editor のユースケースを提供する。
type Service struct {
	store *storage.Store
}

// New は Service を生成する。
func New(store *storage.Store) *Service {
	return &Service{store: store}
}

// resolveCategory は categoryId を検証して storage 用カテゴリを返す。未知は ErrUnknownCategory。
//
// storage は domain を import できない（循環回避）ため、保存先解決に必要な値だけを
// storage.Category へ詰め替えて返す。Label は storage では不要なので渡さない。
func resolveCategory(id string) (storage.Category, error) {
	cat, ok := FindCategory(id)
	if !ok {
		return storage.Category{}, ErrUnknownCategory
	}
	return storage.Category{
		Dir:             cat.Dir,
		TemplateDirName: cat.TemplateDirName,
		IsCharacter:     cat.IsCharacter,
	}, nil
}

// ---- 設定ファイル ----

// ListFiles はカテゴリ配下の設定ファイル一覧を返す。
func (s *Service) ListFiles(categoryID string) ([]storage.FileEntry, error) {
	cat, err := resolveCategory(categoryID)
	if err != nil {
		return nil, err
	}
	return s.store.ListFiles(cat)
}

// ReadFile は設定ファイル内容を返す。
func (s *Service) ReadFile(categoryID, dirName, fileName string) (string, error) {
	cat, err := resolveCategory(categoryID)
	if err != nil {
		return "", err
	}
	return s.store.ReadFile(cat, dirName, fileName)
}

// FileExists は設定ファイルの存在確認。
func (s *Service) FileExists(categoryID, dirName, fileName string) (bool, error) {
	cat, err := resolveCategory(categoryID)
	if err != nil {
		return false, err
	}
	return s.store.FileExists(cat, dirName, fileName)
}

// WriteFile は設定ファイルを書き込む。
func (s *Service) WriteFile(categoryID, dirName, fileName, content string) error {
	cat, err := resolveCategory(categoryID)
	if err != nil {
		return err
	}
	return s.store.WriteFile(cat, dirName, fileName, content)
}

// DeleteFile は設定ファイルを削除する。
func (s *Service) DeleteFile(categoryID, dirName, fileName string) error {
	cat, err := resolveCategory(categoryID)
	if err != nil {
		return err
	}
	return s.store.DeleteFile(cat, dirName, fileName)
}

// WriteFileUnique は同名衝突時に「名前 (2)」形式の空き名へリネームして保存し、
// 実際に保存したファイル名を返す（D&D 個別インポート用。設計 §7）。
//
// 確認モーダルを出さず黙って上書きもしない、という D&D の要件を
// 「必ず新規名で追加する」ことで満たす。dirName はファイル名と連動して振り直す
// （character カテゴリの新規保存は dirName == fileName の現行規約に合わせる）。
func (s *Service) WriteFileUnique(categoryID, fileName, content string) (string, error) {
	cat, err := resolveCategory(categoryID)
	if err != nil {
		return "", err
	}
	name := fileName
	for n := 2; ; n++ {
		exists, err := s.store.FileExists(cat, name, name)
		if err != nil {
			return "", err
		}
		if !exists {
			break
		}
		if n >= 1000 {
			return "", fmt.Errorf("configeditor: 空き名を確保できない: %s", fileName)
		}
		name = fmt.Sprintf("%s (%d)", fileName, n)
	}
	if err := s.store.WriteFile(cat, name, name, content); err != nil {
		return "", err
	}
	return name, nil
}

// ---- AIプロバイダ指示ファイル（固定ファイル種別。設計 §8） ----

// resolveProviderInstruction は id を検証して定義を返す。未知は ErrUnknownProviderInstruction。
func resolveProviderInstruction(id string) (ProviderInstruction, error) {
	p, ok := FindProviderInstruction(id)
	if !ok {
		return ProviderInstruction{}, ErrUnknownProviderInstruction
	}
	return p, nil
}

// ProviderInstructionStatus は一覧 API 用の 1 件（存在有無付き）。
type ProviderInstructionStatus struct {
	ID     string `json:"id"`
	Label  string `json:"label"`
	File   string `json:"file"`
	Exists bool   `json:"exists"`
	// HasDefault は同梱デフォルトへ戻せるか（UI の「デフォルトに戻す」の出し分け用）。
	HasDefault bool `json:"hasDefault"`
}

// ListProviderInstructions は指示ファイル定義と存在有無を返す。
func (s *Service) ListProviderInstructions() ([]ProviderInstructionStatus, error) {
	defs := ProviderInstructions()
	out := make([]ProviderInstructionStatus, 0, len(defs))
	for _, p := range defs {
		exists, err := s.store.FixedFileExists(p.File)
		if err != nil {
			return nil, err
		}
		out = append(out, ProviderInstructionStatus{ID: p.ID, Label: p.Label, File: p.File, Exists: exists, HasDefault: !p.NoDefault})
	}
	return out, nil
}

// ReadProviderInstruction は指示ファイル内容を返す。未作成は空文字
// （固定ファイルのため 404 にせず、エディタでは空から書き始められる）。
func (s *Service) ReadProviderInstruction(id string) (string, error) {
	p, err := resolveProviderInstruction(id)
	if err != nil {
		return "", err
	}
	content, exists, rerr := s.store.ReadFixedFile(p.File)
	if rerr != nil {
		return "", rerr
	}
	if !exists {
		return "", nil
	}
	return content, nil
}

// WriteProviderInstruction は指示ファイルを上書き保存する（唯一の変更手段）。
func (s *Service) WriteProviderInstruction(id, content string) error {
	p, err := resolveProviderInstruction(id)
	if err != nil {
		return err
	}
	return s.store.WriteFixedFile(p.File, content)
}

// ---- タグ判定指示ファイル（設計 §9。固定ファイル機構の流用） ----

// ComfyDirectiveStatus は一覧 API 用の 1 件（存在有無付き）。
type ComfyDirectiveStatus struct {
	ID      string `json:"id"`
	Label   string `json:"label"`
	File    string `json:"file"`
	Backend string `json:"backend"`
	Exists  bool   `json:"exists"`
}

// resolveComfyDirective は id を検証して定義を返す。未知は ErrUnknownComfyDirective。
func resolveComfyDirective(id string) (ComfyDirective, error) {
	d, ok := FindComfyDirective(id)
	if !ok {
		return ComfyDirective{}, ErrUnknownComfyDirective
	}
	return d, nil
}

// ListComfyDirectives はタグ判定指示ファイル定義と存在有無を返す。
// backend（comfyui / api）を指定するとその側の定義だけを返す。空は全部。
func (s *Service) ListComfyDirectives(backend string) ([]ComfyDirectiveStatus, error) {
	defs := ComfyDirectivesFor(backend)
	out := make([]ComfyDirectiveStatus, 0, len(defs))
	for _, d := range defs {
		exists, err := s.store.FixedFileExists(d.File)
		if err != nil {
			return nil, err
		}
		out = append(out, ComfyDirectiveStatus{ID: d.ID, Label: d.Label, File: d.File, Backend: d.Backend, Exists: exists})
	}
	return out, nil
}

// ReadComfyDirective は指示ファイル内容を返す。未作成は空文字。
func (s *Service) ReadComfyDirective(id string) (string, error) {
	d, err := resolveComfyDirective(id)
	if err != nil {
		return "", err
	}
	content, exists, rerr := s.store.ReadFixedFile(d.File)
	if rerr != nil {
		return "", rerr
	}
	if !exists {
		return "", nil
	}
	return content, nil
}

// WriteComfyDirective は指示ファイルを上書き保存する。
func (s *Service) WriteComfyDirective(id, content string) error {
	d, err := resolveComfyDirective(id)
	if err != nil {
		return err
	}
	return s.store.WriteFixedFile(d.File, content)
}

// ---- 設定自動生成 指示ファイル（固定ファイル機構の流用） ----

// ConfigGenInstructionStatus は一覧 API 用の 1 件（存在有無付き）。
type ConfigGenInstructionStatus struct {
	ID     string `json:"id"`
	Label  string `json:"label"`
	Kind   string `json:"kind"`
	Target string `json:"target"`
	Method string `json:"method"`
	Locale string `json:"locale"`
	File   string `json:"file"`
	Exists bool   `json:"exists"`
}

// resolveConfigGenInstruction は id を検証して定義を返す。未知は ErrUnknownConfigGenInstruction。
func resolveConfigGenInstruction(id string) (ConfigGenInstruction, error) {
	d, ok := FindConfigGenInstruction(id)
	if !ok {
		return ConfigGenInstruction{}, ErrUnknownConfigGenInstruction
	}
	return d, nil
}

// ListConfigGenInstructions は指示ファイル定義と存在有無を返す。
func (s *Service) ListConfigGenInstructions() ([]ConfigGenInstructionStatus, error) {
	defs := ConfigGenInstructions()
	out := make([]ConfigGenInstructionStatus, 0, len(defs))
	for _, d := range defs {
		exists, err := s.store.FixedFileExists(d.File)
		if err != nil {
			return nil, err
		}
		out = append(out, ConfigGenInstructionStatus{
			ID: d.ID, Label: d.Label, Kind: d.Kind, Target: d.Target, Method: d.Method, Locale: d.Locale, File: d.File, Exists: exists,
		})
	}
	return out, nil
}

// ReadConfigGenInstruction は指示ファイル内容と存在有無を返す。
// 未作成時の同梱デフォルト補完は呼び出し側（API 層）が行う
// （同梱デフォルトの正本 firstrun は本パッケージを import しており、逆参照は循環になる）。
func (s *Service) ReadConfigGenInstruction(id string) (content string, exists bool, err error) {
	d, err := resolveConfigGenInstruction(id)
	if err != nil {
		return "", false, err
	}
	return s.store.ReadFixedFile(d.File)
}

// WriteConfigGenInstruction は指示ファイルを上書き保存する（唯一の変更手段）。
func (s *Service) WriteConfigGenInstruction(id, content string) error {
	d, err := resolveConfigGenInstruction(id)
	if err != nil {
		return err
	}
	return s.store.WriteFixedFile(d.File, content)
}

// ---- テンプレート ----

// ListTemplates はテンプレート名一覧を返す。
func (s *Service) ListTemplates(categoryID string) ([]string, error) {
	cat, err := resolveCategory(categoryID)
	if err != nil {
		return nil, err
	}
	return s.store.ListTemplates(cat)
}

// ReadTemplate はテンプレート内容を返す。
func (s *Service) ReadTemplate(categoryID, name string) (string, error) {
	cat, err := resolveCategory(categoryID)
	if err != nil {
		return "", err
	}
	return s.store.ReadTemplate(cat, name)
}

// TemplateExists はテンプレートの存在確認。
func (s *Service) TemplateExists(categoryID, name string) (bool, error) {
	cat, err := resolveCategory(categoryID)
	if err != nil {
		return false, err
	}
	return s.store.TemplateExists(cat, name)
}

// WriteTemplate はテンプレートを書き込む。
func (s *Service) WriteTemplate(categoryID, name, content string) error {
	cat, err := resolveCategory(categoryID)
	if err != nil {
		return err
	}
	return s.store.WriteTemplate(cat, name, content)
}

// DeleteTemplate はテンプレートを削除する。
func (s *Service) DeleteTemplate(categoryID, name string) error {
	cat, err := resolveCategory(categoryID)
	if err != nil {
		return err
	}
	return s.store.DeleteTemplate(cat, name)
}

// ---- defaults / 初期本文 ----

// Defaults はデフォルトテンプレート設定を返す。
func (s *Service) Defaults() (map[string]string, error) {
	return s.store.LoadDefaults()
}

// SaveDefault は categoryId のデフォルトテンプレート名を保存する。
//
// categoryId は必須・ホワイトリスト。templateName は空（デフォルト解除）を許可し、
// 非空なら storage 側の safename 検証を通す（WriteTemplate 等と同じ規則）。
// 存在しないテンプレート名でも保存は許可する（現行互換。resolveInitialContent で吸収）。
func (s *Service) SaveDefault(categoryID, templateName string) error {
	if _, err := resolveCategory(categoryID); err != nil {
		return err
	}
	if templateName != "" {
		if _, err := validateTemplateName(templateName); err != nil {
			return err
		}
	}
	return s.store.SaveDefault(categoryID, templateName)
}

// InitialContent はカテゴリ選択時の初期本文を解決する（現行 resolveInitialContent 移植）。
//
//  1. defaults[categoryId] のテンプレートがあればその内容。
//  2. 無ければテンプレートが 1 件だけならその内容（自動適用）。
//  3. それも無ければ空文字。
func (s *Service) InitialContent(categoryID string) (string, error) {
	cat, err := resolveCategory(categoryID)
	if err != nil {
		return "", err
	}

	defaults, err := s.store.LoadDefaults()
	if err != nil {
		return "", err
	}
	if name := defaults[categoryID]; name != "" {
		if content, rerr := s.store.ReadTemplate(cat, name); rerr == nil {
			return content, nil
		}
	}

	templates, err := s.store.ListTemplates(cat)
	if err != nil {
		return "", err
	}
	if len(templates) == 1 {
		if content, rerr := s.store.ReadTemplate(cat, templates[0]); rerr == nil {
			return content, nil
		}
	}
	return "", nil
}

// ---- 設定自動生成テンプレート（入力項目・設定ファイル。言語 → 対象 → 種類 → 名前） ----

// 設定自動生成テンプレートの種類 ID（API のパス断片）。
const (
	ConfigGenTemplateKindSearch  = "search"  // 入力項目テンプレート
	ConfigGenTemplateKindSetting = "setting" // 設定ファイルテンプレート
)

// configGenTemplateDirName は種類 ID → 物理ディレクトリ名。
func configGenTemplateDirName(kind string) (string, bool) {
	switch kind {
	case ConfigGenTemplateKindSearch:
		return "search_templates", true
	case ConfigGenTemplateKindSetting:
		return "setting_templates", true
	}
	return "", false
}

// ConfigGenTemplateLocale は UI 言語を指示ファイルのロケールへ寄せる（未対応は先頭ロケール）。
func ConfigGenTemplateLocale(locale string) string {
	l := strings.ToLower(strings.TrimSpace(locale))
	if i := strings.IndexAny(l, "-_"); i > 0 {
		l = l[:i]
	}
	for _, known := range ConfigGenInstructionLocales {
		if l == known {
			return l
		}
	}
	return ConfigGenInstructionLocales[0]
}

// resolveConfigGenTemplateDir は対象・言語・種類を検証して物理ディレクトリ名を返す。
func resolveConfigGenTemplateDir(target, locale, kind string) (string, string, error) {
	if _, ok := FindCategory(target); !ok {
		return "", "", ErrUnknownCategory
	}
	dirName, ok := configGenTemplateDirName(kind)
	if !ok {
		return "", "", ErrUnknownCategory
	}
	return ConfigGenTemplateLocale(locale), dirName, nil
}

// ListConfigGenTemplates はテンプレート名一覧を返す。
func (s *Service) ListConfigGenTemplates(target, locale, kind string) ([]string, error) {
	loc, dirName, err := resolveConfigGenTemplateDir(target, locale, kind)
	if err != nil {
		return nil, err
	}
	return s.store.ListConfigGenTemplates(target, loc, dirName)
}

// ReadConfigGenTemplate はテンプレート内容を返す。
func (s *Service) ReadConfigGenTemplate(target, locale, kind, name string) (string, error) {
	loc, dirName, err := resolveConfigGenTemplateDir(target, locale, kind)
	if err != nil {
		return "", err
	}
	return s.store.ReadConfigGenTemplate(target, loc, dirName, name)
}

// WriteConfigGenTemplate はテンプレートを保存する。
func (s *Service) WriteConfigGenTemplate(target, locale, kind, name, content string) error {
	loc, dirName, err := resolveConfigGenTemplateDir(target, locale, kind)
	if err != nil {
		return err
	}
	return s.store.WriteConfigGenTemplate(target, loc, dirName, name, content)
}

// DeleteConfigGenTemplate はテンプレートを削除する。既定に指定されていれば既定も解除する。
func (s *Service) DeleteConfigGenTemplate(target, locale, kind, name string) error {
	loc, dirName, err := resolveConfigGenTemplateDir(target, locale, kind)
	if err != nil {
		return err
	}
	if err := s.store.DeleteConfigGenTemplate(target, loc, dirName, name); err != nil {
		return err
	}
	defaults, derr := s.store.LoadConfigGenTemplateDefaults()
	if derr == nil && defaults[loc] != nil && defaults[loc][target] != nil && defaults[loc][target][kind] == name {
		return s.store.SaveConfigGenTemplateDefault(target, loc, kind, "")
	}
	return nil
}

// ConfigGenTemplateDefaults は既定テンプレート名（言語 → 対象 → 種類 → 名前）を返す。
func (s *Service) ConfigGenTemplateDefaults() (storage.ConfigGenTemplateDefaults, error) {
	return s.store.LoadConfigGenTemplateDefaults()
}

// SaveConfigGenTemplateDefault は既定テンプレート名を保存する（空名は解除）。
func (s *Service) SaveConfigGenTemplateDefault(target, locale, kind, name string) error {
	loc, _, err := resolveConfigGenTemplateDir(target, locale, kind)
	if err != nil {
		return err
	}
	if name != "" {
		if _, err := safename.Validate(name); err != nil {
			return err
		}
	}
	return s.store.SaveConfigGenTemplateDefault(target, loc, kind, name)
}

// ResolveConfigGenTemplate は実行時に使うテンプレートを解決する。
// 解決順: 指定名 → 既定 → ディレクトリに 1 件だけあればそれ。見つからなければ ok=false
// （呼び出し側は固定ファイル・同梱デフォルトへ戻る）。
func (s *Service) ResolveConfigGenTemplate(target, locale, kind, name string) (content string, resolvedName string, ok bool, err error) {
	loc, dirName, err := resolveConfigGenTemplateDir(target, locale, kind)
	if err != nil {
		return "", "", false, err
	}
	tryRead := func(n string) (string, bool) {
		if strings.TrimSpace(n) == "" {
			return "", false
		}
		c, rerr := s.store.ReadConfigGenTemplate(target, loc, dirName, n)
		if rerr != nil {
			return "", false
		}
		return c, true
	}
	if c, found := tryRead(name); found {
		return c, name, true, nil
	}
	defaults, derr := s.store.LoadConfigGenTemplateDefaults()
	if derr == nil && defaults[loc] != nil && defaults[loc][target] != nil {
		if c, found := tryRead(defaults[loc][target][kind]); found {
			return c, defaults[loc][target][kind], true, nil
		}
	}
	names, lerr := s.store.ListConfigGenTemplates(target, loc, dirName)
	if lerr == nil && len(names) == 1 {
		if c, found := tryRead(names[0]); found {
			return c, names[0], true, nil
		}
	}
	return "", "", false, nil
}
