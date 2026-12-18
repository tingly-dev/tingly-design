package design

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	_ "github.com/mattn/go-sqlite3"
)

// A dashboard's live queries (apps/server/src/routes/dashboards.ts and
// connectors.ts): one connector, sqlite, over the databases under the
// project's data/. The SQL rules and {{filter}} binding are core's own, run
// in Goja (core.go), so a query Node refuses Go refuses with the same words.

const (
	queryRowCap  = 200_000
	queryDataMax = 8 * 1024 * 1024 // core DASH_DATA_MAX
	queryTimeout = 30 * time.Second
)

type connectorTool func(ctx context.Context, dir *os.Root, args map[string]any, params any) (any, *connectorError)

type connectorError struct{ state, message string }

var connectors = map[string]struct {
	description string
	tools       map[string]connectorTool
}{
	"sqlite": {
		description: `SQLite databases under data/ (args: {db: "data/x.db", sql})`,
		tools:       map[string]connectorTool{"query": sqliteQuery, "schema": sqliteSchema},
	},
}

// sqliteReady says whether this build can open SQLite (the driver needs cgo):
// health grants `query` only when it can.
var sqliteReady = sync.OnceValue(func() bool {
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		return false
	}
	defer db.Close()
	return db.Ping() == nil
})

func (s *Handler) registerQuery(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/connectors", func(w http.ResponseWriter, r *http.Request) {
		out := object{}
		for name, c := range connectors {
			tools := make([]string, 0, len(c.tools))
			for t := range c.tools {
				tools = append(tools, t)
			}
			sort.Strings(tools)
			out[name] = object{"description": c.description, "tools": tools}
		}
		reply(w, 200, out)
	})
	mux.HandleFunc("POST /api/projects/{p}/query", s.query)
}

func (s *Handler) query(w http.ResponseWriter, r *http.Request) {
	dir, _, err := s.openProject(r.PathValue("p"))
	if err != nil {
		fail(w, 404, "notFound")
		return
	}
	defer s.releaseProject(dir)
	if projectKind(dir) != "dashboard" {
		fail(w, 400, "notDashboard")
		return
	}
	var body struct {
		Connector any             `json:"connector"`
		Tool      any             `json:"tool"`
		Args      json.RawMessage `json:"args"`
		Params    any             `json:"params"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&body) != nil {
		fail(w, 400, "badRequest")
		return
	}
	var args map[string]any
	if a := bytes.TrimSpace(body.Args); len(a) == 0 || a[0] != '{' || json.Unmarshal(a, &args) != nil {
		fail(w, 400, "argsMissing")
		return
	}
	t0 := time.Now()
	ms := func() int64 { return time.Since(t0).Milliseconds() }
	connector, tool := jsString(body.Connector), jsString(body.Tool)
	c, ok := connectors[connector]
	if !ok {
		names := make([]string, 0, len(connectors))
		for n := range connectors {
			names = append(names, n)
		}
		reply(w, 200, object{"ok": false, "state": "absent", "message": connector + " is not a connector of this server (there is " + strings.Join(names, ", ") + ")", "ms": ms()})
		return
	}
	fn, ok := c.tools[tool]
	if !ok {
		names := make([]string, 0, len(c.tools))
		for n := range c.tools {
			names = append(names, n)
		}
		sort.Strings(names)
		reply(w, 200, object{"ok": false, "state": "absent", "message": connector + " has no tool " + tool + " (it has " + strings.Join(names, ", ") + ")", "ms": ms()})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), queryTimeout)
	defer cancel()
	answer, cerr := fn(ctx, dir, args, body.Params)
	if cerr != nil {
		reply(w, 200, object{"ok": false, "state": cerr.state, "message": cerr.message, "ms": ms()})
		return
	}
	reply(w, 200, object{"ok": true, "answer": answer, "ms": ms()})
}

// jsString is String(v) for the scalars a request carries.
func jsString(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case nil:
		return "undefined"
	default:
		b, _ := json.Marshal(x)
		return string(b)
	}
}

// openDatabase opens a database under data/ read only, after the same path
// checks every other project read gets.
func openDatabase(dir *os.Root, db string) (*sql.DB, *connectorError) {
	if checkPath(dir, db) != nil {
		return nil, &connectorError{"failed", "no database " + db}
	}
	if info, err := dir.Lstat(db); err != nil || !info.Mode().IsRegular() {
		return nil, &connectorError{"failed", "no database " + db}
	}
	full := filepath.Join(dir.Name(), filepath.FromSlash(db))
	conn, err := sql.Open("sqlite3", "file:"+(&url.URL{Path: full}).EscapedPath()+"?mode=ro")
	if err != nil {
		return nil, &connectorError{"failed", err.Error()}
	}
	conn.SetMaxOpenConns(1)
	return conn, nil
}

func sqliteQuery(ctx context.Context, dir *os.Root, args map[string]any, params any) (any, *connectorError) {
	var plan struct {
		State, Message, DB, SQL string
		Values                  []any
	}
	if err := runCore("sqliteQuery", object{"args": args, "params": params}, &plan, time.Second); err != nil {
		return nil, &connectorError{"failed", err.Error()}
	}
	if plan.State != "" {
		return nil, &connectorError{plan.State, plan.Message}
	}
	conn, cerr := openDatabase(dir, plan.DB)
	if cerr != nil {
		return nil, cerr
	}
	defer conn.Close()
	rows, err := conn.QueryContext(ctx, plan.SQL, plan.Values...)
	if err != nil {
		return nil, &connectorError{"failed", sqliteMessage(err)}
	}
	defer rows.Close()
	columns, err := rows.Columns()
	if err != nil {
		return nil, &connectorError{"failed", sqliteMessage(err)}
	}
	out := []json.RawMessage{}
	size, cut := 0, false
	cells := make([]any, len(columns))
	ptrs := make([]any, len(columns))
	for i := range cells {
		ptrs[i] = &cells[i]
	}
	for rows.Next() {
		if err := rows.Scan(ptrs...); err != nil {
			return nil, &connectorError{"failed", sqliteMessage(err)}
		}
		row := orderedRow(columns, cells)
		size += len(row)
		if size > queryDataMax {
			return nil, &connectorError{"failed", "the result is over 8 MB: aggregate in SQL, or ask for fewer columns and rows"}
		}
		if len(out) >= queryRowCap {
			cut = true
			break
		}
		out = append(out, row)
	}
	if err := rows.Err(); err != nil {
		return nil, &connectorError{"failed", sqliteMessage(err)}
	}
	answer := object{"columns": columns, "rows": out}
	if cut {
		answer["cut"] = true
	}
	return answer, nil
}

// orderedRow is one row as Node's object: columns in order, the last of a repeated name wins.
func orderedRow(columns []string, cells []any) json.RawMessage {
	last := map[string]int{}
	for i, c := range columns {
		last[c] = i
	}
	var b bytes.Buffer
	b.WriteByte('{')
	first := true
	for i, c := range columns {
		if last[c] != i {
			continue
		}
		if !first {
			b.WriteByte(',')
		}
		first = false
		k, _ := json.Marshal(c)
		b.Write(k)
		b.WriteByte(':')
		v := cells[i]
		if raw, ok := v.([]byte); ok {
			v = string(raw)
		}
		value, err := json.Marshal(v)
		if err != nil {
			value = []byte("null")
		}
		b.Write(value)
	}
	b.WriteByte('}')
	return b.Bytes()
}

func sqliteSchema(ctx context.Context, dir *os.Root, args map[string]any, _ any) (any, *connectorError) {
	db, _ := args["db"].(string)
	db = strings.TrimPrefix(strings.TrimPrefix(db, "./"), "/")
	var ok bool
	if err := runCore("isDatabasePath", db, &ok, time.Second); err != nil || !ok {
		return nil, &connectorError{"failed", "args.db names a database under data/"}
	}
	conn, cerr := openDatabase(dir, db)
	if cerr != nil {
		return nil, cerr
	}
	defer conn.Close()
	tables, err := conn.QueryContext(ctx, "SELECT name FROM sqlite_master WHERE type IN ('table','view') ORDER BY name")
	if err != nil {
		return nil, &connectorError{"failed", sqliteMessage(err)}
	}
	var names []string
	for tables.Next() {
		var n string
		if tables.Scan(&n) == nil {
			names = append(names, n)
		}
	}
	tables.Close()
	out := []object{}
	for _, n := range names {
		cols, err := conn.QueryContext(ctx, "SELECT name, type FROM pragma_table_info(?)", n)
		if err != nil {
			return nil, &connectorError{"failed", sqliteMessage(err)}
		}
		var list []string
		for cols.Next() {
			var name, typ string
			if cols.Scan(&name, &typ) == nil {
				list = append(list, strings.TrimSpace(name+" "+typ))
			}
		}
		cols.Close()
		out = append(out, object{"table": n, "columns": strings.Join(list, ", ")})
	}
	return out, nil
}

func sqliteMessage(err error) string {
	if errors.Is(err, context.DeadlineExceeded) {
		return "the query took too long"
	}
	return err.Error()
}
