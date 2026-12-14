package design

import (
	"archive/zip"
	"bytes"
	"io/fs"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

const filesZIP = "/archive?journal=0&systems=0"
const importZIP = "/td/api/archive?file=Demo.zip"

func sampleZIP(t *testing.T, pairs ...string) string {
	t.Helper()
	var b bytes.Buffer
	z := zip.NewWriter(&b)
	for i := 0; i < len(pairs); i += 2 {
		h := &zip.FileHeader{Name: pairs[i], Method: zip.Deflate}
		if pairs[i+1] == "symlink" {
			h.SetMode(fs.ModeSymlink | 0777)
		}
		f, err := z.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = f.Write([]byte(pairs[i+1])); err != nil {
			t.Fatal(err)
		}
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	return b.String()
}
func TestArchive(t *testing.T) {
	h := fixture(t, "secret")
	for _, flag := range []string{`"archive":true`, `"archiveFull":false`, `"importArchive":true`, `"export":false`} {
		check(t, request(h, "GET", "/td/api/health", "", "secret"), 200, flag)
	}
	const p = "/td/api/projects/demo"
	check(t, request(h, "GET", p+filesZIP+"&token=secret", "", ""), 401, "unauthorized")
	check(t, request(h, "POST", importZIP, "", ""), 401, "unauthorized")
	for _, q := range []string{"", "?journal=0", "?systems=0"} {
		check(t, request(h, "GET", p+"/archive"+q, "", "secret"), 501, "archiveFull")
	}
	if err := h.root.MkdirAll("demo/uploads/child", 0700); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{
		".journal.jsonl", "uploads/credentials.json", "uploads/auth.txt", "uploads/passwords.txt",
		"uploads/private-key.json", "uploads/access_token.json", "uploads/doc.json.bak", ".env",
		"uploads/child/doc.json", "uploads/child/photo.png",
	} {
		if err := h.root.WriteFile("demo/"+name, []byte("private"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := h.root.Link("demo/.env", "demo/uploads/hard.png"); err != nil {
		t.Fatal(err)
	}
	if err := h.root.Symlink("../.env", "demo/uploads/link.png"); err != nil {
		t.Fatal(err)
	}
	w := request(h, "GET", p+filesZIP, "", "secret")
	check(t, w, 200, "tingly-design.json")
	if w.Header().Get("Content-Type") != "application/zip" {
		t.Fatal(w.Header())
	}
	z, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range z.File {
		b, err := fs.ReadFile(z, f.Name)
		if err != nil || string(b) == "private" {
			t.Fatal(f.Name, err)
		}
	}
	for _, name := range []string{"demo-2", "demo-3"} {
		check(t, request(h, "POST", importZIP, w.Body.String(), "secret"), 200, `"name":"`+name+`"`)
		b, err := h.root.ReadFile(name + "/uploads/a b.png")
		if err != nil || string(b) != "picture" {
			t.Fatal(err)
		}
	}
	if err := h.root.WriteFile(".links.json", []byte(`{"demo":"external"}`), 0600); err != nil {
		t.Fatal(err)
	}
	check(t, request(h, "GET", p+filesZIP, "", "secret"), 404, "noProject")
}
func TestArchiveFullInput(t *testing.T) {
	h := fixture(t, "")
	data := sampleZIP(t, "tingly-design.json", `{"format":1,"project":"main","kind":"docs","journal":true,"systems":["brand"]}`, "brand/design-system.json", "{}", "main/doc.json", "{}", "main/tabs/a.md", "text", "main/.journal.jsonl", "log", "main/ds/brand/tokens.json", "{}", "main/uploads/secrets.json", "secret")
	const id = "effcdf06-c315-4a4c-b4d0-f8de36ec9aad"
	url := importZIP + "&projectName=" + id
	w := request(h, "POST", url, data, "")
	for _, want := range []string{id, `"systems":[]`, "archiveJournalSkipped", "archiveSystemsSkipped", "archiveFilesSkipped"} {
		check(t, w, 200, want)
	}
	for _, name := range []string{"brand", id + "/.journal.jsonl", id + "/uploads/secrets.json"} {
		if _, err := h.root.Lstat(name); !os.IsNotExist(err) {
			t.Fatal(name)
		}
	}
	for _, name := range []string{"tabs/a.md", "ds/brand/tokens.json"} {
		if _, err := h.root.Lstat(id + "/" + name); err != nil {
			t.Fatal(err)
		}
	}
	check(t, request(h, "POST", url, data, ""), 409, "projectExists")
	check(t, request(h, "POST", importZIP+"&projectName=../x", data, ""), 400, "badProjectName")
}
func TestArchiveInvalid(t *testing.T) {
	h := fixture(t, "")
	for _, name := range []string{"../escape", "/abs", "C:/other", "a\\b", "a//b", "./a", "doc.json", "DOC.JSON"} {
		check(t, request(h, "POST", importZIP, sampleZIP(t, "doc.json", "{}", name, "x"), ""), 400, "")
	}
	for _, body := range []string{"bad", sampleZIP(t, "doc.json", "[]"), sampleZIP(t, "doc.json", "{}", "uploads/link.png", "symlink"), sampleZIP(t, "doc.json", "{}", "tabs/a.md", "\xff"), sampleZIP(t, "tingly-design.json", "{}", "doc.json", "{}"), sampleZIP(t, "doc.json", "{}", "deck.json", "{}")} {
		check(t, request(h, "POST", importZIP, body, ""), 400, "")
	}
	check(t, request(h, "POST", importZIP, sampleZIP(t, "doc.json", strings.Repeat("x", maxIndex+1)), ""), 413, "")
	entries, err := fs.ReadDir(h.root.FS(), ".")
	if err != nil || len(entries) != 1 || entries[0].Name() != "demo" {
		t.Fatal(entries, err)
	}
}

func TestArchiveConflicts(t *testing.T) {
	h := fixture(t, "")
	if err := h.root.WriteFile(".links.json", []byte(`{"Demo":"external"}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := h.root.Mkdir("Demo-2", 0700); err != nil {
		t.Fatal(err)
	}
	if err := h.root.Symlink("demo", "Demo-3"); err != nil {
		t.Fatal(err)
	}
	zipBody := sampleZIP(t, "doc.json", "{}", "tabs/a.md", "text")
	check(t, request(h, "POST", importZIP, zipBody, ""), 200, `"name":"Demo-4"`)
	for _, name := range []string{"Demo", "Demo-2", "Demo-3"} {
		check(t, request(h, "POST", importZIP+"&projectName="+name, zipBody, ""), 409, "projectExists")
	}
	status := make(chan int, 2)
	for range 2 {
		go func() { status <- request(h, "POST", importZIP+"&projectName=exact", zipBody, "").Code }()
	}
	if a, b := <-status, <-status; !(a == 200 && b == 409 || a == 409 && b == 200) {
		t.Fatal(a, b)
	}
}

func TestArchiveMalformedAndLimits(t *testing.T) {
	h := fixture(t, "")
	for _, data := range []string{sampleZIP(t, "doc.json", "{}", "uploads/photo.png", "data", "uploads/photo.png/b.txt", "hidden"), sampleZIP(t, "doc.json", "{}", "tabs/a.md", "ok", "tabs/b.md", "\xff"), sampleZIP(t, "doc.json", "{}", "uploads/dir./file.png", "unsafe")} {
		check(t, request(h, "POST", importZIP, data, ""), 400, "")
	}
	req := httptest.NewRequest("POST", importZIP, nil)
	req.ContentLength = maxArchive + 1
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	check(t, w, 413, "archiveTooBig")
	bad := []byte(sampleZIP(t, "doc.json", "{}", "tabs/a.md", "damaged"))
	pos := bytes.LastIndex(bad, []byte("PK\x01\x02"))
	bad[pos+16] ^= 1
	check(t, request(h, "POST", importZIP, string(bad), ""), 400, "badArchive")
	entries, err := fs.ReadDir(h.root.FS(), ".")
	if err != nil || len(entries) != 1 {
		t.Fatal(entries, err)
	}
}
