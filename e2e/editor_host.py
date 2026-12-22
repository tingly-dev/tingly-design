"""The React SDK's editor in a mock host: capability gates, resources and the protected-host picture cache
(apps/editor/test/host.py, image_cache.py, resources.py). Needs only the editor's Vite server, started here."""
import sys

from editor_checks import build_sandbox, with_editor

build_sandbox()
sys.exit(0 if with_editor(['host.py', 'image_cache.py', 'resources.py']) else 1)
