package globalsettings

import (
	"testing"

	"alslime/internal/storage/globalsettings"
	"alslime/internal/storage/paths"
)

func TestAntigravityReadMethod_保存した方式を返し無ければ空(t *testing.T) {
	svc := New(globalsettings.New(paths.NewResolver(t.TempDir())))
	if got := svc.AntigravityReadMethod(); got != "" {
		t.Fatalf("設定が無いのに %q を返した", got)
	}
	for _, tc := range []struct {
		value any
		want  string
	}{{"view_file", "view_file"}, {"read_file", "read_file"}, {true, ""}} {
		if _, err := svc.Update(map[string]any{AntigravityReadMethodKey: tc.value}); err != nil {
			t.Fatal(err)
		}
		if got := svc.AntigravityReadMethod(); got != tc.want {
			t.Fatalf("%v: got %q want %q", tc.value, got, tc.want)
		}
	}
}
