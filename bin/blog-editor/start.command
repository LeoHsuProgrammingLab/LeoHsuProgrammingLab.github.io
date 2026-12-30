#!/bin/bash
# Double-click in Finder to start the blog editor. Close this Terminal window to stop it.
cd "$(dirname "$0")/../.." || exit 1
exec python3 -I bin/blog-editor/server.py --open
