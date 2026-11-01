package usermodels

import (
	"errors"
	"testing"

	"alslime/internal/domain/models"
	usermodelsstore "alslime/internal/storage/usermodels"
)

type fakeStore struct {
	data  usermodelsstore.Data
	saved *usermodelsstore.Data
}

func (f *fakeStore) Load() (usermodelsstore.Data, error) { return f.data, nil }
func (f *fakeStore) Save(data usermodelsstore.Data) error {
	f.saved = &data
	return nil
}

func TestUpdateValidatesAndNormalizes(t *testing.T) {
	store := &fakeStore{}
	svc := New(store, nil)

	saved, err := svc.Update(usermodelsstore.Data{
		Added: []models.UserModel{
			{ID: "  gemini-4.0-pro  ", Name: " 4.0 Pro "},
			{ID: "flash4-think", GeminiBase: "gemini-4.0-flash", ThinkingLevel: "High"},
		},
		Hidden: []string{"gemini-2.5-flash", "unknown-id", "", "gemini-2.5-flash"},
	})
	if err != nil {
		t.Fatalf("Update failed: %v", err)
	}
	if saved.Added[0].ID != "gemini-4.0-pro" || saved.Added[0].Name != "4.0 Pro" {
		t.Errorf("トリムされていない: %+v", saved.Added[0])
	}
	if saved.Added[1].ThinkingLevel != "high" {
		t.Errorf("thinkingLevel は小文字へ正規化されるべき: %q", saved.Added[1].ThinkingLevel)
	}
	if len(saved.Hidden) != 1 || saved.Hidden[0] != "gemini-2.5-flash" {
		t.Errorf("hidden は内蔵実在 ID のみ・重複除去されるべき: %v", saved.Hidden)
	}
	if store.saved == nil {
		t.Fatal("Save が呼ばれていない")
	}
}

func TestUpdateRejectsInvalid(t *testing.T) {
	svc := New(&fakeStore{}, nil)
	cases := []struct {
		name string
		data usermodelsstore.Data
		want error
	}{
		{"空ID", usermodelsstore.Data{Added: []models.UserModel{{ID: "  "}}}, ErrModelIDRequired},
		{"重複", usermodelsstore.Data{Added: []models.UserModel{{ID: "x"}, {ID: "x"}}}, ErrModelIDDuplicate},
		{"内蔵衝突", usermodelsstore.Data{Added: []models.UserModel{{ID: "gemini-2.5-flash"}}}, ErrModelIDConflictsBuiltIn},
		{"Thinking片方", usermodelsstore.Data{Added: []models.UserModel{{ID: "x", GeminiBase: "gemini-3.5-flash"}}}, ErrThinkingPairIncomplete},
		{"Level不正", usermodelsstore.Data{Added: []models.UserModel{{ID: "x", GeminiBase: "gemini-3.5-flash", ThinkingLevel: "ultra"}}}, ErrInvalidThinkingLevel},
		{"Gemini以外へThinking", usermodelsstore.Data{Added: []models.UserModel{{ID: "claude-x", GeminiBase: "gemini-3.5-flash", ThinkingLevel: "high"}}}, ErrThinkingNotGemini},
	}
	for _, tc := range cases {
		if _, err := svc.Update(tc.data); !errors.Is(err, tc.want) {
			t.Errorf("%s: err = %v, want %v", tc.name, err, tc.want)
		}
	}
}

func TestUpdateRejectReportsCauseRow(t *testing.T) {
	svc := New(&fakeStore{}, nil)
	// 先に追加したモデルが後から内蔵になった場合、新しく足した行ではなくその行が原因として返る。
	_, err := svc.Update(usermodelsstore.Data{Added: []models.UserModel{
		{ID: "gemini-2.5-flash", Name: "先に追加したモデル"},
		{ID: "newly-added"},
	}})
	var rowErr *RowError
	if !errors.As(err, &rowErr) {
		t.Fatalf("行が原因のエラーになるはず: %v", err)
	}
	if rowErr.ModelID != "gemini-2.5-flash" || rowErr.ModelName != "先に追加したモデル" {
		t.Errorf("原因の行 = %+v", rowErr)
	}
	if !IsValidationError(err) || !errors.Is(err, ErrModelIDConflictsBuiltIn) {
		t.Errorf("元のエラーで判定できるはず: %v", err)
	}
	if err.Error() != ErrModelIDConflictsBuiltIn.Error() {
		t.Errorf("Error() は元の i18n キーのまま: %q", err.Error())
	}
}

func TestUpdateAcceptsExplicitProvider(t *testing.T) {
	svc := New(&fakeStore{}, nil)
	defer models.SetUserKinds(nil)

	updated, err := svc.Update(usermodelsstore.Data{
		Added: []models.UserModel{{ID: "opus-latest", Provider: " Claude "}},
	})
	if err != nil {
		t.Fatalf("Update failed: %v", err)
	}
	if updated.Added[0].Provider != "claude" {
		t.Errorf("provider は小文字へ正規化されるべき: %q", updated.Added[0].Provider)
	}
	// 保存後の種別判定へ反映され、チャット投入経路が指定どおりになること。
	if got := models.KindOf("opus-latest"); got != models.KindClaude {
		t.Errorf("KindOf へのオーバーライド反映漏れ: %q", got)
	}
}

func TestUpdateRejectsUnknownProvider(t *testing.T) {
	svc := New(&fakeStore{}, nil)
	_, err := svc.Update(usermodelsstore.Data{
		Added: []models.UserModel{{ID: "some-model", Provider: "openai"}},
	})
	if !errors.Is(err, ErrInvalidProvider) {
		t.Errorf("未知 provider は ErrInvalidProvider のはず: %v", err)
	}
	if !IsValidationError(err) {
		t.Error("ErrInvalidProvider は検証エラー扱いのはず")
	}
}

func TestUpdateThinkingUsesExplicitProvider(t *testing.T) {
	svc := New(&fakeStore{}, nil)
	defer models.SetUserKinds(nil)

	// claude- プレフィックスでも明示 gemini 指定なら Thinking を許可する。
	if _, err := svc.Update(usermodelsstore.Data{
		Added: []models.UserModel{{ID: "claude-style-alias", Provider: "gemini", GeminiBase: "gemini-3.5-flash", ThinkingLevel: "high"}},
	}); err != nil {
		t.Errorf("明示 gemini 指定の Thinking が拒否された: %v", err)
	}

	// 明示 claude 指定なら Gemini 向け Thinking 設定は拒否する。
	if _, err := svc.Update(usermodelsstore.Data{
		Added: []models.UserModel{{ID: "gemini-like", Provider: "claude", GeminiBase: "gemini-3.5-flash", ThinkingLevel: "high"}},
	}); !errors.Is(err, ErrThinkingNotGemini) {
		t.Errorf("明示 claude 指定への Thinking は ErrThinkingNotGemini のはず: %v", err)
	}
}

func TestUpdateOpenAICompatRows(t *testing.T) {
	exists := func(id string) (bool, error) { return id == "conn-alive", nil }

	t.Run("ID正規化上書きと正規化済み返却", func(t *testing.T) {
		svc := New(&fakeStore{}, exists)
		defer models.SetUserKinds(nil)
		// クライアントが異なる ID を送ってもエラーにせずサーバー正規化値で上書きする。
		saved, err := svc.Update(usermodelsstore.Data{
			Added: []models.UserModel{{
				ID:            "client-made-up-id",
				Provider:      "openai_compat",
				ConnectionID:  "conn-alive",
				RemoteModelID: " deepseek/deepseek-chat ",
			}},
		})
		if err != nil {
			t.Fatalf("Update failed: %v", err)
		}
		row := saved.Added[0]
		if row.ID != "openai_compat:conn-alive/deepseek/deepseek-chat" {
			t.Fatalf("ID が正規化されるべき: %q", row.ID)
		}
		if row.RemoteModelID != "deepseek/deepseek-chat" {
			t.Fatalf("RemoteModelID がトリムされるべき: %q", row.RemoteModelID)
		}
	})

	t.Run("必須と実在確認", func(t *testing.T) {
		svc := New(&fakeStore{}, exists)
		cases := []struct {
			name string
			row  models.UserModel
			want error
		}{
			{"ConnectionID必須", models.UserModel{Provider: "openai_compat", RemoteModelID: "m"}, ErrConnectionRequired},
			{"RemoteModelID必須", models.UserModel{Provider: "openai_compat", ConnectionID: "conn-alive"}, ErrRemoteModelRequired},
			{"接続先不存在拒否", models.UserModel{Provider: "openai_compat", ConnectionID: "conn-dead", RemoteModelID: "m"}, ErrConnectionNotFound},
		}
		for _, c := range cases {
			if _, err := svc.Update(usermodelsstore.Data{Added: []models.UserModel{c.row}}); !errors.Is(err, c.want) {
				t.Errorf("%s: err = %v, want %v", c.name, err, c.want)
			}
		}
	})

	t.Run("ThinkingとGeminiBaseの併用不可", func(t *testing.T) {
		svc := New(&fakeStore{}, exists)
		_, err := svc.Update(usermodelsstore.Data{
			Added: []models.UserModel{{
				Provider: "openai_compat", ConnectionID: "conn-alive", RemoteModelID: "m",
				GeminiBase: "gemini-3.5-flash", ThinkingLevel: "high",
			}},
		})
		if !errors.Is(err, ErrThinkingNotGemini) {
			t.Fatalf("openai_compat 行への Thinking は拒否されるべき: %v", err)
		}
	})

	t.Run("実在確認未結線は不存在扱い", func(t *testing.T) {
		svc := New(&fakeStore{}, nil)
		_, err := svc.Update(usermodelsstore.Data{
			Added: []models.UserModel{{Provider: "openai_compat", ConnectionID: "conn-alive", RemoteModelID: "m"}},
		})
		if !errors.Is(err, ErrConnectionNotFound) {
			t.Fatalf("安全側で不存在扱いのはず: %v", err)
		}
	})

	t.Run("既存プロバイダ行は無変更", func(t *testing.T) {
		svc := New(&fakeStore{}, exists)
		saved, err := svc.Update(usermodelsstore.Data{
			Added: []models.UserModel{{ID: "my-gemini-model"}},
		})
		if err != nil || saved.Added[0].ID != "my-gemini-model" {
			t.Fatalf("既存行の検証が変わっている: %+v err=%v", saved, err)
		}
	})
}

func TestNewSyncsStoredProviderOverrides(t *testing.T) {
	store := &fakeStore{data: usermodelsstore.Data{
		Added: []models.UserModel{{ID: "boot-model", Provider: "antigravity"}},
	}}
	defer models.SetUserKinds(nil)

	New(store, nil)
	if got := models.KindOf("boot-model"); got != models.KindAntigravity {
		t.Errorf("起動時同期漏れ: %q", got)
	}
}

func TestGeminiAliases(t *testing.T) {
	store := &fakeStore{data: usermodelsstore.Data{
		Added: []models.UserModel{
			{ID: "flash4-think", GeminiBase: "gemini-4.0-flash", ThinkingLevel: "high"},
			{ID: "plain-model"},
		},
	}}
	svc := New(store, nil)
	aliases, err := svc.GeminiAliases()
	if err != nil {
		t.Fatalf("GeminiAliases failed: %v", err)
	}
	if len(aliases) != 1 {
		t.Fatalf("aliases length = %d, want 1", len(aliases))
	}
	got := aliases["flash4-think"]
	if got.BaseModel != "gemini-4.0-flash" || got.Level != "HIGH" {
		t.Errorf("alias = %+v, want BaseModel=gemini-4.0-flash Level=HIGH", got)
	}
}

func TestMergedUsesStoreData(t *testing.T) {
	store := &fakeStore{data: usermodelsstore.Data{
		Added:  []models.UserModel{{ID: "my-model"}},
		Hidden: []string{"gemini-2.5-flash"},
	}}
	svc := New(store, nil)
	merged, err := svc.Merged()
	if err != nil {
		t.Fatalf("Merged failed: %v", err)
	}
	var hasAdded, hasHidden bool
	for _, m := range merged {
		if m.ID == "my-model" {
			hasAdded = true
		}
		if m.ID == "gemini-2.5-flash" {
			hasHidden = true
		}
	}
	if !hasAdded || hasHidden {
		t.Errorf("マージ結果が不正: hasAdded=%v hasHidden=%v", hasAdded, hasHidden)
	}
}
