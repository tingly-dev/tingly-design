package design

import (
	"bufio"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// A participant announces what it is reading: every open editor hears a read pointer; a bad announcement is refused.
func TestPointerAnnounce(t *testing.T) {
	h := fixture(t, "secret")
	srv := httptest.NewServer(h)
	defer srv.Close()
	client := &http.Client{Timeout: 3 * time.Second}
	res, err := client.Get(srv.URL + prefix + "events?token=secret")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	reader := bufio.NewReader(res.Body)
	for i := 0; i < 3; i++ { // hello, data, blank line
		if _, err := reader.ReadString('\n'); err != nil {
			t.Fatal(err)
		}
	}
	check(t, request(h, "POST", prefix+"pointer", `{"participant":{"id":"mcp","actor":"external"},"file":"slides/a.html","mode":"read","what":"look"}`, "secret"), 200, "ok")
	got, err := reader.ReadString('\n')
	if err != nil || !strings.Contains(got, `"type":"pointer"`) || !strings.Contains(got, `"mode":"read"`) || !strings.Contains(got, `"what":"look"`) {
		t.Fatalf("%s %v", got, err)
	}
	// a read may look at the project as a whole; a write needs a real path; a bad participant is refused
	check(t, request(h, "POST", prefix+"pointer", `{"participant":{"id":"mcp"},"file":"","mode":"read"}`, "secret"), 200, "ok")
	check(t, request(h, "POST", prefix+"pointer", `{"participant":{"id":"mcp"},"file":""}`, "secret"), 400, "badParticipant")
	check(t, request(h, "POST", prefix+"pointer", `{"participant":{"id":"a b"},"file":"x"}`, "secret"), 400, "badParticipant")
	check(t, request(h, "POST", prefix+"pointer", `{"participant":{"id":"mcp"},"file":"../x"}`, "secret"), 400, "badParticipant")
}
