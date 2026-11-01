package aiusage

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

var errNoLimits = errors.New("利用制限の情報が無い")

// parseAntigravity は `agy -p "/usage" --output-format json` の出力を読む。
//
// 組ごとの buckets から 5 時間・1 週間の制限を拾う。残りの割合が無い制限
// （無効になった制限など）と、5 時間・1 週間以外の制限は読み飛ばす。
func parseAntigravity(stdout string) ([]Group, error) {
	var out struct {
		Status  string `json:"status"`
		Command struct {
			Name string `json:"name"`
			Data struct {
				Groups []struct {
					Name    string `json:"name"`
					Buckets []struct {
						Window            string   `json:"window"`
						RemainingFraction *float64 `json:"remaining_fraction"`
						ResetTime         string   `json:"reset_time"`
					} `json:"buckets"`
				} `json:"groups"`
			} `json:"data"`
		} `json:"command"`
	}
	if err := decodeFrom(stdout, '{', &out); err != nil {
		return nil, err
	}
	if out.Status != "SUCCESS" {
		return nil, fmt.Errorf("status が %q", out.Status)
	}
	if out.Command.Name != "usage" {
		return nil, fmt.Errorf("命令として処理されていない（command.name=%q）", out.Command.Name)
	}

	var groups []Group
	for _, g := range out.Command.Data.Groups {
		group := Group{Kind: antigravityGroupKind(g.Name), Label: strings.TrimSpace(g.Name)}
		for _, b := range g.Buckets {
			window, ok := toWindow(b.Window)
			if !ok || b.RemainingFraction == nil {
				continue
			}
			group.Windows = append(group.Windows, WindowUsage{
				Window:    window,
				Remaining: clamp01(*b.RemainingFraction),
				ResetsAt:  normalizeTime(b.ResetTime),
			})
		}
		if len(group.Windows) > 0 {
			groups = append(groups, group)
		}
	}
	if len(groups) == 0 {
		return nil, errNoLimits
	}
	return groups, nil
}

// antigravityGroupKind は組の名前から組の種類を決める。
// Argon の組の名前は「Gemini」も含むため、先に Argon を見る。
func antigravityGroupKind(name string) GroupKind {
	lower := strings.ToLower(name)
	switch {
	case strings.Contains(lower, "argon"):
		return GroupArgon
	case strings.Contains(lower, "claude"), strings.Contains(lower, "gpt"):
		return GroupClaudeGPT
	case strings.Contains(lower, "gemini"):
		return GroupGemini
	default:
		return GroupOther
	}
}

func toWindow(value string) (Window, bool) {
	switch Window(value) {
	case WindowFiveHour:
		return WindowFiveHour, true
	case WindowWeekly:
		return WindowWeekly, true
	default:
		return "", false
	}
}

type claudeLimit struct {
	Kind     string   `json:"kind"`
	Percent  *float64 `json:"percent"`
	ResetsAt string   `json:"resets_at"`
	Scope    *struct {
		Model *struct {
			DisplayName string `json:"display_name"`
		} `json:"model"`
	} `json:"scope"`
}

type claudeEvent struct {
	Type         string  `json:"type"`
	LocalCommand *string `json:"local_command"`
	UsageReport  *struct {
		RateLimits *struct {
			Limits []claudeLimit `json:"limits"`
		} `json:"rate_limits"`
	} `json:"usage_report"`
}

// parseClaude は `claude -p "/usage" --output-format json` の出力（出来事の配列）を読む。
//
// result の local_command が usage でなければ、命令として扱われず AI へ送られたものとして失敗にする。
// session は全モデル共通の 5 時間、weekly_all は全モデル共通の 1 週間、
// weekly_scoped はモデル専用の 1 週間として読む。percent は使った割合なので残りへ直す。
func parseClaude(stdout string) ([]Group, error) {
	var events []claudeEvent
	if err := decodeFrom(stdout, '[', &events); err != nil {
		return nil, err
	}

	handledAsCommand := false
	var limits []claudeLimit
	found := false
	for _, e := range events {
		if e.Type == "result" {
			if e.LocalCommand == nil || *e.LocalCommand != "usage" {
				return nil, errors.New("命令として処理されず AI へ送られた")
			}
			handledAsCommand = true
		}
		if e.UsageReport != nil && e.UsageReport.RateLimits != nil {
			limits = e.UsageReport.RateLimits.Limits
			found = true
		}
	}
	if !handledAsCommand {
		return nil, errors.New("result が無い")
	}
	if !found {
		return nil, errNoLimits
	}

	all := Group{Kind: GroupAll}
	var scoped []Group
	scopedIndex := map[string]int{}
	for _, l := range limits {
		if l.Percent == nil {
			continue
		}
		usage := WindowUsage{
			Remaining: clamp01((100 - *l.Percent) / 100),
			ResetsAt:  normalizeTime(l.ResetsAt),
		}
		switch l.Kind {
		case "session":
			usage.Window = WindowFiveHour
			all.Windows = append(all.Windows, usage)
		case "weekly_all":
			usage.Window = WindowWeekly
			all.Windows = append(all.Windows, usage)
		case "weekly_scoped":
			if l.Scope == nil || l.Scope.Model == nil || strings.TrimSpace(l.Scope.Model.DisplayName) == "" {
				continue
			}
			name := strings.TrimSpace(l.Scope.Model.DisplayName)
			usage.Window = WindowWeekly
			i, ok := scopedIndex[name]
			if !ok {
				i = len(scoped)
				scopedIndex[name] = i
				scoped = append(scoped, Group{Kind: GroupModel, Label: name})
			}
			scoped[i].Windows = append(scoped[i].Windows, usage)
		}
	}

	var groups []Group
	if len(all.Windows) > 0 {
		groups = append(groups, all)
	}
	groups = append(groups, scoped...)
	if len(groups) == 0 {
		return nil, errNoLimits
	}
	return groups, nil
}

// decodeFrom は出力の中の最初の open から JSON を 1 つ読む（前に余計な行が出ても読めるように）。
func decodeFrom(stdout string, open byte, v any) error {
	i := strings.IndexByte(stdout, open)
	if i < 0 {
		return errors.New("JSON が無い")
	}
	return json.NewDecoder(strings.NewReader(stdout[i:])).Decode(v)
}

// normalizeTime は日時を UTC の RFC3339 へそろえる。Claude は秒の小数を 6 桁で返すため、
// 画面側の日時の読み取りに頼らずここで直す。読めなければ空を返す。
func normalizeTime(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	t, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

func clamp01(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}
