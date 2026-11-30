"""Open a file or folder the way double-clicking it would (DESIGN 30).

One opener for the app's buttons, the build that opens its own PDFs, and
the CLI's `--open`. It used to live inside the app's reveal handler,
which took a path from the page; the paths now come from a run, never
from a request.
"""

import os
import subprocess
import sys


class OpenError(Exception):
    pass


def open_path(path):
    """Hand `path` to the operating system's default app for it.

    Returns once the request is made, not when the app is up: Windows
    and macOS start it and return, and `xdg-open` is not waited on.
    """
    if not os.path.exists(path):
        raise OpenError(f"{path} is not there any more.")
    try:
        if sys.platform == "win32":
            os.startfile(path)                      # noqa: S606
        elif sys.platform == "darwin":
            subprocess.Popen(["open", path])
        else:
            subprocess.Popen(["xdg-open", path])
    except OSError as exc:
        raise OpenError(f"could not open {os.path.basename(path)}: {exc}") from None
