// Command td-server serves the Canvas backend on its own listener.
package main

import (
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/tingly-dev/tingly-design/go"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:4319", "HTTP listen address")
	flag.Parse()
	if err := run(*addr); err != nil {
		log.Fatal(err)
	}
}

func run(addr string) error {
	opts := design.Options{ProjectsDir: os.Getenv("DC_PROJECTS"), BasePath: os.Getenv("DC_BASE_PATH"), APIToken: os.Getenv("DC_API_TOKEN")}
	if opts.ProjectsDir == "" {
		return errors.New("DC_PROJECTS must name an existing projects directory")
	}
	h, err := design.NewHandler(opts)
	if err != nil {
		var pathErr *os.PathError
		if errors.As(err, &pathErr) {
			return fmt.Errorf("DC_PROJECTS must name an existing projects directory: %w", err)
		}
		return err
	}
	defer h.Close()
	srv := http.Server{Addr: addr, Handler: h, ReadTimeout: 15 * time.Second, IdleTimeout: time.Minute}
	log.Printf("listening on %s%s", addr, opts.BasePath)
	return srv.ListenAndServe()
}
