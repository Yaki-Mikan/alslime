package sessions

import (
	"testing"

	"alslime/internal/storage/paths"
)

func TestModelTypeFromModelID_Muse(t *testing.T) {
	if got := ModelTypeFromModelID("muse-wonder-1.0"); got != ModelMuse {
		t.Fatalf("got=%q", got)
	}
	if got := ModelTypeFromModelID("claude-opus-5-5"); got != ModelClaude {
		t.Fatalf("claude got=%q", got)
	}
}

func TestLiveNativeSessionIDs_MuseのBindingを集める(t *testing.T) {
	root := testRoot(t)
	service := New(paths.NewResolver(root))
	session := testSession("session-muse")
	session.Bindings.Muse = &Binding{NativeSessionID: "native-muse-1"}
	session.Bindings.ActiveModelType = ModelMuse
	if err := service.Save(session); err != nil {
		t.Fatalf("Save: %v", err)
	}
	live, err := service.LiveNativeSessionIDs()
	if err != nil {
		t.Fatalf("LiveNativeSessionIDs: %v", err)
	}
	if _, ok := live[ModelMuse]["native-muse-1"]; !ok {
		t.Fatalf("muse native id missing: %#v", live)
	}
	// 読み直しても Binding が残る。
	loaded, err := service.Read("session-muse")
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	if loaded.Bindings.Muse == nil || loaded.Bindings.Muse.NativeSessionID != "native-muse-1" || loaded.Bindings.ActiveModelType != ModelMuse {
		t.Fatalf("bindings=%#v", loaded.Bindings)
	}
}
