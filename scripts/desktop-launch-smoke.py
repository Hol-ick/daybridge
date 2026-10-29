"""Verify desktop-broker isolation without starting the operating application.

Usage: python -X utf8 -B scripts/desktop-launch-smoke.py <built-daybridge.exe>
Only a new TEMP fixture and native validation processes are used.
"""
import ctypes
import json
import subprocess
import sys
import tempfile
import time
import uuid
from ctypes import wintypes as w
from pathlib import Path


class Basic(ctypes.Structure):
    _fields_ = [('processTime', ctypes.c_int64), ('jobTime', ctypes.c_int64), ('flags', w.DWORD), ('minWS', ctypes.c_size_t), ('maxWS', ctypes.c_size_t), ('active', w.DWORD), ('affinity', ctypes.c_size_t), ('priority', w.DWORD), ('scheduling', w.DWORD)]


class IO(ctypes.Structure):
    _fields_ = [(name, ctypes.c_uint64) for name in ['readOps', 'writeOps', 'otherOps', 'readBytes', 'writeBytes', 'otherBytes']]


class Extended(ctypes.Structure):
    _fields_ = [('basic', Basic), ('io', IO), ('processLimit', ctypes.c_size_t), ('jobLimit', ctypes.c_size_t), ('peakProcess', ctypes.c_size_t), ('peakJob', ctypes.c_size_t)]


def main():
    executable = Path(sys.argv[1]).resolve(strict=True)
    token = uuid.uuid4().hex
    root = Path(tempfile.gettempdir()) / ('daybridge-desktop-validation-' + token)
    root.mkdir()
    k = ctypes.WinDLL('kernel32', use_last_error=True)
    k.CreateJobObjectW.argtypes = [ctypes.c_void_p, w.LPCWSTR]; k.CreateJobObjectW.restype = w.HANDLE
    k.SetInformationJobObject.argtypes = [w.HANDLE, ctypes.c_int, ctypes.c_void_p, w.DWORD]; k.SetInformationJobObject.restype = w.BOOL
    k.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]; k.AssignProcessToJobObject.restype = w.BOOL
    k.CloseHandle.argtypes = [w.HANDLE]; k.CloseHandle.restype = w.BOOL
    k.OpenProcess.argtypes = [w.DWORD, w.BOOL, w.DWORD]; k.OpenProcess.restype = w.HANDLE
    k.WaitForSingleObject.argtypes = [w.HANDLE, w.DWORD]; k.WaitForSingleObject.restype = w.DWORD
    k.IsProcessInJob.argtypes = [w.HANDLE, w.HANDLE, ctypes.POINTER(w.BOOL)]; k.IsProcessInJob.restype = w.BOOL
    job = k.CreateJobObjectW(None, None)
    assert job
    limits = Extended(); limits.basic.flags = 0x2000
    assert k.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits))
    launcher = None
    leaf = None
    try:
        launcher = subprocess.Popen([str(executable), '--validate-desktop-launch', str(root), token, 'launcher'], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW)
        assert k.AssignProcessToJobObject(job, w.HANDLE(int(launcher._handle))), ctypes.get_last_error()
        (root / 'go').touch()
        for _ in range(300):
            if (root / 'leaf-process.json').exists() and (root / 'launcher-process.json').exists(): break
            assert launcher.poll() is None, launcher.stderr.read().decode(errors='replace')
            time.sleep(.1)
        before = json.loads((root / 'launcher-process.json').read_text())
        result = json.loads((root / 'leaf-process.json').read_text())
        leaf = k.OpenProcess(0x100000 | 0x1000, False, result['pid'])
        assert leaf
        in_job = w.BOOL()
        assert k.IsProcessInJob(leaf, job, ctypes.byref(in_job))
        assert before['inJob'] is True
        assert not in_job.value, 'Desktop process inherited the caller job'
        assert result['parentPid'] != before['pid'], 'Desktop process remains a launcher child'
        assert result['sessionId'] == before['sessionId'], 'Desktop session changed'
        k.CloseHandle(job); job = None
        launcher.wait(timeout=15)
        assert k.WaitForSingleObject(leaf, 3000) == 0x102, 'Desktop process died when the launcher job closed'
        receipt = dict(state='passed', callerJobKilled=True, desktopProcessSurvived=True, sameInteractiveSession=True, separateParent=True, launcher=before, desktop=result)
        print(json.dumps(receipt))
    finally:
        (root / 'stop').touch()
        if job: k.CloseHandle(job)
        if launcher and launcher.poll() is None: launcher.wait(timeout=15)
        if leaf:
            assert k.WaitForSingleObject(leaf, 15000) == 0, 'Validation process did not stop'
            k.CloseHandle(leaf)


if __name__ == '__main__':
    main()
