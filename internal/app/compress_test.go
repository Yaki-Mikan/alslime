package app

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"alslime/internal/frontend"
)

func compressGet(t *testing.T, target string, headers map[string]string) (*http.Response, []byte) {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, target, nil)
	if err != nil {
		t.Fatal(err)
	}
	for key, value := range headers {
		req.Header.Set(key, value)
	}
	// 自動で元へ戻されると縮めたかどうかを確かめられないため、切っておく。
	client := &http.Client{Transport: &http.Transport{DisableCompression: true}, Timeout: 10 * time.Second}
	res, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return res, body
}

func gunzip(t *testing.T, data []byte) []byte {
	t.Helper()
	reader, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	out, err := io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func TestCompressResponses(t *testing.T) {
	long := []byte(strings.Repeat(`{"本文":"おはよう"}`, 500))
	file := filepath.Join(t.TempDir(), "image.png")
	if err := os.WriteFile(file, long, 0o600); err != nil {
		t.Fatal(err)
	}
	write := func(contentType string, status int, body []byte) http.HandlerFunc {
		return func(w http.ResponseWriter, _ *http.Request) {
			if contentType != "" {
				w.Header().Set("Content-Type", contentType)
			}
			if status != 0 {
				w.WriteHeader(status)
			}
			// 小分けに書いても同じ内容になること。
			for rest := body; len(rest) > 0; {
				n := min(700, len(rest))
				_, _ = w.Write(rest[:n])
				rest = rest[n:]
			}
		}
	}
	mux := http.NewServeMux()
	mux.Handle("/json", write("application/json; charset=utf-8", 0, long))
	mux.Handle("/error", write("application/json", http.StatusBadRequest, long))
	mux.Handle("/untyped", write("", 0, long))
	mux.Handle("/short", write("application/json", 0, []byte(`{"a":1}`)))
	mux.Handle("/audio", write("audio/wav", 0, long))
	mux.Handle("/events", write("text/event-stream; charset=utf-8", 0, long))
	mux.Handle("/none", write("", http.StatusNoContent, nil))
	mux.HandleFunc("/file", func(w http.ResponseWriter, r *http.Request) { http.ServeFile(w, r, file) })
	mux.HandleFunc("/encoded", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Content-Encoding", "br")
		_, _ = w.Write(long)
	})
	server := httptest.NewServer(compressResponses(mux))
	defer server.Close()

	accept := map[string]string{"Accept-Encoding": "gzip, deflate, br"}
	for _, tc := range []struct {
		path     string
		headers  map[string]string
		encoding string
		status   int
		want     []byte
	}{
		{"/json", accept, "gzip", 200, long},
		{"/error", accept, "gzip", 400, long},
		{"/untyped", accept, "gzip", 200, long},
		{"/json", nil, "", 200, long},
		{"/json", map[string]string{"Accept-Encoding": "gzip;q=0"}, "", 200, long},
		{"/json", map[string]string{"Accept-Encoding": "gzip", "Range": "bytes=0-9"}, "", 200, long},
		{"/short", accept, "", 200, []byte(`{"a":1}`)},
		{"/audio", accept, "", 200, long},
		{"/events", accept, "", 200, long},
		{"/none", accept, "", 204, nil},
		{"/file", accept, "", 200, long},
		{"/file", map[string]string{"Accept-Encoding": "gzip", "Range": "bytes=0-9"}, "", 206, long[:10]},
		{"/encoded", accept, "br", 200, long},
	} {
		name := fmt.Sprintf("%s %v", tc.path, tc.headers)
		res, body := compressGet(t, server.URL+tc.path, tc.headers)
		if res.StatusCode != tc.status || res.Header.Get("Content-Encoding") != tc.encoding {
			t.Fatalf("%s: status=%d encoding=%q", name, res.StatusCode, res.Header.Get("Content-Encoding"))
		}
		if tc.encoding == "gzip" {
			if len(body) >= len(tc.want) {
				t.Fatalf("%s: 縮んでいない（%d バイト）", name, len(body))
			}
			body = gunzip(t, body)
		}
		if !bytes.Equal(body, tc.want) {
			t.Fatalf("%s: 内容が変わった", name)
		}
	}
	if res, _ := compressGet(t, server.URL+"/untyped", accept); !strings.HasPrefix(res.Header.Get("Content-Type"), "text/plain") {
		t.Fatalf("種類の推定が変わった: %q", res.Header.Get("Content-Type"))
	}
}

// 少しずつ送る応答は、モジュールからの中継を通っても 1 件ずつ届く。
func TestCompressResponses_途中経過はすぐ届く(t *testing.T) {
	for _, contentType := range []string{"text/event-stream", "application/json"} {
		release := make(chan struct{})
		module := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", contentType)
			_, _ = io.WriteString(w, "一つ目\n")
			w.(http.Flusher).Flush()
			<-release
			_, _ = io.WriteString(w, "二つ目\n")
		}))
		target, err := url.Parse(module.URL)
		if err != nil {
			t.Fatal(err)
		}
		proxy := httputil.NewSingleHostReverseProxy(target)
		proxy.FlushInterval = -1
		server := httptest.NewServer(compressResponses(proxy))

		// 届かずに止まったときは、待ち切れにして失敗させる。
		timer := time.AfterFunc(10*time.Second, func() { server.CloseClientConnections() })
		res, err := http.Get(server.URL)
		if err != nil {
			t.Fatal(err)
		}
		reader := bufio.NewReader(res.Body)
		if line, err := reader.ReadString('\n'); err != nil || line != "一つ目\n" {
			t.Fatalf("%s: 送り終わる前に届かない: %q %v", contentType, line, err)
		}
		close(release)
		if line, err := reader.ReadString('\n'); err != nil || line != "二つ目\n" {
			t.Fatalf("%s: 続きが届かない: %q %v", contentType, line, err)
		}
		timer.Stop()
		res.Body.Close()
		server.Close()
		module.Close()
	}
}

// 画面のファイルは、縮めたものを元へ戻すと縮めない応答と同じになる。
func TestCompressResponses_画面のファイル(t *testing.T) {
	handler, err := frontend.Handler()
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(compressResponses(handler))
	defer server.Close()
	_, index := compressGet(t, server.URL+"/", nil)
	paths := []string{"/", "/無い画面"}
	for _, part := range strings.Split(string(index), `"`) {
		if strings.HasPrefix(part, "/assets/") || strings.HasSuffix(part, ".webmanifest") {
			paths = append(paths, "/"+strings.TrimPrefix(part, "/"))
		}
	}
	for _, path := range paths {
		plainRes, plain := compressGet(t, server.URL+path, nil)
		// 2 回目は使い回した中身を返す。
		for range 2 {
			res, body := compressGet(t, server.URL+path, map[string]string{"Accept-Encoding": "gzip"})
			if res.Header.Get("Content-Encoding") == "gzip" {
				body = gunzip(t, body)
			}
			if !bytes.Equal(body, plain) || res.Header.Get("Content-Type") != plainRes.Header.Get("Content-Type") {
				t.Fatalf("%s: 縮める前と違う", path)
			}
			t.Logf("%s: %q %d → %s", path, res.Header.Get("Content-Encoding"), len(plain), res.Header.Get("Content-Length"))
		}
	}
}
