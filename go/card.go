package design

import (
	_ "embed"
	"encoding/json"
	"errors"
	"time"

	"github.com/dop251/goja"
)

//go:embed card.js
var cardSource string
var cardProgram = goja.MustCompile("card.js", cardSource, true)

const maxIndex = 512 << 10

// Never compile input. Share immutable code only, not globals or host functions.
func (s *Handler) card(text string) (object, error) {
	return s.projectSummary(text, nil)
}

func (s *Handler) projectSummary(text string, tags map[string]string) (object, error) {
	if len(text) > maxIndex {
		return nil, errors.New("index too large")
	}
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	default:
		return nil, errors.New("busy")
	}
	input, err := json.Marshal(struct {
		Index string
		Tags  map[string]string
	}{text, tags})
	if err != nil || len(input) > 2<<20 {
		return nil, errors.New("preview too large")
	}
	result, err := runJS(cardProgram, string(input), 100*time.Millisecond)
	if err != nil {
		return nil, err
	}
	var data object
	err = json.Unmarshal([]byte(result), &data)
	return data, err
}

func runJS(program *goja.Program, text string, budget time.Duration) (string, error) {
	vm := goja.New()
	vm.SetMaxCallStackSize(64)
	if err := vm.Set("indexText", text); err != nil {
		return "", err
	}
	timer := time.AfterFunc(budget, func() { vm.Interrupt("deadline") })
	defer timer.Stop()
	v, err := vm.RunProgram(program)
	if err != nil {
		return "", err
	}
	return v.String(), nil
}
