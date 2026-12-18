// A standalone consumer module. The host owns the listener and authentication.
package main

import (
	"flag"
	"log"
	"net/http"
	"time"

	"github.com/tingly-dev/tingly-design/go"
)

func mount(mux *http.ServeMux, root, prefix string, pages design.PageRenderer, middleware func(http.Handler) http.Handler) (*design.Handler, error) {
	// pages may be nil: linked pages stay off (health says linkedPages: false)
	h, err := design.NewHandler(design.Options{ProjectsDir: root, BasePath: prefix, Pages: pages})
	if err != nil {
		return nil, err
	}
	// Pass the original path. The middleware wraps every route, including SSE and raw.
	mux.Handle(prefix+"/", middleware(h))
	return h, nil
}

func main() {
	root := flag.String("projects", "", "existing projects directory")
	addr := flag.String("addr", "127.0.0.1:4320", "listen address")
	prefix := flag.String("prefix", "/design", "mount path of the design API")
	editor := flag.String("editor", "", "the editor's address served against this API; with -chrome it turns on linked pages")
	chrome := flag.String("chrome", "", "Chrome or Chromium binary that draws linked pages")
	chromeTmp := flag.String("chrome-tmp", "", "short folder for Chrome's profiles (default /tmp)")
	noSandbox := flag.Bool("chrome-no-sandbox", false, "run that Chrome without its sandbox (only where the system cannot give it one)")
	sandbox := flag.String("sandbox", "", "folder of the built sandbox runtime (packages/sandbox/dist), served at /sandbox/ as a host serves the bundle's")
	flag.Parse()
	mux := http.NewServeMux()
	if *sandbox != "" {
		mux.Handle("/sandbox/", http.StripPrefix("/sandbox/", http.FileServer(http.Dir(*sandbox))))
	}
	var pages design.PageRenderer
	if *editor != "" && *chrome != "" {
		pages = &ChromeRenderer{Chrome: *chrome, Editor: *editor, NoSandbox: *noSandbox, TempDir: *chromeTmp}
	}
	// Loopback demo only. Replace the identity wrapper with your session middleware.
	h, err := mount(mux, *root, *prefix, pages, func(next http.Handler) http.Handler { return next })
	if err != nil {
		log.Fatal(err)
	}
	defer h.Close()
	srv := http.Server{Addr: *addr, Handler: mux, ReadTimeout: 15 * time.Second, IdleTimeout: time.Minute}
	log.Print(srv.ListenAndServe())
}
