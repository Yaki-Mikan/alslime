package models

import (
	"slices"
	"testing"
)

// sampleMuseCatalog は本体の model/list を保存した形（spark-1.2 は max が無い）。
var sampleMuseCatalog = []MuseModel{
	{ID: "muse-wonder-1.0", Label: "muse-wonder-1.0", Default: true, Efforts: []string{"minimal", "low", "medium", "high", "xhigh", "max"}},
	{ID: "muse-spark-1.3", Label: "muse-spark-1.3", Efforts: []string{"minimal", "low", "medium", "high", "xhigh", "max"}},
	{ID: "muse-spark-1.2", Label: "muse-spark-1.2", Efforts: []string{"minimal", "low", "medium", "high", "xhigh"}},
}

func withMuseCatalog(t *testing.T, list []MuseModel) {
	t.Helper()
	SetMuseCatalog(list)
	t.Cleanup(func() { SetMuseCatalog(nil) })
}

func museIDs(list []Model) []string {
	ids := []string{}
	for _, m := range list {
		if m.Provider == KindMuse {
			ids = append(ids, m.ID)
		}
	}
	return ids
}

func TestKindOf_Museは既定の項目と接頭辞と本体の一覧で判定する(t *testing.T) {
	withMuseCatalog(t, []MuseModel{{ID: "wonder-next", Label: "wonder-next"}})
	for _, id := range []string{MuseDefaultModelID, "muse-wonder-1.0", "muse-spark-1.2", "wonder-next"} {
		if got := KindOf(id); got != KindMuse {
			t.Fatalf("KindOf(%q)=%q", id, got)
		}
	}
	if got := KindOf("museum-1"); got != KindGemini {
		t.Fatalf("muse- で始まらず一覧にも無い ID は既定（gemini）のはず: %q", got)
	}
	if kind, ok := ParseKind("muse"); !ok || kind != KindMuse {
		t.Fatalf("ParseKind(muse)=%q ok=%v", kind, ok)
	}
}

func TestBuiltIn_一覧が無ければMuseは既定の項目だけ(t *testing.T) {
	withMuseCatalog(t, nil)
	list := BuiltIn()
	if got := museIDs(list); !slices.Equal(got, []string{MuseDefaultModelID}) {
		t.Fatalf("muse ids=%v", got)
	}
	for _, m := range list {
		if m.ID == MuseDefaultModelID && (m.Name != museDefaultName || len(m.Efforts) != 0) {
			t.Fatalf("default entry=%#v", m)
		}
	}
}

func TestBuiltIn_本体の一覧をClaudeの後ろAntigravityの前に既定の項目を先頭にして並べる(t *testing.T) {
	withMuseCatalog(t, sampleMuseCatalog)
	list := BuiltIn()
	if got := museIDs(list); !slices.Equal(got, []string{MuseDefaultModelID, "muse-wonder-1.0", "muse-spark-1.3", "muse-spark-1.2"}) {
		t.Fatalf("muse ids=%v", got)
	}
	first := slices.IndexFunc(list, func(m Model) bool { return m.Provider == KindMuse })
	if list[first-1].Provider != KindClaude || list[first+4].Provider != KindAntigravity {
		t.Fatalf("position: before=%#v after=%#v", list[first-1], list[first+4])
	}
	def := list[first]
	if def.Name != museDefaultName+" (muse-wonder-1.0)" || !slices.Equal(def.Efforts, sampleMuseCatalog[0].Efforts) {
		t.Fatalf("default entry=%#v", def)
	}
	spark12 := list[first+3]
	if spark12.Name != "muse-spark-1.2" || slices.Contains(spark12.Efforts, "max") || len(spark12.ThinkingLevels) != 0 {
		t.Fatalf("spark-1.2=%#v", spark12)
	}
	// 返した一覧を書き換えても、登録済みの一覧は変わらない。
	spark12.Efforts[0] = "changed"
	if MuseEffortsFor("muse-spark-1.2")[0] != "minimal" {
		t.Fatal("catalog must not be shared with callers")
	}
}

func TestMerge_Museのモデルも内蔵と同じく隠せて内蔵IDに入る(t *testing.T) {
	withMuseCatalog(t, sampleMuseCatalog)
	merged := Merge(nil, []string{"muse-spark-1.3"})
	if got := museIDs(merged); !slices.Equal(got, []string{MuseDefaultModelID, "muse-wonder-1.0", "muse-spark-1.2"}) {
		t.Fatalf("muse ids=%v", got)
	}
	ids := BuiltInIDs()
	if !ids[MuseDefaultModelID] || !ids["muse-spark-1.2"] {
		t.Fatalf("builtin ids=%v", ids)
	}
}

func TestMuseEffortsIn_既定の項目は本体の既定のモデルの段階(t *testing.T) {
	for _, tc := range []struct {
		id   string
		want []string
	}{
		{MuseDefaultModelID, sampleMuseCatalog[0].Efforts},
		{"", sampleMuseCatalog[0].Efforts},
		{"muse-spark-1.2", sampleMuseCatalog[2].Efforts},
		{"muse-unknown", nil},
	} {
		if got := MuseEffortsIn(sampleMuseCatalog, tc.id); !slices.Equal(got, tc.want) {
			t.Fatalf("MuseEffortsIn(%q)=%v want %v", tc.id, got, tc.want)
		}
	}
	if got := MuseEffortsIn(nil, MuseDefaultModelID); got != nil {
		t.Fatalf("no catalog: %v", got)
	}
}

func TestNormalizeMuseEffort_モデルで選べる段階だけを通す(t *testing.T) {
	efforts := sampleMuseCatalog[2].Efforts
	for _, tc := range []struct{ in, want string }{
		{"xhigh", "xhigh"},
		{" HIGH ", "high"},
		{"max", ""},
		{"", ""},
		{"ultra", ""},
	} {
		if got := NormalizeMuseEffort(efforts, tc.in); got != tc.want {
			t.Fatalf("NormalizeMuseEffort(%q)=%q want %q", tc.in, got, tc.want)
		}
	}
	if got := NormalizeMuseEffort(nil, "high"); got != "" {
		t.Fatalf("no efforts: %q", got)
	}
	if got := CleanMuseEffort(" MAX "); got != "max" {
		t.Fatalf("CleanMuseEffort=%q", got)
	}
}
