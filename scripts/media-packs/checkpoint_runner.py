"""Windows-only checkpoint: let the paid CLI finish before stopping its old supervisor."""
import argparse
import ctypes
import json
import subprocess
import time


def checkpoint(pid: int, timeout: int) -> None:
    command = "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'python.exe' } | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress"
    records = json.loads(subprocess.check_output(["powershell", "-NoProfile", "-Command", command], text=True))
    records = records if isinstance(records, list) else [records]
    parent = next((p for p in records if p["ProcessId"] == pid), None)
    if not parent or "scripts/media-packs/run.py" not in parent["CommandLine"]:
        raise ValueError("PID is not the expected media generation supervisor")
    kernel, native = ctypes.windll.kernel32, ctypes.windll.ntdll
    kernel.OpenProcess.restype = ctypes.c_void_p
    handle = kernel.OpenProcess(0x0800 | 0x100000 | 0x0001, False, pid)
    if not handle:
        raise OSError("Cannot open runner")
    suspended = False
    try:
        if native.NtSuspendProcess(ctypes.c_void_p(handle)) != 0:
            raise OSError("Cannot checkpoint runner")
        suspended = True
        # Re-read after suspension so a newly spawned request cannot be missed.
        current = json.loads(subprocess.check_output(["powershell", "-NoProfile", "-Command", command], text=True))
        current = current if isinstance(current, list) else [current]
        children = [p for p in current if p["ParentProcessId"] == pid]
        if len(children) > 1 or any("image_gen.py" not in p["CommandLine"] for p in children):
            raise ValueError("Unexpected runner children; runner resumed")
        print(json.dumps({"status": "checkpoint_waiting", "runnerPid": pid, "activeRequests": len(children)}), flush=True)
        for child in children:
            child_handle = kernel.OpenProcess(0x100000, False, child["ProcessId"])
            if child_handle:
                try:
                    result = kernel.WaitForSingleObject(ctypes.c_void_p(child_handle), timeout * 1000)
                    if result != 0:
                        raise TimeoutError("CLI is still active; original runner resumed")
                finally:
                    kernel.CloseHandle(ctypes.c_void_p(child_handle))
        if not kernel.TerminateProcess(ctypes.c_void_p(handle), 0):
            raise OSError("Cannot stop checkpointed supervisor")
        suspended = False
        print(json.dumps({"status": "checkpoint_complete", "runnerPid": pid, "message": "CLI finished; complete staging PNG is recoverable by next runner"}), flush=True)
    finally:
        if suspended:
            native.NtResumeProcess(ctypes.c_void_p(handle))
        kernel.CloseHandle(ctypes.c_void_p(handle))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pid", required=True, type=int)
    parser.add_argument("--timeout", default=1000, type=int)
    args = parser.parse_args()
    checkpoint(args.pid, args.timeout)
