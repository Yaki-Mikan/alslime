package app

import (
	"compress/gzip"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"alslime/internal/frontend"
)

// compressMinBytes より小さい応答は、縮めても得が無いのでそのまま送る。
const compressMinBytes = 1024

var gzipWriters = sync.Pool{New: func() any {
	// 会話の履歴など毎回変わる応答に使うため、縮み方より速さを優先する。
	w, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed)
	return w
}}

// compressResponses は文字の応答を gzip で縮めて送る。
//
// 画像・音声など既に縮んでいるもの、一部分だけの要求、既に縮めてある応答、
// 生成の途中経過を少しずつ送る応答（text/event-stream）には手を付けない。
func compressResponses(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead || r.Header.Get("Range") != "" || r.Header.Get("Upgrade") != "" || !frontend.AcceptsGzip(r) {
			next.ServeHTTP(w, r)
			return
		}
		cw := &compressWriter{ResponseWriter: w}
		next.ServeHTTP(cw, r)
		// 途中で panic したときは締めくくらない（途中で切れた応答を正しく終わったように見せないため）。
		cw.finish()
	})
}

// compressWriter は、縮めるかどうかを決められるだけの本文が届くまで送り出しを待つ。
type compressWriter struct {
	http.ResponseWriter
	status  int
	pending []byte
	decided bool
	gz      *gzip.Writer
}

func (w *compressWriter) WriteHeader(status int) {
	if w.decided || w.status != 0 {
		return
	}
	if status >= 100 && status < 200 {
		w.ResponseWriter.WriteHeader(status)
		return
	}
	w.status = status
	if !w.mayCompress() {
		w.start(false)
	}
}

func (w *compressWriter) Write(data []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	if !w.decided {
		w.pending = append(w.pending, data...)
		if len(w.pending) < compressMinBytes {
			return len(data), nil
		}
		if err := w.start(true); err != nil {
			return 0, err
		}
		return len(data), nil
	}
	if w.gz != nil {
		return w.gz.Write(data)
	}
	return w.ResponseWriter.Write(data)
}

// Flush は途中まで書いた分を今すぐ送り出す。縮めるか決まる前なら、そのままの形で送り始める。
func (w *compressWriter) Flush() {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	if !w.decided {
		_ = w.start(false)
	}
	if w.gz != nil {
		_ = w.gz.Flush()
	}
	_ = http.NewResponseController(w.ResponseWriter).Flush()
}

// Unwrap は http.ResponseController が元の ResponseWriter の機能を使えるようにする。
func (w *compressWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// mayCompress は、本文を見る前にヘッダーだけで縮める候補かどうかを決める。
func (w *compressWriter) mayCompress() bool {
	header := w.Header()
	switch w.status {
	case http.StatusNoContent, http.StatusNotModified, http.StatusPartialContent:
		return false
	}
	if header.Get("Content-Encoding") != "" {
		return false
	}
	if length, err := strconv.ParseInt(header.Get("Content-Length"), 10, 64); err == nil && length < compressMinBytes {
		return false
	}
	contentType := header.Get("Content-Type")
	return contentType == "" || isTextContent(contentType)
}

// start は送り方を決め、待たせていた分を送る。
func (w *compressWriter) start(compress bool) error {
	w.decided = true
	header := w.Header()
	if len(w.pending) > 0 && header.Get("Content-Type") == "" {
		// 縮めた後の中身から種類を推定されないよう、元の中身で決めておく。
		header.Set("Content-Type", http.DetectContentType(w.pending))
	}
	if compress && isTextContent(header.Get("Content-Type")) {
		header.Set("Content-Encoding", "gzip")
		header.Add("Vary", "Accept-Encoding")
		header.Del("Content-Length")
		header.Del("Accept-Ranges")
		w.gz = gzipWriters.Get().(*gzip.Writer)
		w.gz.Reset(w.ResponseWriter)
	}
	w.ResponseWriter.WriteHeader(w.status)
	pending := w.pending
	w.pending = nil
	if len(pending) == 0 {
		return nil
	}
	var err error
	if w.gz != nil {
		_, err = w.gz.Write(pending)
	} else {
		_, err = w.ResponseWriter.Write(pending)
	}
	return err
}

func (w *compressWriter) finish() {
	if !w.decided {
		if w.status == 0 {
			return
		}
		_ = w.start(false)
	}
	if w.gz != nil {
		_ = w.gz.Close()
		w.gz.Reset(io.Discard)
		gzipWriters.Put(w.gz)
		w.gz = nil
	}
}

// isTextContent は縮める効果のある文字のデータかどうかを返す。
func isTextContent(contentType string) bool {
	mediaType, _, err := mime.ParseMediaType(contentType)
	if err != nil {
		return false
	}
	if strings.HasPrefix(mediaType, "text/") {
		return mediaType != "text/event-stream"
	}
	switch mediaType {
	case "application/json", "application/javascript", "application/xml":
		return true
	}
	return strings.HasSuffix(mediaType, "+json") || strings.HasSuffix(mediaType, "+xml")
}
