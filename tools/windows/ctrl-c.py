"""Windows-only test helper. Send an actual Ctrl+C in a private console.

The packaged application and the regular smoke tests do not depend on Python.
The parent sends input lines. A line containing just ETX requests Ctrl+C.
"""
import ctypes
import os
from pathlib import Path
import subprocess
import sys

kernel = ctypes.WinDLL("kernel32", use_last_error=True)
startup = subprocess.STARTUPINFO()
startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
startup.wShowWindow = subprocess.SW_HIDE
exe = Path(sys.argv[1]).resolve(strict=True)
profile = Path(os.environ["LOCALAPPDATA"]).resolve(strict=True)
if exe.parent != profile or profile != Path.cwd() or not profile.name.startswith("crash-"):
    raise RuntimeError("Expected a disposable test profile")

with subprocess.Popen(
    [str(exe), "--local", "--no-browser", "--port", "0"],
    stdin=subprocess.PIPE, stdout=sys.stdout.buffer, stderr=sys.stderr.buffer,
    creationflags=subprocess.CREATE_NEW_CONSOLE, startupinfo=startup,
) as app:
    try:
        for line in sys.stdin.buffer:
            if line.rstrip(b"\r\n") != b"\x03":
                app.stdin.write(line)
                app.stdin.flush()
                continue
            # Group zero targets this console only. Fail closed if any process
            # other than this helper and its still-running child shares it.
            kernel.FreeConsole()
            if app.poll() is not None or not kernel.AttachConsole(app.pid):
                raise ctypes.WinError(ctypes.get_last_error())
            ids = (ctypes.c_uint32 * 3)()
            if kernel.GetConsoleProcessList(ids, 3) != 2 or set(ids[:2]) != {app.pid, os.getpid()}:
                raise RuntimeError("Unexpected processes attached to the private console")
            if not kernel.SetConsoleCtrlHandler(None, True):
                raise ctypes.WinError(ctypes.get_last_error())
            if app.poll() is not None or not kernel.GenerateConsoleCtrlEvent(0, 0):
                raise ctypes.WinError(ctypes.get_last_error())
            # Keep input open. EOF would exercise a different shutdown path.
            sys.exit(app.wait(timeout=35))
        raise RuntimeError("Missing Ctrl+C request")
    finally:
        if app.poll() is None:
            app.stdin.close()
            try:
                app.wait(timeout=10)
            except subprocess.TimeoutExpired:
                app.kill()
                app.wait()
