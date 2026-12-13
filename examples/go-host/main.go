// A standalone consumer module. The host owns the listener and authentication.
package main

import (
	"flag"
	"log"
	"net/http"
	"time"

	"github.com/tingly-dev/tingly-design/go"
)

func mount(mux *http.ServeMux, root, prefix string, middleware func(http.Handler) http.Handler) (*design.Handler, error) {
	h, err := design.NewHandler(design.Options{ProjectsDir: root, BasePath: prefix})
	if err != nil {
		return nil, err
	}
	// Pass the original path. The middleware wraps every route, including SSE and raw.
	mux.Handle(prefix+"/", middleware(h))
	return h, nil
}

func main() {
	root := flag.String("projects", "", "existing projects directory")
	flag.Parse()
	mux := http.NewServeMux()
	// Loopback demo only. Replace the identity wrapper with your session middleware.
	h, err := mount(mux, *root, "/design", func(next http.Handler) http.Handler { return next })
	if err != nil {
		log.Fatal(err)
	}
	defer h.Close()
	srv := http.Server{Addr: "127.0.0.1:4320", Handler: mux, ReadTimeout: 15 * time.Second, IdleTimeout: time.Minute}
	log.Print(srv.ListenAndServe())
}
