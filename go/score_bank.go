package design

import (
	"net/http"
	"os"
)

// ScoreBank is the sound bank soundtrack scores are drawn with (.design/music-score.md): the two
// files of the repository's packages/score-bank, which the module never embeds, as the npm bundle
// leaves them out unless built with --with-score-bank (.design/optional-features.md). The editor renders scores in the browser from these bytes; this
// backend only serves them.
type ScoreBank struct {
	Bank  string // path of score-bank.sf3
	Piano string // path of score-piano.sf3, the piano pack; empty when the host has none
}

// registerScoreBank serves GET /api/score-bank (and ?pack=piano), as Node does while scores are on.
// It runs only when the host supplied Options.ScoreBank; without it the route does not exist.
func (s *Handler) registerScoreBank(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/score-bank", func(w http.ResponseWriter, r *http.Request) {
		file := s.scoreBank.Bank
		switch pack := r.URL.Query(); {
		case !pack.Has("pack"):
		case pack.Get("pack") == "piano" && s.scoreBank.Piano != "":
			file = s.scoreBank.Piano
		default:
			fail(w, 404, "scoreBankMissing")
			return
		}
		f, err := os.Open(file)
		if err != nil {
			fail(w, 404, "scoreBankMissing")
			return
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil || st.IsDir() {
			fail(w, 404, "scoreBankMissing")
			return
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		http.ServeContent(w, r, "", st.ModTime(), f)
	})
}
