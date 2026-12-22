"""The React SDK's editor in a mock host: capability gates, resources, the protected-host picture cache
and confirmations cancelled with their project (apps/editor/test/host.py, image_cache.py, resources.py,
confirm.py). Needs only the editor's Vite server, started here."""
import sys

from editor_checks import build_sandbox, with_editor

build_sandbox()
sys.exit(0 if with_editor(['host.py', 'image_cache.py', 'resources.py', 'confirm.py']) else 1)
