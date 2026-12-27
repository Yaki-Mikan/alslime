package sessions

import (
	"errors"
	"strings"

	"alslime/internal/i18n"
)

var (
	// ErrSummaryNotFound は対象の要約が存在しない場合のエラー。
	ErrSummaryNotFound = errors.New(i18n.KeyErrorSummaryNotFound)
	// ErrSummaryContentRequired は要約文が空の場合のエラー。
	ErrSummaryContentRequired = errors.New(i18n.KeyErrorSummaryContentRequired)
)

// Summary は会話の途中までをまとめた要約。
//
// 元の発言は Messages に全文残し、要約は別に持つ。Messages へ発言として挟むと
// 件数から決まる発言の番号がずれ、番号で保存している画像や音声が別の発言に付く。
type Summary struct {
	ID string `json:"id"`
	// ThroughMessageID は要約に含めた最後の発言。この直後からの会話は要約せずに渡す。
	ThroughMessageID string `json:"throughMessageId"`
	Content          string `json:"content"`
	Model            string `json:"model,omitempty"`
	CreatedAt        string `json:"createdAt"`
}

// SummaryTexts は要約を 1 往復の会話として渡すときの文言。
type SummaryTexts struct {
	// Intro は要約文の前に置く説明。
	Intro string
	// Ack は要約を読んだ AI 側の応答。
	Ack string
}

// ActiveSummary は有効な要約と、要約に含まれない最初の発言の位置を返す。
// 新しい要約から順に見て、位置の発言が残っている最初の 1 件を採用する。
func ActiveSummary(session UnifiedSession) (Summary, int, bool) {
	for i := len(session.Summaries) - 1; i >= 0; i-- {
		summary := session.Summaries[i]
		if strings.TrimSpace(summary.Content) == "" {
			continue
		}
		if at := messageIndex(session.Messages, summary.ThroughMessageID); at >= 0 {
			return summary, at + 1, true
		}
	}
	return Summary{}, 0, false
}

// MessagesForSend は AI へ渡す発言の一覧を返す。
// 有効な要約があれば、要約済みの発言を要約の 1 往復に置き換える。無ければ元の一覧をそのまま返す。
// 返した一覧は送信にだけ使い、保存しないこと。
func MessagesForSend(session UnifiedSession, texts SummaryTexts) []Message {
	summary, next, ok := ActiveSummary(session)
	if !ok {
		return session.Messages
	}
	through := session.Messages[next-1]
	user := Message{
		ID:        "summary-user-" + summary.ID,
		Role:      "user",
		Content:   texts.Intro + "\n\n" + summary.Content,
		Timestamp: through.Timestamp,
	}
	agent := Message{
		ID:        "summary-agent-" + summary.ID,
		Role:      "agent",
		Content:   texts.Ack,
		Model:     summary.Model,
		Timestamp: through.Timestamp,
	}
	// 作り直しは履歴の最後の応答や発言から会話内の時刻を決める。
	// 要約済みの最後の時刻を引き継ぎ、要約の前後で時刻が変わらないようにする。
	hasAgent, hasUserTime := false, false
	for i := next - 1; i >= 0 && !(hasAgent && hasUserTime); i-- {
		msg := session.Messages[i]
		if !hasAgent && msg.Role == "agent" {
			agent.SessionTime, agent.TurnTimes, hasAgent = msg.SessionTime, msg.TurnTimes, true
		}
		if !hasUserTime && msg.Role == "user" && msg.SessionTime != nil {
			user.SessionTime, hasUserTime = msg.SessionTime, true
		}
	}
	out := make([]Message, 0, len(session.Messages)-next+2)
	out = append(out, user, agent)
	return append(out, session.Messages[next:]...)
}

// SummaryRange は次に要約する発言の範囲 [start, end) を返す。
// 前の要約の続きから始め、最後に正常な応答が返った 1 往復より前までを対象にする。
// 要約できる応答が無ければ偽を返す。
func SummaryRange(session UnifiedSession) (start, end int, ok bool) {
	messages := session.Messages
	last := len(messages) - 1
	for last >= 0 && !isAnswer(messages[last]) {
		last--
	}
	for last >= 0 && messages[last].Role != "user" {
		last--
	}
	if last <= 0 {
		return 0, 0, false
	}
	if _, next, active := ActiveSummary(session); active {
		start = next
	}
	for i := start; i < last; i++ {
		if isAnswer(messages[i]) {
			return start, last, true
		}
	}
	return 0, 0, false
}

func isAnswer(msg Message) bool {
	return msg.Role == "agent" && msg.ErrorType == "" && strings.TrimSpace(msg.Content) != ""
}

func messageIndex(messages []Message, id string) int {
	if id == "" {
		return -1
	}
	for i := range messages {
		if messages[i].ID == id {
			return i
		}
	}
	return -1
}

// AddSummary は要約を追加する。要約した発言が残っていなければ追加しない。
func (s *Service) AddSummary(sessionID string, summary Summary) (UnifiedSession, error) {
	summary.Content = strings.TrimSpace(summary.Content)
	if summary.Content == "" {
		return UnifiedSession{}, ErrSummaryContentRequired
	}
	if summary.CreatedAt == "" {
		summary.CreatedAt = nowISO()
	}
	return s.Update(sessionID, func(session *UnifiedSession) error {
		if messageIndex(session.Messages, summary.ThroughMessageID) < 0 {
			return ErrMessageNotFound
		}
		session.Summaries = append(session.Summaries, summary)
		session.RebuildNative = true
		return nil
	})
}

// UpdateSummary は要約文を書き直す。
func (s *Service) UpdateSummary(sessionID, summaryID, content string) (UnifiedSession, error) {
	content = strings.TrimSpace(content)
	if content == "" {
		return UnifiedSession{}, ErrSummaryContentRequired
	}
	return s.Update(sessionID, func(session *UnifiedSession) error {
		for i := range session.Summaries {
			if session.Summaries[i].ID == summaryID {
				session.Summaries[i].Content = content
				return nil
			}
		}
		return ErrSummaryNotFound
	})
}

// DeleteSummary は要約を取り消す。残った要約があればそれが有効になり、無ければ全文を渡す状態に戻る。
func (s *Service) DeleteSummary(sessionID, summaryID string) (UnifiedSession, error) {
	return s.Update(sessionID, func(session *UnifiedSession) error {
		for i := range session.Summaries {
			if session.Summaries[i].ID == summaryID {
				session.Summaries = append(session.Summaries[:i:i], session.Summaries[i+1:]...)
				return nil
			}
		}
		return ErrSummaryNotFound
	})
}
