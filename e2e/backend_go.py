"""The Portal and the React SDK against a real Go backend, every kind (apps/editor/test/backend.py go).
The script starts its own servers on free ports and builds the Go one (needs `go`)."""
import sys

from editor_checks import build_sandbox, check

build_sandbox()
sys.exit(0 if check('backend.py', 'go', label='backend.py go') else 1)
