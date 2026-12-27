// Package frontend はビルド済みフロントエンドを Go バイナリへ同梱し、静的配信する。
//
// 配布版要件: フロントとバックエンドは分離配布せず、単一バイナリへ同梱する。
// dist/ 配下にビルド済み成果物（index.html・JS・CSS 等）を置き、embed で取り込む。
// source map は配布版に含めない（dist へ出力しない運用とする）。
//
// 骨格段階では dist/index.html はプレースホルダ。実フロントのビルド成果物が
// 用意できたら dist 配下を差し替える。
package frontend

import (
	"bytes"
	"compress/gzip"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"alslime/internal/config"
)

const indexFile = "index.html"

// Handler は同梱フロントを配信する http.Handler を返す。
//
// /api/* 以外のリクエストはフロントへフォールバックする。
// SPA を想定し、実ファイルが無いパスは index.html を返す。
//
// http.FileServer は index.html への直アクセスを "./" へリダイレクトする癖があり、
// SPA フォールバックと組み合わせるとリダイレクトループを起こす。これを避けるため、
// 実ファイルは自前で配信し、未ヒット時は index.html の中身を直接返す。
func Handler() (http.Handler, error) {
	sub, err := fs.Sub(frontendFS, frontendRoot)
	if err != nil {
		return nil, err
	}

	index, err := fs.ReadFile(sub, indexFile)
	if err != nil {
		return nil, err
	}

	// 縮めた中身は、最初に求められたときに作って使い回す（同梱ファイルは動作中に変わらない）。
	var compressed sync.Map

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// API パスはここに来ない想定だが、保険として弾く。
		if strings.HasPrefix(r.URL.Path, config.APIPrefix+"/") {
			http.NotFound(w, r)
			return
		}

		name := strings.TrimPrefix(r.URL.Path, "/")
		if name == "" {
			serveIndex(w, r, index)
			return
		}

		data, err := fs.ReadFile(sub, name)
		if err != nil {
			// 実ファイルが無ければ SPA ルートとみなし index.html を返す。
			serveIndex(w, r, index)
			return
		}

		if isCompressibleFile(name) && r.Header.Get("Range") == "" && AcceptsGzip(r) {
			zipped, ok := compressed.Load(name)
			if !ok {
				zipped, _ = compressed.LoadOrStore(name, gzipBytes(data))
			}
			if body := zipped.([]byte); len(body) < len(data) {
				if mime.TypeByExtension(path.Ext(name)) == "" {
					// 名前で種類が決まらないときに縮めた後の中身から推定されないよう、元の中身で決める。
					w.Header().Set("Content-Type", http.DetectContentType(data))
				}
				data = body
				w.Header().Set("Content-Encoding", "gzip")
				w.Header().Add("Vary", "Accept-Encoding")
				w.Header().Set("Content-Length", strconv.Itoa(len(data)))
			}
		}

		http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(data))
	}), nil
}

// AcceptsGzip は、要求元が gzip で縮めた応答を受け取れるかどうかを返す。
func AcceptsGzip(r *http.Request) bool {
	for _, item := range strings.Split(strings.Join(r.Header.Values("Accept-Encoding"), ","), ",") {
		name, params, _ := strings.Cut(item, ";")
		if !strings.EqualFold(strings.TrimSpace(name), "gzip") {
			continue
		}
		weight, found := strings.CutPrefix(strings.TrimSpace(params), "q=")
		if !found {
			return true
		}
		q, err := strconv.ParseFloat(strings.TrimSpace(weight), 64)
		return err == nil && q > 0
	}
	return false
}

// isCompressibleFile は縮める効果のある文字のファイルかどうかを名前で決める。
func isCompressibleFile(name string) bool {
	switch strings.ToLower(path.Ext(name)) {
	case ".js", ".css", ".html", ".svg", ".json", ".webmanifest", ".txt":
		return true
	}
	return false
}

func gzipBytes(data []byte) []byte {
	var out bytes.Buffer
	w, _ := gzip.NewWriterLevel(&out, gzip.BestCompression)
	_, _ = w.Write(data)
	_ = w.Close()
	return out.Bytes()
}

// serveIndex は index.html を 200 で返す。
func serveIndex(w http.ResponseWriter, _ *http.Request, index []byte) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, bytes.NewReader(index))
}
