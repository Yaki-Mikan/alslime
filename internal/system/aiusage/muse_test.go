package aiusage

import (
	"context"
	"testing"
	"time"

	"alslime/internal/coreapi"
)

func TestFetch_Museは保存された値から組む(t *testing.T) {
	now := time.Date(2026, 10, 25, 3, 0, 0, 0, time.UTC)
	f := New(notFound, notFound)
	f.Now = func() time.Time { return now }
	f.WithMuseUsage(func() (coreapi.MuseUsage, bool) {
		return coreapi.MuseUsage{
			WindowUsedPercent: 55,
			WindowResetsAtMs:  now.Add(2 * time.Hour).UnixMilli(),
			WeeklyUsedPercent: 119,
			WeeklyResetsAtMs:  now.Add(24 * time.Hour).UnixMilli(),
			ObservedAtMs:      now.UnixMilli(),
		}, true
	})
	result := f.Fetch(context.Background())
	if len(result.Providers) != 1 || result.Providers[0].Provider != ProviderMuse {
		t.Fatalf("providers=%#v", result.Providers)
	}
	groups := result.Providers[0].Groups
	if len(groups) != 1 || groups[0].Kind != GroupAll || len(groups[0].Windows) != 2 {
		t.Fatalf("groups=%#v", groups)
	}
	five := groups[0].Windows[0]
	if five.Window != WindowFiveHour || five.Remaining != 0.45 || five.ResetsAt != now.Add(2*time.Hour).Format(time.RFC3339) {
		t.Fatalf("five=%#v", five)
	}
	// 100% を超える使用率は残り 0 に丸める。
	weekly := groups[0].Windows[1]
	if weekly.Window != WindowWeekly || weekly.Remaining != 0 {
		t.Fatalf("weekly=%#v", weekly)
	}
}

func TestFetch_Museの枠が戻る時刻を過ぎた値もそのまま返す(t *testing.T) {
	now := time.Date(2026, 10, 25, 3, 0, 0, 0, time.UTC)
	f := New(notFound, notFound)
	f.Now = func() time.Time { return now }
	f.WithMuseUsage(func() (coreapi.MuseUsage, bool) {
		return coreapi.MuseUsage{
			WindowUsedPercent: 100,
			WindowResetsAtMs:  now.Add(-time.Minute).UnixMilli(),
			WeeklyUsedPercent: 30,
			WeeklyResetsAtMs:  now.Add(time.Hour).UnixMilli(),
			ObservedAtMs:      now.Add(-6 * time.Hour).UnixMilli(),
		}, true
	})
	windows := f.Fetch(context.Background()).Providers[0].Groups[0].Windows
	// 時刻による置き換えはしない（保存した使用率と回復時刻をそのまま返す）。
	if windows[0].Remaining != 0 || windows[0].ResetsAt != now.Add(-time.Minute).UTC().Format(time.RFC3339) {
		t.Fatalf("expired window=%#v", windows[0])
	}
	if windows[1].Remaining != 0.7 {
		t.Fatalf("weekly=%#v", windows[1])
	}
}

func TestFetch_Museの保存が無ければ含めない(t *testing.T) {
	f := New(notFound, notFound)
	if got := f.Fetch(context.Background()); len(got.Providers) != 0 {
		t.Fatalf("providers=%#v", got.Providers)
	}
	f.WithMuseUsage(func() (coreapi.MuseUsage, bool) { return coreapi.MuseUsage{}, false })
	if got := f.Fetch(context.Background()); len(got.Providers) != 0 {
		t.Fatalf("providers=%#v", got.Providers)
	}
}
