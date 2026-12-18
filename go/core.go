package design

import (
	_ "embed"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/dop251/goja"
)

// core.js is packages/core's own code (go/script/core-entry.ts), so a Go answer
// is the Node server's answer. Regenerate with node go/script/core.mjs.
//
//go:embed core.js
var coreSource string

// compiled on first use, not when a host imports the package
var coreProgram = sync.OnceValue(func() *goja.Program { return goja.MustCompile("core.js", coreSource, false) })

type coreVM struct {
	vm               *goja.Runtime
	td               *goja.Object
	parse, stringify goja.Callable
}

var corePool = sync.Pool{New: func() any {
	vm := goja.New()
	vm.SetMaxCallStackSize(256)
	if _, err := vm.RunProgram(coreProgram()); err != nil {
		panic(err)
	}
	js := vm.Get("JSON").ToObject(vm)
	parse, _ := goja.AssertFunction(js.Get("parse"))
	stringify, _ := goja.AssertFunction(js.Get("stringify"))
	return &coreVM{vm: vm, td: vm.Get("TD").ToObject(vm), parse: parse, stringify: stringify}
}}

// runCore calls TD[fn](input) and decodes its JSON-able answer into out.
func runCore(fn string, input, out any, budget time.Duration) error {
	data, err := json.Marshal(input)
	if err != nil {
		return err
	}
	c := corePool.Get().(*coreVM)
	call, ok := goja.AssertFunction(c.td.Get(fn))
	if !ok {
		corePool.Put(c)
		return errors.New("no core function " + fn)
	}
	timer := time.AfterFunc(budget, func() { c.vm.Interrupt("deadline") })
	// input is data, never compiled
	arg, err := c.parse(goja.Undefined(), c.vm.ToValue(string(data)))
	var v goja.Value
	if err == nil {
		v, err = call(goja.Undefined(), arg)
	}
	if err == nil {
		v, err = c.stringify(goja.Undefined(), v)
	}
	timer.Stop()
	if err != nil {
		// an interrupted or failed runtime is not reused
		return err
	}
	c.vm.ClearInterrupt()
	corePool.Put(c)
	return json.Unmarshal([]byte(v.String()), out)
}
