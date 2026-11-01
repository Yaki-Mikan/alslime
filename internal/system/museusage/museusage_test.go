package museusage

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"alslime/internal/coreapi"
)

func TestStore_保存と読み出し(t *testing.T) {
	root := t.TempDir()
	s := NewStore(root)
	if _, ok := s.Load(); ok {
		t.Fatal("empty store returned ok")
	}
	s.Record(coreapi.MuseUsage{WindowUsedPercent: 12, ObservedAtMs: 5})
	got, ok := s.Load()
	if !ok || got.WindowUsedPercent != 12 || got.ObservedAtMs != 5 {
		t.Fatalf("got=%#v ok=%v", got, ok)
	}
	// 一時ファイルは残らない。
	entries, _ := os.ReadDir(filepath.Dir(s.path))
	if len(entries) != 1 {
		t.Fatalf("entries=%d", len(entries))
	}
}

func TestStore_別のStoreから同時に書いても壊れない(t *testing.T) {
	root := t.TempDir()
	a := NewStore(root)
	b := NewStore(root)
	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(2)
		go func(i int) {
			defer wg.Done()
			a.Record(coreapi.MuseUsage{WindowUsedPercent: float64(i), ObservedAtMs: 1})
		}(i)
		go func(i int) {
			defer wg.Done()
			// 長さの違う値を混ぜる。
			b.Record(coreapi.MuseUsage{WindowUsedPercent: 1000000 + float64(i), WeeklyUsedPercent: 123456.789, WeeklyResetsAtMs: 1792972800000, ObservedAtMs: 2})
		}(i)
	}
	wg.Wait()
	data, err := os.ReadFile(a.path)
	if err != nil {
		t.Fatal(err)
	}
	var usage coreapi.MuseUsage
	if err := json.Unmarshal(data, &usage); err != nil {
		t.Fatalf("json broken: %v: %s", err, data)
	}
	if usage.ObservedAtMs != 1 && usage.ObservedAtMs != 2 {
		t.Fatalf("unexpected content: %#v", usage)
	}
	entries, _ := os.ReadDir(filepath.Dir(a.path))
	if len(entries) != 1 {
		t.Fatalf("temp files remain: %d", len(entries))
	}
}
