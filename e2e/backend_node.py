"""The Portal and the React SDK against a real Node backend, every kind (apps/editor/test/backend.py node).
The script starts its own servers on free ports."""
import sys

from editor_checks import build_sandbox, check

build_sandbox()
sys.exit(0 if check('backend.py', 'node', label='backend.py node') else 1)
