package appearancejobs

import "testing"

func TestIsValidProvider_Museを受け付ける(t *testing.T) {
	for _, p := range []string{ProviderGemini, ProviderClaude, ProviderAntigravity, ProviderMuse, ProviderOpenAICompat} {
		if !IsValidProvider(p) {
			t.Fatalf("IsValidProvider(%q)=false", p)
		}
	}
	if IsValidProvider("museum") || IsValidProvider("") {
		t.Fatal("unknown provider accepted")
	}
}
